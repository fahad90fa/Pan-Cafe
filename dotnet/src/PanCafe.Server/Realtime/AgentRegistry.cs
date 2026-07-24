using System.Collections.Concurrent;

namespace PanCafe.Server.Realtime;

/// <summary>Tracks which computer each live agent connection belongs to.</summary>
public class AgentRegistry
{
    // connectionId -> computerId
    private readonly ConcurrentDictionary<string, string> _byConnection = new();
    // computerId -> connectionId (one live agent per computer)
    private readonly ConcurrentDictionary<string, string> _byComputer = new();

    /// <summary>Registers a connection; returns the previous connection id to evict, if any.</summary>
    public string? Add(string connectionId, string computerId)
    {
        _byComputer.TryGetValue(computerId, out var stale);
        _byComputer[computerId] = connectionId;
        _byConnection[connectionId] = computerId;
        return stale != null && stale != connectionId ? stale : null;
    }

    /// <summary>Removes a connection. Returns the computerId if this was still the live one.</summary>
    public string? Remove(string connectionId)
    {
        if (!_byConnection.TryRemove(connectionId, out var computerId)) return null;
        if (_byComputer.TryGetValue(computerId, out var current) && current == connectionId)
        {
            _byComputer.TryRemove(computerId, out _);
            return computerId;
        }
        return null; // was already replaced
    }

    public bool IsOnline(string computerId) => _byComputer.ContainsKey(computerId);

    public string? ConnectionFor(string computerId) =>
        _byComputer.TryGetValue(computerId, out var c) ? c : null;

    public string? ComputerFor(string connectionId) =>
        _byConnection.TryGetValue(connectionId, out var c) ? c : null;
}
