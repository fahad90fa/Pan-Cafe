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
[Route("api/tariffs")]
[Authorize]
public class TariffsController(AppDbContext db, AuditService audit) : ControllerBase
{
    public record UpsertBody(string? Name, string? Kind, int? PricePerHour,
        int? FixedMinutes, int? FixedPrice, string? Description, bool? IsDefault);

    private static TariffDto Dto(Tariff t) =>
        new(t.Id, t.Name, t.Kind, t.PricePerHour, t.FixedMinutes, t.FixedPrice, t.Description, t.IsDefault, t.Active);

    private static void ValidateKind(string kind, int pricePerHour, int? fixedMinutes, int? fixedPrice)
    {
        if (kind == "HOURLY" && pricePerHour <= 0)
            throw new ApiException(400, "Hourly tariffs need a price per hour");
        if (kind == "PACKAGE" && (fixedMinutes is null or <= 0 || fixedPrice is null))
            throw new ApiException(400, "Package tariffs need fixed minutes and a fixed price");
    }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? includeInactive)
    {
        var q = db.Tariffs.AsQueryable();
        if (includeInactive != "1") q = q.Where(t => t.Active);
        var rows = await q.OrderByDescending(t => t.IsDefault).ThenBy(t => t.Name).Take(200).ToListAsync();
        return Ok(rows.Select(Dto));
    }

    [Authorize(Policy = "Admin")]
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] UpsertBody body)
    {
        var name = (body.Name ?? "").Trim();
        if (name.Length is 0 or > 60) throw new ApiException(400, "Name is required");
        var kind = body.Kind == "PACKAGE" ? "PACKAGE" : "HOURLY";
        var pricePerHour = Math.Max(0, body.PricePerHour ?? 0);
        ValidateKind(kind, pricePerHour, body.FixedMinutes, body.FixedPrice);
        if (await db.Tariffs.AnyAsync(t => t.Name == name)) throw new ApiException(409, "A tariff with that name exists");

        var t = new Tariff
        {
            Name = name, Kind = kind, PricePerHour = pricePerHour,
            FixedMinutes = kind == "PACKAGE" ? body.FixedMinutes : null,
            FixedPrice = kind == "PACKAGE" ? body.FixedPrice : null,
            Description = body.Description, IsDefault = body.IsDefault ?? false,
        };
        if (t.IsDefault)
            await db.Tariffs.Where(x => x.IsDefault).ExecuteUpdateAsync(s => s.SetProperty(x => x.IsDefault, false));
        db.Tariffs.Add(t);
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "tariff.create", "Tariff", t.Id, ip: this.ClientIp());
        return Ok(Dto(t));
    }

    [Authorize(Policy = "Admin")]
    [HttpPatch("{id}")]
    public async Task<IActionResult> Update(string id, [FromBody] UpsertBody body)
    {
        var t = await db.Tariffs.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Tariff not found");
        var name = body.Name?.Trim() ?? t.Name;
        var kind = body.Kind ?? t.Kind;
        var pricePerHour = body.PricePerHour ?? t.PricePerHour;
        var fixedMinutes = body.FixedMinutes ?? t.FixedMinutes;
        var fixedPrice = body.FixedPrice ?? t.FixedPrice;
        ValidateKind(kind, pricePerHour, fixedMinutes, fixedPrice);
        if (name != t.Name && await db.Tariffs.AnyAsync(x => x.Name == name))
            throw new ApiException(409, "A tariff with that name exists");

        t.Name = name; t.Kind = kind; t.PricePerHour = pricePerHour;
        t.FixedMinutes = kind == "PACKAGE" ? fixedMinutes : null;
        t.FixedPrice = kind == "PACKAGE" ? fixedPrice : null;
        if (body.Description != null) t.Description = body.Description;
        if (body.IsDefault == true)
        {
            await db.Tariffs.Where(x => x.IsDefault && x.Id != id).ExecuteUpdateAsync(s => s.SetProperty(x => x.IsDefault, false));
            t.IsDefault = true;
        }
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "tariff.update", "Tariff", id, ip: this.ClientIp());
        return Ok(Dto(t));
    }

    [Authorize(Policy = "Admin")]
    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(string id)
    {
        var t = await db.Tariffs.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Tariff not found");
        t.Active = false; t.IsDefault = false;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "tariff.delete", "Tariff", id, ip: this.ClientIp());
        return Ok(new { ok = true });
    }

    [Authorize(Policy = "Admin")]
    [HttpPost("{id}/make-default")]
    public async Task<IActionResult> MakeDefault(string id)
    {
        var t = await db.Tariffs.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Tariff not found");
        if (!t.Active) throw new ApiException(400, "Cannot default an inactive tariff");
        await db.Tariffs.Where(x => x.IsDefault && x.Id != id).ExecuteUpdateAsync(s => s.SetProperty(x => x.IsDefault, false));
        t.IsDefault = true;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "tariff.make_default", "Tariff", id, ip: this.ClientIp());
        return Ok(Dto(t));
    }
}
