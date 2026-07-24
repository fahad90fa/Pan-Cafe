using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Entities;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Security;
using PanCafe.Server.Services;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/staff")]
[Authorize(Policy = "Admin")]
public partial class StaffController(AppDbContext db, AuditService audit) : ControllerBase
{
    [GeneratedRegex("^[a-zA-Z0-9_.-]{3,32}$")]
    private static partial Regex UsernameRegex();

    public record CreateBody(string? Username, string? DisplayName, string? Role, string? Password);
    public record UpdateBody(string? DisplayName, string? Role, bool? Active);
    public record ResetBody(string? NewPassword);

    private static StaffUserDto Dto(StaffUser s) =>
        new(s.Id, s.Username, s.DisplayName, s.Role, s.Active, s.MustChangePassword, s.CreatedAt.Iso());

    [HttpGet]
    public async Task<IActionResult> List()
    {
        var rows = await db.StaffUsers.OrderBy(s => s.CreatedAt).ToListAsync();
        return Ok(rows.Select(Dto));
    }

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateBody body)
    {
        var username = (body.Username ?? "").Trim();
        if (!UsernameRegex().IsMatch(username))
            throw new ApiException(400, "Username must be 3–32 chars (letters, numbers, _ . -)");
        var displayName = (body.DisplayName ?? "").Trim();
        if (displayName.Length is 0 or > 64) throw new ApiException(400, "Display name is required");
        var role = body.Role == "ADMIN" ? "ADMIN" : "CASHIER";
        var problem = Crypto.PasswordProblems(body.Password ?? "");
        if (problem != null) throw new ApiException(400, problem);
        if (await db.StaffUsers.AnyAsync(u => u.Username == username))
            throw new ApiException(409, "Username is already taken");

        var user = new StaffUser
        {
            Username = username,
            DisplayName = displayName,
            Role = role,
            PasswordHash = Crypto.HashPassword(body.Password!),
            MustChangePassword = true,
        };
        db.StaffUsers.Add(user);
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "staff.create", "StaffUser", user.Id, new { username, role }, this.ClientIp());
        return Ok(Dto(user));
    }

    [HttpPatch("{id}")]
    public async Task<IActionResult> Update(string id, [FromBody] UpdateBody body)
    {
        var user = await db.StaffUsers.FirstOrDefaultAsync(u => u.Id == id)
            ?? throw new ApiException(404, "Staff not found");

        if (id == this.StaffId() && (body.Role == "CASHIER" || body.Active == false))
            throw new ApiException(400, "You cannot demote or deactivate your own account");

        if (body.DisplayName != null) user.DisplayName = body.DisplayName.Trim();
        if (body.Role != null) user.Role = body.Role == "ADMIN" ? "ADMIN" : "CASHIER";
        if (body.Active.HasValue)
        {
            user.Active = body.Active.Value;
            if (!body.Active.Value)
                await db.RefreshTokens.Where(t => t.StaffId == id && t.RevokedAt == null)
                    .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, DateTime.UtcNow));
        }
        user.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "staff.update", "StaffUser", id, ip: this.ClientIp());
        return Ok(Dto(user));
    }

    [HttpPost("{id}/reset-password")]
    public async Task<IActionResult> ResetPassword(string id, [FromBody] ResetBody body)
    {
        var user = await db.StaffUsers.FirstOrDefaultAsync(u => u.Id == id)
            ?? throw new ApiException(404, "Staff not found");
        var problem = Crypto.PasswordProblems(body.NewPassword ?? "");
        if (problem != null) throw new ApiException(400, problem);
        user.PasswordHash = Crypto.HashPassword(body.NewPassword!);
        user.MustChangePassword = true;
        user.UpdatedAt = DateTime.UtcNow;
        await db.RefreshTokens.Where(t => t.StaffId == id && t.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, DateTime.UtcNow));
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "staff.reset_password", "StaffUser", id, ip: this.ClientIp());
        return Ok(new { ok = true });
    }
}
