namespace PanCafe.Server.Domain;

// Response DTOs — serialized as camelCase (configured in Program.cs) so the
// existing React dashboard consumes them unchanged. All dates are ISO-8601 UTC.

public record StaffUserDto(
    string Id, string Username, string DisplayName, string Role,
    bool Active, bool MustChangePassword, string CreatedAt);

public record ActiveSessionInfo(
    string Id, string ComputerId, string ComputerName,
    string? MemberId, string? MemberName, string Mode,
    string? TariffId, string? TariffName, int PricePerHour,
    string StartedAt, int? PlannedMinutes, int? RemainingSeconds,
    int ElapsedSeconds, int CurrentCost, string? PausedAt);

public record ComputerDto(
    string Id, string Name, string Zone, string Status, bool Enrolled,
    string? LastSeenAt, string? AgentVersion, string? IpAddress, string? Specs,
    bool Active, ActiveSessionInfo? ActiveSession);

public record TariffDto(
    string Id, string Name, string Kind, int PricePerHour,
    int? FixedMinutes, int? FixedPrice, string? Description,
    bool IsDefault, bool Active);

public record MemberDto(
    string Id, string Code, string FullName, string? Phone, string? Email,
    int Balance, bool Active, string? Notes, string CreatedAt, int? TotalSpent);

public record MemberTxDto(string Id, string Type, int Amount, string? Note, string CreatedAt);

public record ProductDto(
    string Id, string Name, string? Sku, string Category,
    int PurchasePrice, int SalePrice, int StockQty, int LowStockThreshold, bool Active);

public record OrderItemDto(string Id, string ProductId, string ProductName, int Qty, int UnitPrice, int Total);

public record OrderDto(
    string Id, string? SessionId, string? MemberId, string? StaffId,
    string Status, int Total, string CreatedAt, List<OrderItemDto> Items);

public record ShiftDto(
    string Id, string StaffId, string StaffName, string OpenedAt, string? ClosedAt,
    int OpeningCash, int? ClosingCash, int? ExpectedCash, string? Notes);

public record SettingsDto(
    string CafeName, string Currency, string CurrencySymbol,
    string Language, string Theme, int SessionWarningMinutes);

public record AuditLogDto(
    string Id, string? StaffId, string? StaffName, string Action,
    string Entity, string? EntityId, string? Detail, string? Ip, string CreatedAt);

// Payload the agent shows on lock/session screens.
public record AgentSessionView(
    string SessionId, string Mode, string StartedAt, int? PlannedMinutes,
    int? RemainingSeconds, string? MemberName, string CafeName);

public record EndSessionResult(
    string SessionId, string Status, int ElapsedSeconds, int TimeCost,
    int OrdersTotal, int TotalDue, bool Collected);
