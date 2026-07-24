using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Entities;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Realtime;

namespace PanCafe.Server.Services;

/// <summary>All session lifecycle logic. Mirrors the TypeScript session engine.</summary>
public class SessionService(
    AppDbContext db,
    RealtimeService rt,
    PaymentService payments,
    SettingsService settings,
    AuditService audit)
{
    private IQueryable<Session> WithRelations() =>
        db.Sessions.Include(s => s.Computer).Include(s => s.Member).Include(s => s.Tariff);

    public async Task<List<ActiveSessionInfo>> GetActiveAsync()
    {
        var sessions = await WithRelations().Where(s => s.Status == "ACTIVE").ToListAsync();
        return sessions.Select(SessionMath.ToActiveInfo).ToList();
    }

    public async Task<ActiveSessionInfo> StartAsync(
        string computerId, string mode, string staffId,
        string? tariffId, int? plannedMinutes, string? memberId, string? method)
    {
        var computer = await db.Computers.FirstOrDefaultAsync(c => c.Id == computerId)
            ?? throw new ApiException(404, "Computer not found");
        if (!computer.Active) throw new ApiException(404, "Computer not found");
        if (computer.Status == "MAINTENANCE") throw new ApiException(409, "Computer is in maintenance mode");
        if (await db.Sessions.AnyAsync(s => s.ComputerId == computerId && s.Status == "ACTIVE"))
            throw new ApiException(409, "Computer already has an active session");

        var tariff = tariffId != null
            ? await db.Tariffs.FirstOrDefaultAsync(t => t.Id == tariffId)
            : await db.Tariffs.FirstOrDefaultAsync(t => t.IsDefault && t.Active);
        if (tariff is null || !tariff.Active) throw new ApiException(400, "A valid tariff is required");

        var pricePerHour = tariff.PricePerHour;
        int? planned = null;
        var amountDue = 0;

        if (mode == "PREPAID_TIME")
        {
            if (tariff.Kind == "PACKAGE")
            {
                if (tariff.FixedMinutes is null or <= 0 || tariff.FixedPrice is null)
                    throw new ApiException(400, "Package tariff is misconfigured");
                planned = tariff.FixedMinutes;
                amountDue = tariff.FixedPrice.Value;
                pricePerHour = (int)Math.Round((double)tariff.FixedPrice.Value * 60 / tariff.FixedMinutes.Value);
            }
            else
            {
                if (plannedMinutes is null or <= 0)
                    throw new ApiException(400, "plannedMinutes is required for prepaid sessions");
                planned = plannedMinutes;
                amountDue = Money.CostForSeconds(plannedMinutes.Value * 60, pricePerHour);
            }
        }

        string? linkedMember = null;
        if (mode == "MEMBER_BALANCE")
        {
            if (memberId is null) throw new ApiException(400, "memberId is required for member sessions");
            var member = await db.Members.FirstOrDefaultAsync(m => m.Id == memberId)
                ?? throw new ApiException(404, "Member not found");
            if (!member.Active) throw new ApiException(404, "Member not found");
            if (member.Balance <= 0) throw new ApiException(409, "Member has no balance");
            if (pricePerHour <= 0) throw new ApiException(400, "Member sessions need an hourly tariff");
            linkedMember = member.Id;
        }
        else if (memberId != null)
        {
            linkedMember = memberId;
        }

        var session = new Session
        {
            ComputerId = computerId,
            MemberId = linkedMember,
            StaffId = staffId,
            TariffId = tariff.Id,
            Mode = mode,
            PricePerHour = pricePerHour,
            PlannedMinutes = planned,
            AmountDue = amountDue,
            AmountPaid = mode == "PREPAID_TIME" ? amountDue : 0,
        };
        db.Sessions.Add(session);

        if (mode == "PREPAID_TIME" && amountDue > 0)
            await payments.RecordAsync(amountDue, method ?? "CASH", staffId,
                sessionId: session.Id, memberId: linkedMember,
                note: $"Prepaid {planned} min on {computer.Name}");

        computer.Status = "IN_SESSION";
        await db.SaveChangesAsync();

        var full = await WithRelations().FirstAsync(s => s.Id == session.Id);
        var cafeName = (await settings.GetAsync()).CafeName;
        await rt.SendToAgent(computerId, Events.AgentUnlock, SessionMath.ToAgentView(full, cafeName));
        var info = SessionMath.ToActiveInfo(full);
        await rt.EmitDashboard(Events.SessionStarted, info);
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        audit.Log(staffId, "session.start", "Session", session.Id,
            new { computer = computer.Name, mode, amountDue });
        return info;
    }

    public async Task<EndSessionResult> EndAsync(string sessionId, string? staffId, bool cancelled, string? method)
    {
        var s = await WithRelations().FirstOrDefaultAsync(x => x.Id == sessionId)
            ?? throw new ApiException(404, "Session not found");
        if (s.Status != "ACTIVE") throw new ApiException(409, "Session is not active");

        var elapsed = SessionMath.ElapsedSeconds(s);
        if (s.Mode == "PREPAID_TIME" && s.PlannedMinutes.HasValue)
            elapsed = Math.Min(elapsed, s.PlannedMinutes.Value * 60);

        var timeCost = 0;
        if (!cancelled)
            timeCost = s.Mode == "PREPAID_TIME" ? s.AmountDue : Money.CostForSeconds(elapsed, s.PricePerHour);

        var openOrders = await db.Orders
            .Where(o => o.SessionId == s.Id && o.Status == "ON_SESSION").ToListAsync();
        var ordersTotal = cancelled ? 0 : openOrders.Sum(o => o.Total);

        var amountPaid = s.AmountPaid;
        var collected = false;

        if (!cancelled && s.Mode == "MEMBER_BALANCE" && s.MemberId != null)
        {
            var member = await db.Members.FirstAsync(m => m.Id == s.MemberId);
            var charge = Math.Min(timeCost, member.Balance);
            timeCost = charge;
            member.Balance -= charge;
            db.MemberTransactions.Add(new MemberTransaction
            {
                MemberId = member.Id, Type = "SPEND", Amount = -charge,
                Note = $"Session time on {s.Computer?.Name}", StaffId = staffId, SessionId = s.Id,
            });
            amountPaid += charge;
        }

        var dueNow = (s.Mode == "OPEN_TIME" && !cancelled ? timeCost : 0) + ordersTotal;

        if (dueNow > 0 && method != null)
        {
            if (method == "MEMBER_BALANCE")
            {
                if (s.MemberId is null) throw new ApiException(400, "No member attached to this session");
                var member = await db.Members.FirstAsync(m => m.Id == s.MemberId);
                if (member.Balance < dueNow) throw new ApiException(409, "Member balance is insufficient");
                member.Balance -= dueNow;
                db.MemberTransactions.Add(new MemberTransaction
                {
                    MemberId = member.Id, Type = "SPEND", Amount = -dueNow,
                    Note = $"Checkout on {s.Computer?.Name}", StaffId = staffId, SessionId = s.Id,
                });
            }
            if (staffId != null)
                await payments.RecordAsync(dueNow, method, staffId,
                    sessionId: s.Id, memberId: s.MemberId, note: $"Checkout {s.Computer?.Name}");
            amountPaid += dueNow;
            collected = true;
            foreach (var o in openOrders) o.Status = "PAID";
        }

        var finalStatus = cancelled ? "CANCELLED" : "COMPLETED";
        s.Status = finalStatus;
        s.EndedAt = DateTime.UtcNow;
        s.PausedAt = null;
        s.AmountDue = cancelled ? 0 : timeCost + ordersTotal;
        s.AmountPaid = amountPaid;
        if (s.Computer != null)
            s.Computer.Status = rt.IsAgentOnline(s.ComputerId) ? "LOCKED" : "OFFLINE";
        await db.SaveChangesAsync();

        await rt.SendToAgent(s.ComputerId, Events.AgentLock, new { });
        await rt.EmitDashboard(Events.SessionEnded, new { sessionId = s.Id, computerId = s.ComputerId });
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        audit.Log(staffId, cancelled ? "session.cancel" : "session.end", "Session", s.Id,
            new { computer = s.Computer?.Name, elapsed, timeCost, ordersTotal });

        return new EndSessionResult(s.Id, finalStatus, elapsed, timeCost, ordersTotal, dueNow, collected);
    }

    public async Task PauseAsync(string sessionId, string staffId)
    {
        var s = await WithRelations().FirstOrDefaultAsync(x => x.Id == sessionId)
            ?? throw new ApiException(404, "Session not found");
        if (s.Status != "ACTIVE") throw new ApiException(409, "Session is not active");
        if (s.PausedAt != null) throw new ApiException(409, "Session is already paused");
        s.PausedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        await rt.SendToAgent(s.ComputerId, Events.AgentLock, new { paused = true });
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        audit.Log(staffId, "session.pause", "Session", s.Id);
    }

    public async Task ResumeAsync(string sessionId, string staffId)
    {
        var s = await WithRelations().FirstOrDefaultAsync(x => x.Id == sessionId)
            ?? throw new ApiException(404, "Session not found");
        if (s.Status != "ACTIVE" || s.PausedAt is null) throw new ApiException(409, "Session is not paused");
        s.PausedMsTotal += (long)(DateTime.UtcNow - s.PausedAt.Value).TotalMilliseconds;
        s.PausedAt = null;
        await db.SaveChangesAsync();
        var cafeName = (await settings.GetAsync()).CafeName;
        await rt.SendToAgent(s.ComputerId, Events.AgentUnlock, SessionMath.ToAgentView(s, cafeName));
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        audit.Log(staffId, "session.resume", "Session", s.Id);
    }

    public async Task<ActiveSessionInfo> ExtendAsync(string sessionId, int addMinutes, string staffId, string method)
    {
        if (addMinutes <= 0) throw new ApiException(400, "addMinutes must be positive");
        var s = await WithRelations().FirstOrDefaultAsync(x => x.Id == sessionId)
            ?? throw new ApiException(404, "Session not found");
        if (s.Status != "ACTIVE") throw new ApiException(409, "Session is not active");
        if (s.Mode != "PREPAID_TIME") throw new ApiException(400, "Only prepaid sessions can be extended");
        if (s.PricePerHour <= 0) throw new ApiException(400, "Session has no hourly rate to extend with");

        var cost = Money.CostForSeconds(addMinutes * 60, s.PricePerHour);
        s.PlannedMinutes = (s.PlannedMinutes ?? 0) + addMinutes;
        s.AmountDue += cost;
        s.AmountPaid += cost;
        s.WarningSentAt = null;
        await payments.RecordAsync(cost, method, staffId,
            sessionId: s.Id, memberId: s.MemberId, note: $"Extended {addMinutes} min on {s.Computer?.Name}");
        await db.SaveChangesAsync();

        var cafeName = (await settings.GetAsync()).CafeName;
        await rt.SendToAgent(s.ComputerId, Events.AgentUpdate, SessionMath.ToAgentView(s, cafeName));
        var info = SessionMath.ToActiveInfo(s);
        await rt.EmitDashboard(Events.SessionTick, new[] { info });
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        audit.Log(staffId, "session.extend", "Session", s.Id, new { addMinutes, cost });
        return info;
    }
}
