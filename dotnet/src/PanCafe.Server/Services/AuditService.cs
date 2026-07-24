using System.Text.Json;
using PanCafe.Server.Data;
using PanCafe.Server.Entities;

namespace PanCafe.Server.Services;

public class AuditService(AppDbContext db, ILogger<AuditService> logger)
{
    /// <summary>Fire-and-forget audit write; never throws into the caller.</summary>
    public void Log(string? staffId, string action, string entity, string? entityId = null,
        object? detail = null, string? ip = null)
    {
        try
        {
            db.AuditLogs.Add(new AuditLog
            {
                StaffId = staffId,
                Action = action,
                Entity = entity,
                EntityId = entityId,
                Detail = detail is null ? null : JsonSerializer.Serialize(detail),
                Ip = ip,
            });
            db.SaveChanges();
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "audit write failed");
        }
    }
}
