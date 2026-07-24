using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Infrastructure;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/audit")]
[Authorize(Policy = "Admin")]
public class AuditController(AppDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(
        [FromQuery] int take = 50, [FromQuery] int skip = 0,
        [FromQuery] string? action = null, [FromQuery] string? entity = null, [FromQuery] string? staffId = null)
    {
        take = Math.Clamp(take, 1, 200);
        var q = db.AuditLogs.Include(a => a.Staff).AsQueryable();
        if (!string.IsNullOrEmpty(action)) q = q.Where(a => a.Action == action);
        if (!string.IsNullOrEmpty(entity)) q = q.Where(a => a.Entity == entity);
        if (!string.IsNullOrEmpty(staffId)) q = q.Where(a => a.StaffId == staffId);

        var total = await q.CountAsync();
        var rows = await q.OrderByDescending(a => a.CreatedAt).Skip(Math.Max(0, skip)).Take(take).ToListAsync();
        var dtos = rows.Select(a => new AuditLogDto(
            a.Id, a.StaffId, a.Staff?.DisplayName, a.Action, a.Entity, a.EntityId, a.Detail, a.Ip, a.CreatedAt.Iso()));
        return Ok(new { rows = dtos, total });
    }
}
