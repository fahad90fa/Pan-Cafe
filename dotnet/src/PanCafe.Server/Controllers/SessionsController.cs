using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Services;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/sessions")]
[Authorize]
public class SessionsController(AppDbContext db, SessionService sessions) : ControllerBase
{
    public record StartBody(string? ComputerId, string? Mode, string? TariffId,
        int? PlannedMinutes, string? MemberId, string? Method);
    public record EndBody(string? Method);
    public record ExtendBody(int AddMinutes, string? Method);

    private static readonly HashSet<string> Modes = ["PREPAID_TIME", "OPEN_TIME", "MEMBER_BALANCE"];

    [HttpGet("active")]
    public async Task<IActionResult> Active() => Ok(await sessions.GetActiveAsync());

    [HttpPost("start")]
    public async Task<IActionResult> Start([FromBody] StartBody body)
    {
        if (string.IsNullOrEmpty(body.ComputerId)) throw new ApiException(400, "computerId is required");
        if (body.Mode is null || !Modes.Contains(body.Mode)) throw new ApiException(400, "Invalid mode");
        if (body.PlannedMinutes is < 1 or > 1440 and not null) throw new ApiException(400, "plannedMinutes out of range");
        var method = body.Method is "CASH" or "CARD" ? body.Method : "CASH";
        var info = await sessions.StartAsync(body.ComputerId, body.Mode, this.StaffId(),
            body.TariffId, body.PlannedMinutes, body.MemberId, method);
        return StatusCode(201, info);
    }

    [HttpPost("{id}/end")]
    public async Task<IActionResult> End(string id, [FromBody] EndBody? body)
    {
        var method = body?.Method is "CASH" or "CARD" or "MEMBER_BALANCE" ? body!.Method : null;
        return Ok(await sessions.EndAsync(id, this.StaffId(), false, method));
    }

    [HttpPost("{id}/cancel")]
    public async Task<IActionResult> Cancel(string id) =>
        Ok(await sessions.EndAsync(id, this.StaffId(), true, null));

    [HttpPost("{id}/pause")]
    public async Task<IActionResult> Pause(string id)
    {
        await sessions.PauseAsync(id, this.StaffId());
        return Ok(new { ok = true });
    }

    [HttpPost("{id}/resume")]
    public async Task<IActionResult> Resume(string id)
    {
        await sessions.ResumeAsync(id, this.StaffId());
        return Ok(new { ok = true });
    }

    [HttpPost("{id}/extend")]
    public async Task<IActionResult> Extend(string id, [FromBody] ExtendBody body)
    {
        if (body.AddMinutes is < 1 or > 1440) throw new ApiException(400, "addMinutes out of range");
        var method = body.Method is "CASH" or "CARD" ? body.Method : "CASH";
        return Ok(await sessions.ExtendAsync(id, body.AddMinutes, this.StaffId(), method));
    }

    [HttpGet("history")]
    public async Task<IActionResult> History(
        [FromQuery] int take = 25, [FromQuery] int skip = 0,
        [FromQuery] string? computerId = null, [FromQuery] string? memberId = null)
    {
        take = Math.Clamp(take, 1, 100);
        skip = Math.Max(0, skip);
        var q = db.Sessions
            .Include(s => s.Computer).Include(s => s.Member)
            .Where(s => s.Status == "COMPLETED" || s.Status == "CANCELLED");
        if (computerId != null) q = q.Where(s => s.ComputerId == computerId);
        if (memberId != null) q = q.Where(s => s.MemberId == memberId);

        var total = await q.CountAsync();
        var rows = await q.OrderByDescending(s => s.StartedAt).Skip(skip).Take(take).ToListAsync();

        // staff names in one lookup
        var staffIds = rows.Where(r => r.StaffId != null).Select(r => r.StaffId!).Distinct().ToList();
        var staffNames = await db.StaffUsers.Where(u => staffIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.DisplayName);

        var result = rows.Select(s => new
        {
            id = s.Id,
            computerName = s.Computer?.Name,
            memberName = s.Member?.FullName,
            staffName = s.StaffId != null ? staffNames.GetValueOrDefault(s.StaffId) : null,
            mode = s.Mode,
            status = s.Status,
            startedAt = s.StartedAt.Iso(),
            endedAt = s.EndedAt.Iso(),
            plannedMinutes = s.PlannedMinutes,
            amountDue = s.AmountDue,
            amountPaid = s.AmountPaid,
        });
        return Ok(new { rows = result, total });
    }
}
