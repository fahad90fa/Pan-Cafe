using PanCafe.Server.Entities;
using PanCafe.Server.Infrastructure;

namespace PanCafe.Server.Domain;

/// <summary>Pure time/cost math shared by the session engine and the agent hub.</summary>
public static class SessionMath
{
    public static int ElapsedSeconds(Session s)
    {
        var now = DateTime.UtcNow;
        var pausedLive = s.PausedAt.HasValue ? (long)(now - s.PausedAt.Value).TotalMilliseconds : 0;
        var ms = (long)(now - s.StartedAt).TotalMilliseconds - s.PausedMsTotal - pausedLive;
        return (int)Math.Max(0, ms / 1000);
    }

    /// <summary>Remaining seconds, or null for OPEN_TIME. Requires Member loaded for MEMBER_BALANCE.</summary>
    public static int? RemainingSeconds(Session s, int elapsed)
    {
        return s.Mode switch
        {
            "PREPAID_TIME" => (s.PlannedMinutes ?? 0) * 60 - elapsed,
            "MEMBER_BALANCE" => Money.SecondsAffordable(s.Member?.Balance ?? 0, s.PricePerHour) - elapsed,
            _ => null,
        };
    }

    public static ActiveSessionInfo ToActiveInfo(Session s)
    {
        var elapsed = ElapsedSeconds(s);
        var remaining = RemainingSeconds(s, elapsed);
        var currentCost = s.Mode == "PREPAID_TIME" ? s.AmountDue : Money.CostForSeconds(elapsed, s.PricePerHour);
        return new ActiveSessionInfo(
            s.Id, s.ComputerId, s.Computer?.Name ?? "",
            s.MemberId, s.Member?.FullName, s.Mode,
            s.TariffId, s.Tariff?.Name, s.PricePerHour,
            s.StartedAt.Iso(), s.PlannedMinutes, remaining,
            elapsed, currentCost, s.PausedAt.Iso());
    }

    public static AgentSessionView ToAgentView(Session s, string cafeName)
    {
        var elapsed = ElapsedSeconds(s);
        return new AgentSessionView(
            s.Id, s.Mode, s.StartedAt.Iso(), s.PlannedMinutes,
            RemainingSeconds(s, elapsed), s.Member?.FullName, cafeName);
    }
}
