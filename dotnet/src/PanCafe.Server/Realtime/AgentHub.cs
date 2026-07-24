using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Security;
using PanCafe.Server.Services;

namespace PanCafe.Server.Realtime;

/// <summary>
/// Cafe-floor agents connect here. Auth: deviceId + deviceKey passed as query
/// string on the connection; the deviceKey is compared in constant time against
/// the stored SHA-256 hash. Agents call Heartbeat and ScreenshotData; the server
/// pushes lock/unlock/command events.
/// </summary>
public class AgentHub(
    AppDbContext db,
    AgentRegistry registry,
    RealtimeService rt,
    SettingsService settings) : Hub
{
    public override async Task OnConnectedAsync()
    {
        var http = Context.GetHttpContext();
        var deviceId = http?.Request.Query["deviceId"].ToString() ?? "";
        var deviceKey = http?.Request.Query["deviceKey"].ToString() ?? "";
        var agentVersion = http?.Request.Query["agentVersion"].ToString();

        var computer = await db.Computers.FirstOrDefaultAsync(c => c.Id == deviceId);
        if (computer is null || !computer.Active || computer.DeviceKeyHash is null
            || !Crypto.SafeEquals(Crypto.Sha256(deviceKey), computer.DeviceKeyHash))
        {
            Context.Abort();
            return;
        }

        var stale = registry.Add(Context.ConnectionId, computer.Id);
        if (stale != null)
        {
            // Evict a previous connection for the same computer.
            await Clients.Client(stale).SendAsync("evicted");
        }

        var session = await db.Sessions
            .Include(s => s.Member)
            .FirstOrDefaultAsync(s => s.ComputerId == computer.Id && s.Status == "ACTIVE");

        computer.LastSeenAt = DateTime.UtcNow;
        computer.IpAddress = http?.Connection.RemoteIpAddress?.ToString();
        computer.AgentVersion = string.IsNullOrEmpty(agentVersion) ? computer.AgentVersion : agentVersion;
        computer.Status = session != null ? "IN_SESSION" : "LOCKED";
        await db.SaveChangesAsync();

        await rt.EmitDashboard(Events.AgentOnline, new { computerId = computer.Id });
        await rt.EmitDashboard(Events.ComputersChanged, new { });

        if (session != null && session.PausedAt == null)
        {
            var cafeName = (await settings.GetAsync()).CafeName;
            await Clients.Caller.SendAsync(Events.AgentUnlock, SessionMath.ToAgentView(session, cafeName));
        }
        else
        {
            await Clients.Caller.SendAsync(Events.AgentLock, new { });
        }

        await base.OnConnectedAsync();
    }

    public async Task Heartbeat()
    {
        var computerId = registry.ComputerFor(Context.ConnectionId);
        if (computerId is null) return;
        await db.Computers.Where(c => c.Id == computerId)
            .ExecuteUpdateAsync(s => s.SetProperty(c => c.LastSeenAt, DateTime.UtcNow));
    }

    /// <summary>Agent pushes a captured frame; relayed to all dashboards.</summary>
    public async Task ScreenshotData(string requestId, string dataUrl)
    {
        if (string.IsNullOrEmpty(dataUrl) || dataUrl.Length > 1_500_000) return;
        var computerId = registry.ComputerFor(Context.ConnectionId);
        if (computerId is null) return;
        await rt.EmitDashboard(Events.ScreenshotReady, new
        {
            computerId,
            dataUrl,
            capturedAt = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"),
        });
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        var computerId = registry.Remove(Context.ConnectionId);
        if (computerId != null)
        {
            var computer = await db.Computers.FirstOrDefaultAsync(c => c.Id == computerId);
            if (computer != null && computer.Status != "MAINTENANCE")
            {
                computer.Status = "OFFLINE";
                await db.SaveChangesAsync();
            }
            await rt.EmitDashboard(Events.AgentOffline, new { computerId });
            await rt.EmitDashboard(Events.ComputersChanged, new { });
        }
        await base.OnDisconnectedAsync(exception);
    }
}
