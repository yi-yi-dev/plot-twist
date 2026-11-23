using System.Net.WebSockets;

namespace plot_twist_back_end.Core;

/// <summary>
/// One connected client. A WebSocket does not allow two SendAsync calls at the same time, so all
/// sends go through this queue, with a single writer. Senders only enqueue and never wait for the
/// network, so a slow client does not slow down the others.
/// Messages with a coalesce key carry a full state ("selection", "crossSelection"): a newer one
/// replaces a pending older one of the same kind, which does not change what the client converges to.
/// </summary>
public sealed class ClientConnection
{
    // A client this far behind is not going to catch up: close it and let it reconnect.
    private const long MaxPendingBytes = 64L * 1024 * 1024;

    private readonly WebSocket _socket;
    private readonly LinkedList<(string? key, byte[] payload)> _pending = new();
    private readonly SemaphoreSlim _signal = new(0);
    private readonly CancellationTokenSource _cts = new();
    private long _pendingBytes;
    private bool _closed;

    public int Id { get; }
    public volatile bool Initialized;

    public ClientConnection(int id, WebSocket socket)
    {
        Id = id;
        _socket = socket;
    }

    public void Enqueue(byte[] payload, string? key)
    {
        lock (_pending)
        {
            if (_closed) return;
            if (key != null)
            {
                for (var node = _pending.First; node != null; node = node.Next)
                {
                    if (node.Value.key != key) continue;
                    _pendingBytes -= node.Value.payload.Length;
                    _pending.Remove(node);
                    break;
                }
            }
            _pending.AddLast((key, payload));
            _pendingBytes += payload.Length;
            if (_pendingBytes > MaxPendingBytes)
            {
                Console.WriteLine($"WebSocket {Id} is too far behind, closing it");
                _closed = true;
                _pending.Clear();
                _cts.Cancel();
                _socket.Abort();
                return;
            }
        }
        _signal.Release();
    }

    /// <summary>Sends the queued messages in order until the connection closes.</summary>
    public async Task RunSendLoopAsync()
    {
        try
        {
            while (true)
            {
                await _signal.WaitAsync(_cts.Token);
                byte[] payload;
                lock (_pending)
                {
                    // the semaphore can count a message that was replaced: skip it
                    if (_pending.First == null) continue;
                    payload = _pending.First.Value.payload;
                    _pending.RemoveFirst();
                    _pendingBytes -= payload.Length;
                }
                if (_socket.State != WebSocketState.Open) return;
                await _socket.SendAsync(payload, WebSocketMessageType.Text, true, _cts.Token);
            }
        }
        catch (Exception ex) when (ex is OperationCanceledException or WebSocketException or ObjectDisposedException)
        {
            // the connection closed
        }
    }

    public void Stop()
    {
        lock (_pending) _closed = true;
        _cts.Cancel();
    }

    /// <summary>Closes the connection from the server side (e.g. its lobby was deleted).</summary>
    public async Task CloseAsync(WebSocketCloseStatus status, string reason)
    {
        Stop();
        try
        {
            if (_socket.State == WebSocketState.Open)
                await _socket.CloseOutputAsync(status, reason, CancellationToken.None);
        }
        catch (Exception)
        {
            _socket.Abort();
        }
    }
}
