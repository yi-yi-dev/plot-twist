using System.Net.WebSockets;
using System.Text;
using plot_twist_back_end.Core;

namespace plot_twist_back_end;
public static class PlotTwistBackEnd
{
    public static void Main(string[] args) {
        var builder = WebApplication.CreateBuilder(args);
        // PlotTwist__BindAddress=127.0.0.1 when the backend runs behind a proxy on the same server
        var bindAddress = builder.Configuration.GetValue("PlotTwist:BindAddress", "0.0.0.0")!;
        var port = builder.Configuration.GetValue("PlotTwist:Port", 5226);
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.Listen(System.Net.IPAddress.Parse(bindAddress), port);
            options.Limits.MaxRequestBodySize = 1024L * 1024 * 1024; // dataset uploads
        });

        // Enable CORS
        var services = builder.Services;
        services.AddCors(options =>
        {
            options.AddPolicy("AllowRequestFromAnyOrigin", policyBuilder =>
            {
                policyBuilder.AllowAnyOrigin() // Allow requests from a frontend served anywhere
                    .AllowAnyHeader()
                    .AllowAnyMethod();
            });
        });
        // Datasets travel compressed: gzip uploads and compressed downloads.
        services.AddRequestDecompression();
        services.AddResponseCompression(options => options.MimeTypes = ["application/json"]);

        var app = builder.Build();
        app.UseCors("AllowRequestFromAnyOrigin");
        app.UseRequestDecompression();
        app.UseResponseCompression();
        app.UseWebSockets();

        var lobbies = new LobbyManager();

        app.MapGet("/api/health", () => new
        {
            status = "ok",
            lobbies = lobbies.All.Count,
            clients = lobbies.All.Sum(l => l.Handler.wsCoordinator.Count),
        });
        LobbyApi.Map(app, lobbies);

        // WebSocket request handling: /ws?lobby=<code>
        app.Use(async (HttpContext context, RequestDelegate next) =>
        {
            if (context.WebSockets.IsWebSocketRequest)
            {
                using var webSocket = await context.WebSockets.AcceptWebSocketAsync(
                    new WebSocketAcceptContext { DangerousEnableCompression = true });
                var lobby = lobbies.Get(context.Request.Query["lobby"]);
                if (lobby == null)
                {
                    // e.g. the server restarted (lobbies live in memory) or the lobby was deleted
                    await webSocket.CloseOutputAsync((WebSocketCloseStatus)LobbyApi.LobbyNotFoundCloseCode,
                        "Lobby not found", CancellationToken.None);
                    return;
                }
                await HandleWebSocketCommunication(webSocket, lobby.Handler);
            }
            else
            {
                await next(context);
            }
        });

        app.Run();
    }

    private static async Task HandleWebSocketCommunication(WebSocket webSocket, MessageHandler messageHandler)
    {
        var connection = messageHandler.wsCoordinator.AddWebSocket(webSocket);
        int socketId = connection.Id;
        var sendLoop = connection.RunSendLoopAsync();
        Console.WriteLine($"New WebSocket connection with id: {socketId}");

        try
        {
            while (webSocket.State == WebSocketState.Open)
            {
                WebSocketReceiveResult result;
                using var ms = new MemoryStream();
                var buffer = new byte[4 * 1024];

                try
                {
                    // Accumulate fragmented frames
                    do
                    {
                        result = await webSocket.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);

                        if (result.CloseStatus.HasValue)
                        {
                            await webSocket.CloseOutputAsync(result.CloseStatus.Value, result.CloseStatusDescription, CancellationToken.None);
                            return;
                        }

                        ms.Write(buffer, 0, result.Count);
                    }
                    while (!result.EndOfMessage);
                }
                catch (WebSocketException)
                {
                    // Client disconnected unexpectedly
                    break;
                }

                // Decode complete JSON text
                ms.Seek(0, SeekOrigin.Begin);
                string json = Encoding.UTF8.GetString(ms.ToArray());
                try
                {
                    await messageHandler.HandleMessage(json, socketId);
                }
                catch (Exception ex)
                {
                    // An invalid message is dropped; it does not close the connection.
                    Console.WriteLine($"Invalid message from WebSocket {socketId}: {ex.Message}");
                }
            }
        }
        finally
        {
            connection.Stop();
            await sendLoop;
            await messageHandler.RemoveClientAsync(socketId);
            Console.WriteLine($"WebSocket with id {socketId} closed");
        }
    }
}
