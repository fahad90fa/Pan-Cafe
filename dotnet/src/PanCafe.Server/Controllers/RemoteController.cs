using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Realtime;
using PanCafe.Server.Services;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/remote")]
[Authorize]
public class RemoteController(AppDbContext db, RealtimeService rt, AuditService audit) : ControllerBase
{
    public record CommandBody(string? Type, string? Message);
    public record ScreenshotBody(int? MaxWidth);
    public record BroadcastBody(string? Type, string? Message, bool? OnlyIdle);

    private static readonly HashSet<string> AdminOnly =
        ["UNLOCK", "RESTART", "SHUTDOWN", "FREEZE_INPUT", "UNFREEZE_INPUT"];
    private static readonly HashSet<string> AllCommands =
        ["LOCK", "UNLOCK", "MESSAGE", "RESTART", "SHUTDOWN", "MUTE", "UNMUTE", "FREEZE_INPUT", "UNFREEZE_INPUT"];

    [HttpPost("{computerId}/command")]
    public async Task<IActionResult> Command(string computerId, [FromBody] CommandBody body)
    {
        var type = body.Type ?? "";
        if (!AllCommands.Contains(type)) throw new ApiException(400, "Invalid command");
        if (type == "MESSAGE" && string.IsNullOrWhiteSpace(body.Message)) throw new ApiException(400, "message is required");
        if (AdminOnly.Contains(type) && !this.IsAdmin()) throw new ApiException(403, "Admin privileges required");

        await DispatchAsync(computerId, type, body.Message);
        return Ok(new { ok = true });
    }

    private async Task DispatchAsync(string computerId, string type, string? message)
    {
        var computer = await db.Computers.FirstOrDefaultAsync(c => c.Id == computerId);
        if (computer is null || !computer.Active) throw new ApiException(404, "Computer not found");
        if (!rt.IsAgentOnline(computerId)) throw new ApiException(409, "Computer agent is offline");

        if (type is "LOCK" or "UNLOCK" && await db.Sessions.AnyAsync(s => s.ComputerId == computerId && s.Status == "ACTIVE"))
            throw new ApiException(409, type == "LOCK"
                ? "Computer has an active session; end the session instead"
                : "Computer has an active session");

        object payload = type == "MESSAGE" ? new { type, message } : new { type };
        await rt.SendToAgent(computerId, Events.AgentCommand, payload);
        if (type == "LOCK") { computer.Status = "LOCKED"; await db.SaveChangesAsync(); }
        if (type is "LOCK" or "UNLOCK") await rt.EmitDashboard(Events.ComputersChanged, new { });

        audit.Log(this.StaffId(), $"remote.{type.ToLowerInvariant()}", "Computer", computerId,
            new { computerName = computer.Name }, this.ClientIp());
    }

    [HttpPost("{computerId}/screenshot")]
    public async Task<IActionResult> Screenshot(string computerId, [FromBody] ScreenshotBody? body)
    {
        var maxWidth = Math.Clamp(body?.MaxWidth ?? 480, 160, 1280);
        var computer = await db.Computers.FirstOrDefaultAsync(c => c.Id == computerId);
        if (computer is null || !computer.Active) throw new ApiException(404, "Computer not found");
        if (!rt.IsAgentOnline(computerId)) throw new ApiException(409, "Computer agent is offline");
        var requestId = Guid.NewGuid().ToString("n");
        await rt.SendToAgent(computerId, Events.AgentScreenshot, new { requestId, maxWidth });
        return Ok(new { ok = true, requestId });
    }

    [Authorize(Policy = "Admin")]
    [HttpPost("broadcast")]
    public async Task<IActionResult> Broadcast([FromBody] BroadcastBody body)
    {
        var type = body.Type ?? "";
        if (type is not ("LOCK" or "UNLOCK" or "MESSAGE" or "MUTE" or "UNMUTE" or "SCREENSHOT"))
            throw new ApiException(400, "Invalid broadcast type");
        if (type == "MESSAGE" && string.IsNullOrWhiteSpace(body.Message)) throw new ApiException(400, "message is required");

        var computers = await db.Computers.Where(c => c.Active).Select(c => new { c.Id, c.Name }).ToListAsync();
        var busy = (await db.Sessions.Where(s => s.Status == "ACTIVE").Select(s => s.ComputerId).ToListAsync()).ToHashSet();

        var sent = 0;
        foreach (var c in computers)
        {
            if (!rt.IsAgentOnline(c.Id)) continue;
            var isBusy = busy.Contains(c.Id);
            if (type is "LOCK" or "UNLOCK" && isBusy) continue;
            if (body.OnlyIdle == true && isBusy) continue;

            if (type == "SCREENSHOT")
                await rt.SendToAgent(c.Id, Events.AgentScreenshot, new { requestId = Guid.NewGuid().ToString("n"), maxWidth = 480 });
            else
            {
                object payload = type == "MESSAGE" ? new { type, message = body.Message } : new { type };
                await rt.SendToAgent(c.Id, Events.AgentCommand, payload);
                if (type == "LOCK")
                    await db.Computers.Where(x => x.Id == c.Id).ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, "LOCKED"));
            }
            sent++;
        }
        if (type is "LOCK" or "UNLOCK") await rt.EmitDashboard(Events.ComputersChanged, new { });
        audit.Log(this.StaffId(), $"remote.broadcast.{type.ToLowerInvariant()}", "Computer", null,
            new { sent, onlyIdle = body.OnlyIdle ?? false }, this.ClientIp());
        return Ok(new { ok = true, sent });
    }
}
