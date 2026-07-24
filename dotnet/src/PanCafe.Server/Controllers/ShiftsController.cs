using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Entities;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Services;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/shifts")]
[Authorize]
public class ShiftsController(AppDbContext db, AuditService audit) : ControllerBase
{
    public record OpenBody(int OpeningCash);
    public record CloseBody(int ClosingCash, string? Notes);

    private static ShiftDto Dto(Shift s, string staffName) =>
        new(s.Id, s.StaffId, staffName, s.OpenedAt.Iso(), s.ClosedAt.Iso(),
            s.OpeningCash, s.ClosingCash, s.ExpectedCash, s.Notes);

    private async Task<(int cash, int card, int member)> SumByMethodAsync(string shiftId)
    {
        var pays = await db.Payments.Where(p => p.ShiftId == shiftId).ToListAsync();
        return (pays.Where(p => p.Method == "CASH").Sum(p => p.Amount),
                pays.Where(p => p.Method == "CARD").Sum(p => p.Amount),
                pays.Where(p => p.Method == "MEMBER_BALANCE").Sum(p => p.Amount));
    }

    [HttpGet("current")]
    public async Task<IActionResult> Current()
    {
        var shift = await db.Shifts.FirstOrDefaultAsync(s => s.StaffId == this.StaffId() && s.ClosedAt == null);
        if (shift is null) return Ok((object?)null);
        var (cash, card, member) = await SumByMethodAsync(shift.Id);
        var staff = await db.StaffUsers.FirstOrDefaultAsync(u => u.Id == shift.StaffId);
        return Ok(new { shift = Dto(shift, staff?.DisplayName ?? ""), summary = new { cashPayments = cash, cardPayments = card, memberBalancePayments = member } });
    }

    [HttpPost("open")]
    public async Task<IActionResult> Open([FromBody] OpenBody body)
    {
        if (body.OpeningCash < 0) throw new ApiException(400, "Opening cash cannot be negative");
        if (await db.Shifts.AnyAsync(s => s.StaffId == this.StaffId() && s.ClosedAt == null))
            throw new ApiException(409, "You already have an open shift");
        var shift = new Shift { StaffId = this.StaffId(), OpeningCash = body.OpeningCash };
        db.Shifts.Add(shift);
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "shift.open", "Shift", shift.Id, ip: this.ClientIp());
        var staff = await db.StaffUsers.FirstOrDefaultAsync(u => u.Id == this.StaffId());
        return Ok(Dto(shift, staff?.DisplayName ?? ""));
    }

    [HttpPost("close")]
    public async Task<IActionResult> Close([FromBody] CloseBody body)
    {
        if (body.ClosingCash < 0) throw new ApiException(400, "Closing cash cannot be negative");
        var shift = await db.Shifts.FirstOrDefaultAsync(s => s.StaffId == this.StaffId() && s.ClosedAt == null)
            ?? throw new ApiException(404, "No open shift");
        var (cash, card, member) = await SumByMethodAsync(shift.Id);
        var expected = shift.OpeningCash + cash;
        shift.ClosingCash = body.ClosingCash;
        shift.ExpectedCash = expected;
        shift.Notes = body.Notes;
        shift.ClosedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "shift.close", "Shift", shift.Id, ip: this.ClientIp());
        var staff = await db.StaffUsers.FirstOrDefaultAsync(u => u.Id == this.StaffId());
        return Ok(new
        {
            shift = Dto(shift, staff?.DisplayName ?? ""),
            summary = new
            {
                openingCash = shift.OpeningCash, cashPayments = cash, cardPayments = card,
                memberBalancePayments = member, expectedCash = expected,
                closingCash = body.ClosingCash, difference = body.ClosingCash - expected,
            },
        });
    }

    [Authorize(Policy = "Admin")]
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] int take = 20)
    {
        take = Math.Clamp(take, 1, 100);
        var total = await db.Shifts.CountAsync();
        var rows = await db.Shifts.Include(s => s.Staff).OrderByDescending(s => s.OpenedAt).Take(take).ToListAsync();
        return Ok(new { rows = rows.Select(s => Dto(s, s.Staff?.DisplayName ?? "")), total });
    }

    [HttpGet("{id}/summary")]
    public async Task<IActionResult> Summary(string id)
    {
        var shift = await db.Shifts.Include(s => s.Staff).FirstOrDefaultAsync(s => s.Id == id)
            ?? throw new ApiException(404, "Shift not found");
        if (!this.IsAdmin() && shift.StaffId != this.StaffId()) throw new ApiException(403, "Not allowed");
        var (cash, card, member) = await SumByMethodAsync(id);
        var payments = await db.Payments.Where(p => p.ShiftId == id).OrderByDescending(p => p.CreatedAt).Take(200).ToListAsync();
        return Ok(new
        {
            shift = Dto(shift, shift.Staff?.DisplayName ?? ""),
            byMethod = new { CASH = cash, CARD = card, MEMBER_BALANCE = member },
            payments = payments.Select(p => new { id = p.Id, amount = p.Amount, method = p.Method, note = p.Note, createdAt = p.CreatedAt.Iso() }),
        });
    }
}
