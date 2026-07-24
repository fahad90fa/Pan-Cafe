using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Entities;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Realtime;
using PanCafe.Server.Security;
using PanCafe.Server.Services;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/computers")]
[Authorize]
public class ComputersController(
    AppDbContext db, RealtimeService rt, SessionService sessions, AuditService audit) : ControllerBase
{
    public record CreateBody(string? Name, string? Zone);
    public record UpdateBody(string? Name, string? Zone, bool? Active);
    public record MaintenanceBody(bool On);

    private static ComputerDto Dto(Computer c, ActiveSessionInfo? active) =>
        new(c.Id, c.Name, c.Zone, c.Status, c.DeviceKeyHash != null,
            c.LastSeenAt.Iso(), c.AgentVersion, c.IpAddress, c.Specs, c.Active, active);

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? includeInactive)
    {
        var q = db.Computers.AsQueryable();
        if (includeInactive != "1") q = q.Where(c => c.Active);
        var rows = await q.OrderBy(c => c.Name).ToListAsync();
        var active = await sessions.GetActiveAsync();
        var byComputer = active.ToDictionary(a => a.ComputerId);
        return Ok(rows.Select(c => Dto(c, byComputer.GetValueOrDefault(c.Id))));
    }

    [Authorize(Policy = "Admin")]
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateBody body)
    {
        var name = (body.Name ?? "").Trim();
        if (name.Length is 0 or > 40) throw new ApiException(400, "Name is required");
        var zone = string.IsNullOrWhiteSpace(body.Zone) ? "Main" : body.Zone.Trim();
        if (await db.Computers.AnyAsync(c => c.Name == name)) throw new ApiException(409, "A computer with that name exists");
        var c = new Computer { Name = name, Zone = zone };
        db.Computers.Add(c);
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "computer.create", "Computer", c.Id, new { name }, this.ClientIp());
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        return Ok(Dto(c, null));
    }

    [Authorize(Policy = "Admin")]
    [HttpPatch("{id}")]
    public async Task<IActionResult> Update(string id, [FromBody] UpdateBody body)
    {
        var c = await db.Computers.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Computer not found");
        if (body.Active == false && await db.Sessions.AnyAsync(s => s.ComputerId == id && s.Status == "ACTIVE"))
            throw new ApiException(409, "Computer has an active session");
        if (body.Name != null)
        {
            var name = body.Name.Trim();
            if (await db.Computers.AnyAsync(x => x.Name == name && x.Id != id))
                throw new ApiException(409, "A computer with that name exists");
            c.Name = name;
        }
        if (body.Zone != null) c.Zone = body.Zone.Trim();
        if (body.Active.HasValue) c.Active = body.Active.Value;
        c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "computer.update", "Computer", id, ip: this.ClientIp());
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        return Ok(Dto(c, null));
    }

    [Authorize(Policy = "Admin")]
    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(string id)
    {
        var c = await db.Computers.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Computer not found");
        if (await db.Sessions.AnyAsync(s => s.ComputerId == id && s.Status == "ACTIVE"))
            throw new ApiException(409, "Computer has an active session");
        c.Active = false;
        c.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "computer.delete", "Computer", id, ip: this.ClientIp());
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        return Ok(new { ok = true });
    }

    [Authorize(Policy = "Admin")]
    [HttpPost("{id}/enroll-token")]
    public async Task<IActionResult> EnrollToken(string id)
    {
        var c = await db.Computers.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Computer not found");
        var token = Crypto.NewOpaqueToken();
        c.EnrollTokenHash = Crypto.Sha256(token);
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "computer.enroll_token", "Computer", id, ip: this.ClientIp());
        return Ok(new { enrollToken = token });
    }

    [Authorize(Policy = "Admin")]
    [HttpPost("{id}/maintenance")]
    public async Task<IActionResult> Maintenance(string id, [FromBody] MaintenanceBody body)
    {
        var c = await db.Computers.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Computer not found");
        if (await db.Sessions.AnyAsync(s => s.ComputerId == id && s.Status == "ACTIVE"))
            throw new ApiException(409, "Computer has an active session");
        if (body.On)
        {
            c.Status = "MAINTENANCE";
            await rt.SendToAgent(id, Events.AgentLock, new { maintenance = true });
        }
        else
        {
            c.Status = rt.IsAgentOnline(id) ? "LOCKED" : "OFFLINE";
        }
        await db.SaveChangesAsync();
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        audit.Log(this.StaffId(), "computer.maintenance", "Computer", id, new { on = body.On }, this.ClientIp());
        return Ok(new { ok = true });
    }
}

[ApiController]
[Route("api/agent")]
[Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("strict")]
public class AgentController(
    AppDbContext db, RealtimeService rt, SettingsService settings, AuditService audit) : ControllerBase
{
    public record EnrollBody(string? EnrollToken);

    /// <summary>Unauthenticated: the one endpoint cafe-floor machines call to enroll.</summary>
    [HttpPost("enroll")]
    public async Task<IActionResult> Enroll([FromBody] EnrollBody body)
    {
        var token = (body.EnrollToken ?? "").Trim();
        if (token.Length is < 10 or > 200) throw new ApiException(404, "Invalid enrollment token");
        var hash = Crypto.Sha256(token);
        var computer = await db.Computers.FirstOrDefaultAsync(c => c.EnrollTokenHash == hash);
        if (computer is null || !computer.Active) throw new ApiException(404, "Invalid enrollment token");

        var deviceKey = Crypto.NewOpaqueToken();
        computer.DeviceKeyHash = Crypto.Sha256(deviceKey);
        computer.EnrollTokenHash = null;
        computer.EnrolledAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        audit.Log(null, "agent.enroll", "Computer", computer.Id, ip: this.ClientIp());
        await rt.EmitDashboard(Events.ComputersChanged, new { });
        var cafeName = (await settings.GetAsync()).CafeName;
        return Ok(new { deviceId = computer.Id, deviceKey, computerName = computer.Name, cafeName });
    }
}
