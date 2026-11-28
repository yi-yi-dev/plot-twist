using System.Net.WebSockets;
using System.Text.Json;
using plot_twist_back_end.Core;
using plot_twist_back_end.Messages;

namespace plot_twist_back_end;

/// <summary>HTTP API for lobbies and their datasets. The real-time traffic stays on the WebSocket.</summary>
public static class LobbyApi
{
    // WebSocket close codes (4000-4999 are free for applications)
    public const int LobbyNotFoundCloseCode = 4404;
    public const int LobbyDeletedCloseCode = 4410;

    public record CreateLobbyRequest(string? name, string? demoKey, Link[]? links, string? linksOperator);

    public static void Map(WebApplication app, LobbyManager lobbies)
    {
        app.MapGet("/api/lobbies", () => lobbies.All.OrderBy(l => l.CreatedAt).Select(Summary));

        app.MapGet("/api/lobbies/{code}", (string code) =>
            lobbies.Get(code) is { } lobby ? Results.Json(Summary(lobby)) : Results.NotFound());

        app.MapPost("/api/lobbies", (CreateLobbyRequest req) =>
        {
            var (lobby, created, error) = lobbies.Create(req.name, req.demoKey, req.links, req.linksOperator);
            if (lobby == null) return Results.Conflict(new { error });
            return Results.Json(new { lobby.Code, lobby.Name, created }, statusCode: created ? 201 : 200);
        });

        // With people inside, deleting needs ?force=true (the client asks twice). They are
        // disconnected and go back to the lobby list.
        app.MapDelete("/api/lobbies/{code}", async (string code, bool? force) =>
        {
            var lobby = lobbies.Get(code);
            if (lobby == null) return Results.NotFound();
            var clients = lobby.Handler.wsCoordinator.Count;
            if (clients > 0 && force != true) return Results.Conflict(new { error = "The lobby is in use", clients });
            lobbies.Remove(code);
            await lobby.Handler.wsCoordinator.CloseAll((WebSocketCloseStatus)LobbyDeletedCloseCode, "Lobby deleted");
            return Results.NoContent();
        });

        // The dataset as JSON (DataSetInfo), usually gzip-compressed (Content-Encoding: gzip).
        app.MapPost("/api/lobbies/{code}/datasets", async (string code, HttpContext ctx) =>
        {
            var lobby = lobbies.Get(code);
            if (lobby == null) return Results.NotFound(new { error = "Lobby not found" });
            DataSetInfo dataSet;
            try
            {
                dataSet = await JsonSerializer.DeserializeAsync<DataSetInfo>(ctx.Request.Body);
            }
            catch (Exception ex) when (ex is JsonException or InvalidDataException)
            {
                return Results.BadRequest(new { error = "Invalid data-set" });
            }
            if (string.IsNullOrWhiteSpace(dataSet.name) || dataSet.fields == null || dataSet.table?.rows == null)
                return Results.BadRequest(new { error = "Invalid data-set" });

            var (meta, added) = await lobby.Handler.AddDataSetAsync(dataSet);
            return Results.Json(new { added, dataSet = meta });
        });

        app.MapGet("/api/lobbies/{code}/datasets/{name}", (string code, string name) =>
            lobbies.Get(code)?.Handler.links.GetDataSet(name) is { } dataSet
                ? Results.Json(dataSet)
                : Results.NotFound(new { error = "Data-set not found" }));

        app.MapDelete("/api/lobbies/{code}/datasets/{name}", async (string code, string name) =>
        {
            var lobby = lobbies.Get(code);
            if (lobby == null) return Results.NotFound(new { error = "Lobby not found" });
            return await lobby.Handler.RemoveDataSetAsync(name)
                ? Results.NoContent()
                : Results.NotFound(new { error = "Data-set not found" });
        });
    }

    private static object Summary(Lobby l) => new
    {
        code = l.Code,
        name = l.Name,
        clients = l.Handler.wsCoordinator.Count,
        dataSets = l.Handler.links.DataSetNames(),
    };
}
