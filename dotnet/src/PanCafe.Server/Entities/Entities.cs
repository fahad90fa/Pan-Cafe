using System.ComponentModel.DataAnnotations;

namespace PanCafe.Server.Entities;

// All money values are integers in minor units (paisa/cents).
// Status/kind fields are strings (SQLite has no native enums) — the allowed
// values live in PanCafe.Server.Domain.Constants.

public class StaffUser
{
    [Key] public string Id { get; set; } = Ids.New();
    public string Username { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string Role { get; set; } = "CASHIER"; // ADMIN | CASHIER
    public bool Active { get; set; } = true;
    public bool MustChangePassword { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public List<RefreshToken> RefreshTokens { get; set; } = new();
}

public class RefreshToken
{
    [Key] public string Id { get; set; } = Ids.New();
    public string TokenHash { get; set; } = "";
    public string StaffId { get; set; } = "";
    public StaffUser? Staff { get; set; }
    public DateTime ExpiresAt { get; set; }
    public DateTime? RevokedAt { get; set; }
    public string? ReplacedById { get; set; }
    public string? Ip { get; set; }
    public string? UserAgent { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Computer
{
    [Key] public string Id { get; set; } = Ids.New();
    public string Name { get; set; } = "";
    public string Zone { get; set; } = "Main";
    public string Status { get; set; } = "OFFLINE"; // OFFLINE | LOCKED | IN_SESSION | MAINTENANCE
    public string? EnrollTokenHash { get; set; }
    public string? DeviceKeyHash { get; set; }
    public DateTime? EnrolledAt { get; set; }
    public DateTime? LastSeenAt { get; set; }
    public string? AgentVersion { get; set; }
    public string? IpAddress { get; set; }
    public string? Specs { get; set; }
    public bool Active { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public List<Session> Sessions { get; set; } = new();
}

public class Tariff
{
    [Key] public string Id { get; set; } = Ids.New();
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "HOURLY"; // HOURLY | PACKAGE
    public int PricePerHour { get; set; }
    public int? FixedMinutes { get; set; }
    public int? FixedPrice { get; set; }
    public string? Description { get; set; }
    public bool IsDefault { get; set; }
    public bool Active { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public List<Session> Sessions { get; set; } = new();
}

public class Member
{
    [Key] public string Id { get; set; } = Ids.New();
    public string Code { get; set; } = "";
    public string FullName { get; set; } = "";
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public int Balance { get; set; }
    public bool Active { get; set; } = true;
    public string? Notes { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public List<MemberTransaction> Transactions { get; set; } = new();
    public List<Session> Sessions { get; set; } = new();
}

public class MemberTransaction
{
    [Key] public string Id { get; set; } = Ids.New();
    public string MemberId { get; set; } = "";
    public Member? Member { get; set; }
    public string Type { get; set; } = "TOPUP"; // TOPUP | SPEND | REFUND | ADJUST
    public int Amount { get; set; } // signed
    public string? Note { get; set; }
    public string? StaffId { get; set; }
    public string? SessionId { get; set; }
    public string? OrderId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Session
{
    [Key] public string Id { get; set; } = Ids.New();
    public string ComputerId { get; set; } = "";
    public Computer? Computer { get; set; }
    public string? MemberId { get; set; }
    public Member? Member { get; set; }
    public string? StaffId { get; set; }
    public string? TariffId { get; set; }
    public Tariff? Tariff { get; set; }
    public string Mode { get; set; } = "PREPAID_TIME"; // PREPAID_TIME | OPEN_TIME | MEMBER_BALANCE
    public string Status { get; set; } = "ACTIVE"; // ACTIVE | COMPLETED | CANCELLED
    public int PricePerHour { get; set; } // frozen at start
    public DateTime StartedAt { get; set; } = DateTime.UtcNow;
    public int? PlannedMinutes { get; set; }
    public DateTime? EndedAt { get; set; }
    public DateTime? PausedAt { get; set; }
    public long PausedMsTotal { get; set; }
    public DateTime? WarningSentAt { get; set; }
    public int AmountDue { get; set; }
    public int AmountPaid { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public List<Order> Orders { get; set; } = new();
}

public class Product
{
    [Key] public string Id { get; set; } = Ids.New();
    public string Name { get; set; } = "";
    public string? Sku { get; set; }
    public string Category { get; set; } = "General";
    public int PurchasePrice { get; set; }
    public int SalePrice { get; set; }
    public int StockQty { get; set; }
    public int LowStockThreshold { get; set; } = 5;
    public bool Active { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public List<StockMovement> StockMovements { get; set; } = new();
    public List<OrderItem> OrderItems { get; set; } = new();
}

public class StockMovement
{
    [Key] public string Id { get; set; } = Ids.New();
    public string ProductId { get; set; } = "";
    public Product? Product { get; set; }
    public string Type { get; set; } = "PURCHASE"; // PURCHASE | SALE | ADJUST | WASTE
    public int Qty { get; set; } // signed
    public int? UnitCost { get; set; }
    public string? Note { get; set; }
    public string? StaffId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Order
{
    [Key] public string Id { get; set; } = Ids.New();
    public string? SessionId { get; set; }
    public Session? Session { get; set; }
    public string? MemberId { get; set; }
    public string? StaffId { get; set; }
    public string Status { get; set; } = "PAID"; // PAID | ON_SESSION | CANCELLED
    public int Total { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public List<OrderItem> Items { get; set; } = new();
}

public class OrderItem
{
    [Key] public string Id { get; set; } = Ids.New();
    public string OrderId { get; set; } = "";
    public Order? Order { get; set; }
    public string ProductId { get; set; } = "";
    public Product? Product { get; set; }
    public int Qty { get; set; }
    public int UnitPrice { get; set; }
    public int Total { get; set; }
}

public class Payment
{
    [Key] public string Id { get; set; } = Ids.New();
    public int Amount { get; set; }
    public string Method { get; set; } = "CASH"; // CASH | CARD | MEMBER_BALANCE
    public string? SessionId { get; set; }
    public string? OrderId { get; set; }
    public string? MemberId { get; set; }
    public string? StaffId { get; set; }
    public string? ShiftId { get; set; }
    public string? Note { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Shift
{
    [Key] public string Id { get; set; } = Ids.New();
    public string StaffId { get; set; } = "";
    public StaffUser? Staff { get; set; }
    public DateTime OpenedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ClosedAt { get; set; }
    public int OpeningCash { get; set; }
    public int? ClosingCash { get; set; }
    public int? ExpectedCash { get; set; }
    public string? Notes { get; set; }

    public List<Payment> Payments { get; set; } = new();
}

public class PrintJob
{
    [Key] public string Id { get; set; } = Ids.New();
    public string? ComputerId { get; set; }
    public string? MemberId { get; set; }
    public int Pages { get; set; }
    public int Amount { get; set; }
    public string? Note { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class Setting
{
    [Key] public string Key { get; set; } = "";
    public string Value { get; set; } = "";
}

public class AuditLog
{
    [Key] public string Id { get; set; } = Ids.New();
    public string? StaffId { get; set; }
    public StaffUser? Staff { get; set; }
    public string Action { get; set; } = "";
    public string Entity { get; set; } = "";
    public string? EntityId { get; set; }
    public string? Detail { get; set; }
    public string? Ip { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Collision-resistant sortable-ish id (cuid-like), no external dep.</summary>
public static class Ids
{
    public static string New() => "c" + Guid.NewGuid().ToString("n");
}
