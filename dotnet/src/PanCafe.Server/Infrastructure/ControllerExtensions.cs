using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using PanCafe.Server.Entities;

namespace PanCafe.Server.Infrastructure;

public static class ControllerExtensions
{
    public static string StaffId(this ControllerBase c) =>
        c.User.FindFirstValue(ClaimTypes.NameIdentifier)
        ?? c.User.FindFirstValue("sub")
        ?? throw new ApiException(401, "Authentication required");

    public static string StaffRole(this ControllerBase c) =>
        c.User.FindFirstValue(ClaimTypes.Role) ?? c.User.FindFirstValue("role") ?? "CASHIER";

    public static bool IsAdmin(this ControllerBase c) => c.StaffRole() == "ADMIN";

    public static string ClientIp(this ControllerBase c) =>
        c.HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";

    public static string Iso(this DateTime dt) =>
        DateTime.SpecifyKind(dt, DateTimeKind.Utc).ToString("yyyy-MM-ddTHH:mm:ss.fffZ");

    public static string? Iso(this DateTime? dt) => dt.HasValue ? dt.Value.Iso() : null;
}
