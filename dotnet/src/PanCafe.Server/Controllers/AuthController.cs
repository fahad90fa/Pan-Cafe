using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Entities;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Security;
using PanCafe.Server.Services;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/auth")]
[EnableRateLimiting("strict")]
public class AuthController(
    AppDbContext db, TokenService tokens, AppConfig config,
    AuditService audit, IWebHostEnvironment env) : ControllerBase
{
    public record LoginBody(string? Username, string? Password);
    public record ChangePasswordBody(string? CurrentPassword, string? NewPassword);

    private const string CookieName = "pancafe_rt";

    private static StaffUserDto Dto(StaffUser s) =>
        new(s.Id, s.Username, s.DisplayName, s.Role, s.Active, s.MustChangePassword, s.CreatedAt.Iso());

    private void SetRefreshCookie(string raw) =>
        Response.Cookies.Append(CookieName, raw, new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Secure = env.IsProduction(),
            Path = "/api/auth",
            MaxAge = TimeSpan.FromSeconds(config.RefreshTokenTtlSeconds),
        });

    private async Task<(string access, StaffUserDto staff)> IssueSessionAsync(StaffUser user)
    {
        var raw = Crypto.NewOpaqueToken();
        db.RefreshTokens.Add(new RefreshToken
        {
            TokenHash = Crypto.Sha256(raw),
            StaffId = user.Id,
            ExpiresAt = DateTime.UtcNow.AddSeconds(config.RefreshTokenTtlSeconds),
            Ip = this.ClientIp(),
            UserAgent = Request.Headers.UserAgent.ToString(),
        });
        await db.SaveChangesAsync();
        SetRefreshCookie(raw);
        return (tokens.SignAccessToken(user.Id, user.Username, user.Role), Dto(user));
    }

    [HttpPost("login")]
    public async Task<IActionResult> Login([FromBody] LoginBody body)
    {
        var username = (body.Username ?? "").Trim();
        var password = body.Password ?? "";
        if (username.Length is 0 or > 64 || password.Length is 0 or > 128)
            throw new ApiException(401, "Invalid username or password");

        var user = await db.StaffUsers.FirstOrDefaultAsync(u => u.Username == username);
        // Same generic error for unknown user vs wrong password (no enumeration).
        if (user is null || !user.Active || !Crypto.VerifyPassword(password, user.PasswordHash))
            throw new ApiException(401, "Invalid username or password");

        var (access, staff) = await IssueSessionAsync(user);
        audit.Log(user.Id, "auth.login", "StaffUser", user.Id, ip: this.ClientIp());
        return Ok(new { accessToken = access, staff });
    }

    [HttpPost("refresh")]
    public async Task<IActionResult> Refresh()
    {
        var raw = Request.Cookies[CookieName];
        if (string.IsNullOrEmpty(raw)) throw new ApiException(401, "Not authenticated");

        var token = await db.RefreshTokens.Include(t => t.Staff)
            .FirstOrDefaultAsync(t => t.TokenHash == Crypto.Sha256(raw));
        if (token is null) throw new ApiException(401, "Not authenticated");

        if (token.RevokedAt != null)
        {
            // Reuse of a rotated token -> compromise; revoke the whole family.
            await db.RefreshTokens.Where(t => t.StaffId == token.StaffId && t.RevokedAt == null)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, DateTime.UtcNow));
            audit.Log(token.StaffId, "auth.refresh_reuse", "StaffUser", token.StaffId, ip: this.ClientIp());
            throw new ApiException(401, "Session invalidated");
        }
        if (token.ExpiresAt <= DateTime.UtcNow || token.Staff is null || !token.Staff.Active)
            throw new ApiException(401, "Session expired");

        // Rotate.
        var raw2 = Crypto.NewOpaqueToken();
        var next = new RefreshToken
        {
            TokenHash = Crypto.Sha256(raw2),
            StaffId = token.StaffId,
            ExpiresAt = DateTime.UtcNow.AddSeconds(config.RefreshTokenTtlSeconds),
            Ip = this.ClientIp(),
            UserAgent = Request.Headers.UserAgent.ToString(),
        };
        db.RefreshTokens.Add(next);
        token.RevokedAt = DateTime.UtcNow;
        token.ReplacedById = next.Id;
        await db.SaveChangesAsync();
        SetRefreshCookie(raw2);
        return Ok(new { accessToken = tokens.SignAccessToken(token.Staff.Id, token.Staff.Username, token.Staff.Role), staff = Dto(token.Staff) });
    }

    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        var raw = Request.Cookies[CookieName];
        if (!string.IsNullOrEmpty(raw))
        {
            await db.RefreshTokens.Where(t => t.TokenHash == Crypto.Sha256(raw) && t.RevokedAt == null)
                .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, DateTime.UtcNow));
        }
        Response.Cookies.Delete(CookieName, new CookieOptions { Path = "/api/auth" });
        return Ok(new { ok = true });
    }

    [Authorize]
    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        var user = await db.StaffUsers.FirstOrDefaultAsync(u => u.Id == this.StaffId());
        if (user is null || !user.Active) throw new ApiException(404, "Not found");
        return Ok(Dto(user));
    }

    [Authorize]
    [HttpPost("change-password")]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordBody body)
    {
        var user = await db.StaffUsers.FirstOrDefaultAsync(u => u.Id == this.StaffId())
            ?? throw new ApiException(404, "Not found");
        if (!Crypto.VerifyPassword(body.CurrentPassword ?? "", user.PasswordHash))
            throw new ApiException(401, "Current password is incorrect");
        var problem = Crypto.PasswordProblems(body.NewPassword ?? "");
        if (problem != null) throw new ApiException(400, problem);

        user.PasswordHash = Crypto.HashPassword(body.NewPassword!);
        user.MustChangePassword = false;
        user.UpdatedAt = DateTime.UtcNow;
        // Force re-login everywhere.
        await db.RefreshTokens.Where(t => t.StaffId == user.Id && t.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, DateTime.UtcNow));
        await db.SaveChangesAsync();
        audit.Log(user.Id, "auth.change_password", "StaffUser", user.Id, ip: this.ClientIp());
        return Ok(new { ok = true });
    }
}
