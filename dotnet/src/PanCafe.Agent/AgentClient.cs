using System.Net.Http;
using System.Net.Http.Json;
using Microsoft.AspNetCore.SignalR.Client;

namespace PanCafe.Agent;

/// <summary>
/// Wraps the SignalR connection to the server's /hubs/agent. Reconnects
/// automatically and surfaces server pushes as C# events on the UI thread.
/// </summary>
public class AgentClient(AgentConfig config)
{
    private HubConnection? _hub;
    public const string AgentVersion = "0.2.0-net";

    public event Action<AgentSessionView>? OnUnlock;
    public event Action? OnLock;
    public event Action<TickPayload>? OnTick;
    public event Action<int>? OnWarning;
    public event Action<RemoteCommand>? OnCommand;
    public event Action<ScreenshotRequest>? OnScreenshot;
    public event Action<bool>? OnConnectionChanged;

    public bool IsConnected => _hub?.State == HubConnectionState.Connected;

    public async Task StartAsync()
    {
        var baseUrl = config.ServerUrl.TrimEnd('/');
        var url = $"{baseUrl}/hubs/agent" +
                  $"?deviceId={Uri.EscapeDataString(config.DeviceId)}" +
                  $"&deviceKey={Uri.EscapeDataString(config.DeviceKey)}" +
                  $"&agentVersion={Uri.EscapeDataString(AgentVersion)}";

        _hub = new HubConnectionBuilder()
            .WithUrl(url)
            .WithAutomaticReconnect(new[] { TimeSpan.Zero, TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10) })
            .Build();

        _hub.On<AgentSessionView>("agent:unlock", v => OnUnlock?.Invoke(v));
        // Server always sends a payload object with lock; match a 1-arg handler.
        _hub.On<object>("agent:lock", _ => OnLock?.Invoke());
        _hub.On<TickPayload>("agent:update", p => OnTick?.Invoke(p));
        _hub.On<Dictionary<string, object>>("agent:warning", p =>
        {
            var rem = p.TryGetValue("remainingSeconds", out var r) && int.TryParse(r?.ToString(), out var n) ? n : 0;
            OnWarning?.Invoke(rem);
        });
        _hub.On<RemoteCommand>("agent:command", c => OnCommand?.Invoke(c));
        _hub.On<ScreenshotRequest>("agent:screenshot", s => OnScreenshot?.Invoke(s));
        _hub.On("evicted", () => { /* another agent for this PC connected; let reconnect handle it */ });

        _hub.Reconnected += _ => { OnConnectionChanged?.Invoke(true); return Task.CompletedTask; };
        _hub.Reconnecting += _ => { OnConnectionChanged?.Invoke(false); return Task.CompletedTask; };
        _hub.Closed += async _ =>
        {
            OnConnectionChanged?.Invoke(false);
            await Task.Delay(3000);
            try { await _hub.StartAsync(); OnConnectionChanged?.Invoke(true); } catch { /* retry on next cycle */ }
        };

        await _hub.StartAsync();
        OnConnectionChanged?.Invoke(true);
        _ = HeartbeatLoopAsync();
    }

    private async Task HeartbeatLoopAsync()
    {
        while (true)
        {
            await Task.Delay(30000);
            try { if (IsConnected) await _hub!.SendAsync("Heartbeat"); } catch { /* ignore */ }
        }
    }

    public async Task SendScreenshotAsync(string requestId, string dataUrl)
    {
        try { if (IsConnected) await _hub!.SendAsync("ScreenshotData", requestId, dataUrl); }
        catch { /* ignore */ }
    }

    /// <summary>One-time enrollment: exchange an enroll token for device credentials.</summary>
    public static async Task<EnrollResponse> EnrollAsync(string serverUrl, string enrollToken)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
            var url = serverUrl.TrimEnd('/') + "/api/agent/enroll";
            var res = await http.PostAsJsonAsync(url, new { enrollToken });
            var body = await res.Content.ReadFromJsonAsync<EnrollResponse>();
            if (body is null) return new EnrollResponse(null, null, null, null, "Enrollment failed");
            if (!res.IsSuccessStatusCode || body.DeviceId is null || body.DeviceKey is null)
                return body with { Error = body.Error ?? "Enrollment failed" };
            return body;
        }
        catch
        {
            return new EnrollResponse(null, null, null, null, "Could not reach the server");
        }
    }
}
