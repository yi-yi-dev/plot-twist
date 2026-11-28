using System.Text.Json;
using System.Collections.Concurrent;
using System.Net.WebSockets;
using plot_twist_back_end.Messages;
namespace plot_twist_back_end.Core;
public class WebSocketCoordinator
{
    private ConcurrentDictionary<int, ClientConnection> _webSockets = new ConcurrentDictionary<int, ClientConnection>();
    private int _nextId = 0;

    public ClientConnection AddWebSocket(WebSocket webSocket)
    {
        var connection = new ClientConnection(Interlocked.Increment(ref _nextId), webSocket);
        _webSockets.TryAdd(connection.Id, connection);
        return connection;
    }

    public void RemoveWebSocket(int id)
    {
        if (_webSockets.TryRemove(id, out var connection)) connection.Stop();
    }

    public int Count => _webSockets.Count;

    // Sending only queues the message on each client's connection: it never waits for the network.
    public void BroadcastMessage(Message message, int socketId, bool ignoreNulls = true)
    {
        var responseBytes = Serialize(message, ignoreNulls);
        foreach (var connection in _webSockets.Values)
        {
            if (!connection.Initialized || connection.Id == socketId)
                continue;
            connection.Enqueue(responseBytes, CoalesceKey(message));
        }
    }

    public void SendMessageToClient(Message message, int socketId, bool ignoreNulls = true)
    {
        if (_webSockets.TryGetValue(socketId, out var connection))
            connection.Enqueue(Serialize(message, ignoreNulls), CoalesceKey(message));
    }

    public void InitializeClient(int id) {
        if (_webSockets.TryGetValue(id, out var connection)) connection.Initialized = true;
    }

    public Task CloseAll(WebSocketCloseStatus status, string reason) =>
        Task.WhenAll(_webSockets.Values.Select(c => c.CloseAsync(status, reason)));

    private static byte[] Serialize(Message message, bool ignoreNulls)
    {
        var options = new JsonSerializerOptions
        {
            DefaultIgnoreCondition = ignoreNulls
                ? System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull
                : System.Text.Json.Serialization.JsonIgnoreCondition.Never
        };
        return JsonSerializer.SerializeToUtf8Bytes(message, options);
    }

    // Full-state messages: a newer one replaces a pending older one of the same type.
    private static string? CoalesceKey(Message message) =>
        message.type is "selection" or "crossSelection" ? message.type : null;
}
