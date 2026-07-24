using Microsoft.AspNetCore.SignalR;

namespace PanCafe.Server.Realtime;

/// <summary>
/// Central push surface used by controllers and the session engine. Wraps the
/// two hub contexts so callers never touch SignalR directly.
/// </summary>
public class RealtimeService(
    IHubContext<DashboardHub> dashboard,
    IHubContext<AgentHub> agent,
    AgentRegistry registry)
{
    public Task EmitDashboard(string ev, object payload) =>
        dashboard.Clients.All.SendAsync(ev, payload);

    public Task SendToAgent(string computerId, string ev, object payload)
    {
        var connId = registry.ConnectionFor(computerId);
        return connId is null ? Task.CompletedTask : agent.Clients.Client(connId).SendAsync(ev, payload);
    }

    public bool IsAgentOnline(string computerId) => registry.IsOnline(computerId);
}
