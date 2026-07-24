using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Services;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/settings")]
[Authorize]
public class SettingsController(SettingsService settings, AuditService audit) : ControllerBase
{
    public record PatchBody(string? CafeName, string? Currency, string? CurrencySymbol,
        string? Language, string? Theme, int? SessionWarningMinutes);

    [HttpGet]
    public async Task<IActionResult> Get() => Ok(await settings.GetAsync());

    [Authorize(Policy = "Admin")]
    [HttpPatch]
    public async Task<IActionResult> Patch([FromBody] PatchBody body)
    {
        if (body.CafeName is { } cn) { if (cn.Trim().Length is 0 or > 60) throw new ApiException(400, "Invalid cafe name"); await settings.SetAsync("cafeName", cn.Trim()); }
        if (body.Currency is { } cu) { if (cu.Length is < 2 or > 8) throw new ApiException(400, "Invalid currency"); await settings.SetAsync("currency", cu); }
        if (body.CurrencySymbol is { } cs) { if (cs.Length is 0 or > 5) throw new ApiException(400, "Invalid symbol"); await settings.SetAsync("currencySymbol", cs); }
        if (body.Language is { } lg) { if (lg.Length is < 2 or > 8) throw new ApiException(400, "Invalid language"); await settings.SetAsync("language", lg); }
        if (body.Theme is { } th) { if (th.Length is 0 or > 30) throw new ApiException(400, "Invalid theme"); await settings.SetAsync("theme", th); }
        if (body.SessionWarningMinutes is { } sw) { if (sw is < 1 or > 60) throw new ApiException(400, "Invalid warning minutes"); await settings.SetAsync("sessionWarningMinutes", sw.ToString()); }

        audit.Log(this.StaffId(), "settings.update", "Setting", null, body, this.ClientIp());
        return Ok(await settings.GetAsync());
    }
}
