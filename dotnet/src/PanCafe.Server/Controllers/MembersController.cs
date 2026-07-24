using System.Security.Cryptography;
using System.Text.RegularExpressions;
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
[Route("api/members")]
[Authorize]
public partial class MembersController(AppDbContext db, PaymentService payments, AuditService audit) : ControllerBase
{
    [GeneratedRegex("^[A-Za-z0-9-]{3,20}$")]
    private static partial Regex CodeRegex();

    public record CreateBody(string? Code, string? FullName, string? Phone, string? Email, string? Notes);
    public record UpdateBody(string? FullName, string? Phone, string? Email, string? Notes, bool? Active);
    public record TopupBody(int Amount, string? Method);
    public record AdjustBody(int Amount, string? Note);

    private static MemberDto Dto(Member m, int? totalSpent = null) =>
        new(m.Id, m.Code, m.FullName, m.Phone, m.Email, m.Balance, m.Active, m.Notes, m.CreatedAt.Iso(), totalSpent);

    private static MemberTxDto TxDto(MemberTransaction t) =>
        new(t.Id, t.Type, t.Amount, t.Note, t.CreatedAt.Iso());

    [HttpGet]
    public async Task<IActionResult> Search([FromQuery] string? q)
    {
        var query = db.Members.AsQueryable();
        if (!string.IsNullOrWhiteSpace(q))
            query = query.Where(m => m.Code.Contains(q) || m.FullName.Contains(q) || (m.Phone != null && m.Phone.Contains(q)));
        var rows = await query.OrderByDescending(m => m.Active).ThenBy(m => m.FullName).Take(50).ToListAsync();
        return Ok(rows.Select(m => Dto(m)));
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> Get(string id)
    {
        var m = await db.Members.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Member not found");
        var txs = await db.MemberTransactions.Where(t => t.MemberId == id)
            .OrderByDescending(t => t.CreatedAt).Take(20).ToListAsync();
        var totalSpent = await db.MemberTransactions.Where(t => t.MemberId == id && t.Type == "SPEND").SumAsync(t => (int?)-t.Amount) ?? 0;
        return Ok(new
        {
            id = m.Id, code = m.Code, fullName = m.FullName, phone = m.Phone, email = m.Email,
            balance = m.Balance, active = m.Active, notes = m.Notes, createdAt = m.CreatedAt.Iso(),
            totalSpent, transactions = txs.Select(TxDto),
        });
    }

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateBody body)
    {
        var fullName = (body.FullName ?? "").Trim();
        if (fullName.Length is 0 or > 80) throw new ApiException(400, "Full name is required");
        if (body.Email is { Length: > 0 } && !body.Email.Contains('@')) throw new ApiException(400, "Invalid email");

        string code;
        if (!string.IsNullOrWhiteSpace(body.Code))
        {
            code = body.Code.Trim();
            if (!CodeRegex().IsMatch(code)) throw new ApiException(400, "Code must be 3–20 letters/numbers/-");
            if (await db.Members.AnyAsync(m => m.Code == code)) throw new ApiException(409, "That member code is taken");
        }
        else
        {
            do { code = "M" + RandomNumberGenerator.GetInt32(100000, 1000000); }
            while (await db.Members.AnyAsync(m => m.Code == code));
        }

        var member = new Member
        {
            Code = code, FullName = fullName, Phone = body.Phone, Email = body.Email, Notes = body.Notes,
        };
        db.Members.Add(member);
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "member.create", "Member", member.Id, ip: this.ClientIp());
        return Ok(Dto(member));
    }

    [HttpPatch("{id}")]
    public async Task<IActionResult> Update(string id, [FromBody] UpdateBody body)
    {
        var m = await db.Members.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Member not found");
        if (body.FullName != null) m.FullName = body.FullName.Trim();
        if (body.Phone != null) m.Phone = body.Phone;
        if (body.Email != null) m.Email = body.Email;
        if (body.Notes != null) m.Notes = body.Notes;
        if (body.Active.HasValue) m.Active = body.Active.Value;
        m.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "member.update", "Member", id, ip: this.ClientIp());
        return Ok(Dto(m));
    }

    [HttpPost("{id}/topup")]
    public async Task<IActionResult> Topup(string id, [FromBody] TopupBody body)
    {
        if (body.Amount is <= 0 or > 100_000_000) throw new ApiException(400, "Invalid amount");
        var method = body.Method is "CASH" or "CARD" ? body.Method : "CASH";
        var m = await db.Members.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Member not found");
        m.Balance += body.Amount;
        m.UpdatedAt = DateTime.UtcNow;
        db.MemberTransactions.Add(new MemberTransaction
        {
            MemberId = id, Type = "TOPUP", Amount = body.Amount, Note = "Balance top-up", StaffId = this.StaffId(),
        });
        await payments.RecordAsync(body.Amount, method, this.StaffId(), memberId: id, note: "Balance top-up");
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "member.topup", "Member", id, new { amount = body.Amount }, this.ClientIp());
        return Ok(Dto(m));
    }

    [Authorize(Policy = "Admin")]
    [HttpPost("{id}/adjust")]
    public async Task<IActionResult> Adjust(string id, [FromBody] AdjustBody body)
    {
        if (body.Amount == 0) throw new ApiException(400, "Amount must be non-zero");
        var note = (body.Note ?? "").Trim();
        if (note.Length is 0 or > 200) throw new ApiException(400, "A note is required");
        var m = await db.Members.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Member not found");
        if (m.Balance + body.Amount < 0) throw new ApiException(409, "Adjustment would make the balance negative");
        m.Balance += body.Amount;
        m.UpdatedAt = DateTime.UtcNow;
        db.MemberTransactions.Add(new MemberTransaction
        {
            MemberId = id, Type = "ADJUST", Amount = body.Amount, Note = note, StaffId = this.StaffId(),
        });
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "member.adjust", "Member", id, new { amount = body.Amount }, this.ClientIp());
        return Ok(Dto(m));
    }

    [HttpGet("{id}/transactions")]
    public async Task<IActionResult> Transactions(string id, [FromQuery] int take = 50)
    {
        take = Math.Clamp(take, 1, 100);
        var txs = await db.MemberTransactions.Where(t => t.MemberId == id)
            .OrderByDescending(t => t.CreatedAt).Take(take).ToListAsync();
        return Ok(txs.Select(TxDto));
    }
}
