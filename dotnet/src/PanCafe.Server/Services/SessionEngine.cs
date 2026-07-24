using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Realtime;
using PanCafe.Server.Security;

namespace PanCafe.Server.Services;

/// <summary>
/// Background loop that ticks active sessions: pushes live timers, fires the
/// one-time "time almost up" warning, and auto-checks-out expired sessions.
/// </summary>
public class SessionEngine(IServiceScopeFactory scopeFactory, AppConfig config, ILogger<SessionEngine> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var period = TimeSpan.FromMilliseconds(config.EngineTickMs);
        using var timer = new PeriodicTimer(period);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try { await TickAsync(); }
            catch (Exception ex) { logger.LogError(ex, "engine tick failed"); }
        }
    }

    private async Task TickAsync()
    {
        using var scope = scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var rt = scope.ServiceProvider.GetRequiredService<RealtimeService>();
        var settings = scope.ServiceProvider.GetRequiredService<SettingsService>();
        var sessions = scope.ServiceProvider.GetRequiredService<SessionService>();

        var active = await db.Sessions
            .Include(s => s.Computer).Include(s => s.Member).Include(s => s.Tariff)
            .Where(s => s.Status == "ACTIVE").ToListAsync();
        if (active.Count == 0) return;

        var warnAtSec = (await settings.GetAsync()).SessionWarningMinutes * 60;
        var infos = new List<ActiveSessionInfo>();

        foreach (var s in active)
        {
            var info = SessionMath.ToActiveInfo(s);
            infos.Add(info);
            if (s.PausedAt != null) continue;

            if (info.RemainingSeconds is <= 0)
            {
                try { await sessions.EndAsync(s.Id, null, false, null); }
                catch (Exception ex) { logger.LogError(ex, "auto-end failed for {Id}", s.Id); }
                continue;
            }

            if (info.RemainingSeconds is int rem && rem <= warnAtSec && s.WarningSentAt is null)
            {
                s.WarningSentAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
                await rt.EmitDashboard(Events.SessionWarning, new
                {
                    sessionId = s.Id, computerId = s.ComputerId,
                    computerName = s.Computer?.Name, remainingSeconds = rem,
                });
                await rt.SendToAgent(s.ComputerId, Events.AgentWarning, new { remainingSeconds = rem });
            }

            await rt.SendToAgent(s.ComputerId, Events.AgentUpdate, new
            {
                remainingSeconds = info.RemainingSeconds,
                elapsedSeconds = info.ElapsedSeconds,
                currentCost = info.CurrentCost,
            });
        }

        await rt.EmitDashboard(Events.SessionTick, infos);
    }
}
