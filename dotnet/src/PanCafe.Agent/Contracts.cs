using System.Text.Json.Serialization;

namespace PanCafe.Agent;

/// <summary>Session view pushed by the server (agent:unlock / agent:update).</summary>
public record AgentSessionView(
    [property: JsonPropertyName("sessionId")] string SessionId,
    [property: JsonPropertyName("mode")] string Mode,
    [property: JsonPropertyName("startedAt")] string StartedAt,
    [property: JsonPropertyName("plannedMinutes")] int? PlannedMinutes,
    [property: JsonPropertyName("remainingSeconds")] int? RemainingSeconds,
    [property: JsonPropertyName("memberName")] string? MemberName,
    [property: JsonPropertyName("cafeName")] string CafeName);

/// <summary>Timer sync payload (agent:update).</summary>
public record TickPayload(
    [property: JsonPropertyName("remainingSeconds")] int? RemainingSeconds,
    [property: JsonPropertyName("elapsedSeconds")] int? ElapsedSeconds,
    [property: JsonPropertyName("currentCost")] int? CurrentCost);

/// <summary>Remote command (agent:command).</summary>
public record RemoteCommand(
    [property: JsonPropertyName("type")] string Type,
    [property: JsonPropertyName("message")] string? Message);

/// <summary>Screenshot request (agent:screenshot).</summary>
public record ScreenshotRequest(
    [property: JsonPropertyName("requestId")] string RequestId,
    [property: JsonPropertyName("maxWidth")] int MaxWidth);

public record EnrollResponse(
    [property: JsonPropertyName("deviceId")] string? DeviceId,
    [property: JsonPropertyName("deviceKey")] string? DeviceKey,
    [property: JsonPropertyName("computerName")] string? ComputerName,
    [property: JsonPropertyName("cafeName")] string? CafeName,
    [property: JsonPropertyName("error")] string? Error);
