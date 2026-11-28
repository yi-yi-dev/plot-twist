using System.Collections.Concurrent;
using System.Security.Cryptography;
using plot_twist_back_end.Messages;

namespace plot_twist_back_end.Core;

/// <summary>
/// One collaborative session, with its own clients, datasets, links, selections and message gate.
/// Lobbies live in memory: they are lost when the server restarts.
/// </summary>
public sealed class Lobby
{
    public string Code { get; }
    public string Name { get; }
    /// <summary>Set for the lobby created by a demo button (one lobby per demo).</summary>
    public string? DemoKey { get; }
    public DateTime CreatedAt { get; } = DateTime.UtcNow;
    public MessageHandler Handler { get; }

    public Lobby(string code, string name, string? demoKey)
    {
        Code = code;
        Name = name;
        DemoKey = demoKey;
        var wsCoordinator = new WebSocketCoordinator();
        var links = new CrossDataSetLinks(wsCoordinator);
        var selections = new ClientsSelections(wsCoordinator, links);
        Handler = new MessageHandler(selections, links, wsCoordinator);
    }
}

public sealed class LobbyManager
{
    // Lowercase letters and digits, without look-alikes (0/o, 1/l/i).
    private const string CodeAlphabet = "abcdefghjkmnpqrstuvwxyz23456789";

    private readonly ConcurrentDictionary<string, Lobby> _lobbies = new();
    private readonly object _createLock = new();

    public ICollection<Lobby> All => _lobbies.Values;

    public Lobby? Get(string? code) => code != null && _lobbies.TryGetValue(code, out var lobby) ? lobby : null;

    public Lobby? Remove(string code) => _lobbies.TryRemove(code, out var lobby) ? lobby : null;

    /// <summary>
    /// Creates a lobby. Names are unique (ignoring case). With a demo key, returns the demo's lobby
    /// if it already exists, without touching its links.
    /// </summary>
    public (Lobby? lobby, bool created, string? error) Create(string? name, string? demoKey, Link[]? links, string? linksOperator)
    {
        name = name?.Trim();
        if (string.IsNullOrEmpty(name)) return (null, false, "The lobby needs a name");
        if (name.Length > 60) return (null, false, "The name can have at most 60 characters");

        lock (_createLock)
        {
            var existing = _lobbies.Values.FirstOrDefault(l => demoKey != null && l.DemoKey == demoKey);
            if (existing != null) return (existing, false, null);
            if (_lobbies.Values.Any(l => string.Equals(l.Name, name, StringComparison.OrdinalIgnoreCase)))
                return (null, false, "There is already a lobby with that name");

            string code;
            do code = RandomNumberGenerator.GetString(CodeAlphabet, 6); while (_lobbies.ContainsKey(code));

            var lobby = new Lobby(code, name, demoKey);
            if (links is { Length: > 0 }) lobby.Handler.links.UpdateClientsLinks(links, linksOperator ?? "And");
            _lobbies[code] = lobby;
            return (lobby, true, null);
        }
    }
}
