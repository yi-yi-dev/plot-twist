using System.Collections.Concurrent;
using System.Text.Json;
using plot_twist_back_end.Messages;

namespace plot_twist_back_end.Core
{
    public class MessageHandler
    {
        public ClientsSelections selections { get; }
        public CrossDataSetLinks links { get; }
        public WebSocketCoordinator wsCoordinator { get; }

        // One gate per lobby: only one message execution at a time.
        private readonly SemaphoreSlim _messageGate = new(1, 1);

        // Per-socket selection queues.
        private readonly ConcurrentDictionary<int, BoundedPreserveLastQueue> _selectionQueues = new();
        private readonly ConcurrentDictionary<int, Task> _processingTasks = new();

        private const int QueueCapacity = 2;

        public MessageHandler(
            ClientsSelections selections,
            CrossDataSetLinks links,
            WebSocketCoordinator wsCoordinator)
        {
            this.selections = selections;
            this.links = links;
            this.wsCoordinator = wsCoordinator;
        }

        public async Task HandleMessage(string message, int socketId)
        {
            var clientMessage = JsonSerializer.Deserialize<Message>(message);
            if (string.IsNullOrWhiteSpace(clientMessage.type))
                return;

            switch (clientMessage.type)
            {
                case "selection":
                {
                    // The actual selection application is locked later in the consumer.
                    if (_selectionQueues.TryGetValue(socketId, out var queue))
                    {
                        queue.EnqueuePreserveLast(clientMessage);
                    }

                    break;
                }

                case "link":
                    if (clientMessage.links == null || clientMessage.linksOperator is not ("And" or "Or"))
                        throw new InvalidDataException("invalid link message");
                    await ExecuteUnderGateAsync(() =>
                    {
                        links.UpdateClientsLinks(clientMessage.links!, clientMessage.linksOperator!);
                        links.updateCrossDataSetSelection();
                        links.broadcastClientsLinks(socketId);
                        selections.ThrottledBroadcastClientsSelections(0);
                        return Task.CompletedTask;
                    });
                    break;

                case "addClient":
                    await ExecuteUnderGateAsync(() =>
                    {
                        if (_selectionQueues.ContainsKey(socketId)) return Task.CompletedTask; // repeated addClient
                        wsCoordinator.InitializeClient(socketId);
                        selections.AddClient(socketId);

                        var q = new BoundedPreserveLastQueue(QueueCapacity);

                        // Store queue first so selection messages can find it.
                        _selectionQueues.TryAdd(socketId, q);

                        // Start one consumer per socket.
                        var task = Task.Run(() => ProcessSelectionQueueAsync(socketId, q));
                        _processingTasks.TryAdd(socketId, task);

                        links.broadcastClientsLinks();
                        selections.ThrottledBroadcastClientsSelections(0);

                        return Task.CompletedTask;
                    });
                    break;
            }
        }

        /// <summary>Adds a dataset (uploaded over HTTP), or finds the identical one, and tells every client.</summary>
        public async Task<(DataSetInfo dataSet, bool added)> AddDataSetAsync(DataSetInfo dataSet)
        {
            (DataSetInfo dataSet, bool added) result = default;
            await ExecuteUnderGateAsync(() =>
            {
                result = links.AddDataset(dataSet);
                if (result.added)
                {
                    links.updateCrossDataSetSelection();
                    links.broadcastClientsLinks();
                    selections.ThrottledBroadcastClientsSelections(0);
                }
                return Task.CompletedTask;
            });
            return result;
        }

        /// <summary>Removes a dataset from the lobby and tells every client.</summary>
        public async Task<bool> RemoveDataSetAsync(string name)
        {
            var removed = false;
            await ExecuteUnderGateAsync(() =>
            {
                removed = links.RemoveDataset(name);
                if (removed)
                {
                    selections.RemoveDataSet(name);
                    wsCoordinator.BroadcastMessage(new Message { type = "dataSetRemoved", removedDataSet = name }, 0);
                    links.updateCrossDataSetSelection();
                    links.broadcastClientsLinks();
                    selections.ThrottledBroadcastClientsSelections(0);
                }
                return Task.CompletedTask;
            });
            return removed;
        }

        /// <summary>The socket closed: drops the client's state (under the gate) and stops its consumer.</summary>
        public async Task RemoveClientAsync(int socketId)
        {
            if (_selectionQueues.TryRemove(socketId, out var queue))
                queue.Dispose(); // DequeueAsync returns null, which ends the consumer
            _processingTasks.TryRemove(socketId, out _);

            await ExecuteUnderGateAsync(() =>
            {
                wsCoordinator.RemoveWebSocket(socketId);
                selections.CleanClientSelection(socketId);
                links.updateCrossDataSetSelection();
                selections.ThrottledBroadcastClientsSelections(0);
                selections.RemoveClient(socketId);
                return Task.CompletedTask;
            });
        }

        private async Task ExecuteUnderGateAsync(Func<Task> action)
        {
            await _messageGate.WaitAsync().ConfigureAwait(false);
            try
            {
                await action().ConfigureAwait(false);
            }
            finally
            {
                _messageGate.Release();
            }
        }

        private async Task ProcessSelectionQueueAsync(int socketId, BoundedPreserveLastQueue queue)
        {
            try
            {
                while (true)
                {
                    var msg = await queue.DequeueAsync().ConfigureAwait(false);
                    if (msg is null)
                        return;

                    // A failing selection is skipped: the consumer must keep running for this client.
                    try
                    {
                        // Lock only when the selection is actually being applied.
                        await ExecuteUnderGateAsync(() =>
                        {
                            selections.UpdateClientSelection(socketId, msg.Value.clientsSelections![0]);
                            links.updateCrossDataSetSelection();
                            selections.ThrottledBroadcastClientsSelections(0);
                            return Task.CompletedTask;
                        });
                    }
                    catch (Exception ex)
                    {
                        Console.WriteLine($"Failed applying a selection of socket {socketId}: {ex.Message}");
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Exception in selection processor for socket {socketId}: {ex}");
            }
        }
    }
}