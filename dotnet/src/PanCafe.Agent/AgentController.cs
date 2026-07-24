using System.Diagnostics;
using System.Windows;

namespace PanCafe.Agent;

/// <summary>
/// Orchestrates the agent: windows, the server link, and remote commands.
/// The WPF equivalent of the Electron main process.
/// </summary>
public class AgentController(Application app)
{
    private AgentConfig? _config;
    private AgentClient? _client;
    private LockWindow? _lock;
    private OverlayWindow? _overlay;
    private EnrollWindow? _enroll;
    private bool _unlocked;
    private bool _muted;

    public void Start()
    {
        _config = AgentConfig.Load();
        if (_config is null)
        {
            ShowEnroll();
        }
        else
        {
            ApplyLock();
            _ = ConnectAsync();
        }
    }

    private void OnUi(Action a) => app.Dispatcher.Invoke(a);

    private void ShowEnroll()
    {
        _enroll = new EnrollWindow();
        _enroll.OnSubmit += async (url, token) =>
        {
            var res = await AgentClient.EnrollAsync(url, token);
            if (res.Error != null || res.DeviceId is null || res.DeviceKey is null) return res.Error ?? "Enrollment failed";
            _config = new AgentConfig
            {
                ServerUrl = url.TrimEnd('/'),
                DeviceId = res.DeviceId,
                DeviceKey = res.DeviceKey,
                ComputerName = res.ComputerName ?? "",
                CafeName = res.CafeName ?? "PanCafe",
            };
            _config.Save();
            OnUi(() =>
            {
                _enroll?.Close();
                ApplyLock();
            });
            _ = ConnectAsync();
            return null;
        };
        _enroll.Show();
    }

    private async Task ConnectAsync()
    {
        if (_config is null) return;
        _client = new AgentClient(_config);
        _client.OnUnlock += v => OnUi(() => ApplyUnlock(v));
        _client.OnLock += () => OnUi(ApplyLock);
        _client.OnTick += p => OnUi(() => _overlay?.ApplyTick(p));
        _client.OnWarning += _ => OnUi(() => _overlay?.FlashWarning());
        _client.OnCommand += c => OnUi(() => HandleCommand(c));
        _client.OnScreenshot += HandleScreenshot;
        _client.OnConnectionChanged += connected => OnUi(() =>
            _lock?.SetState(_config.CafeName, _config.ComputerName, connected));

        try { await _client.StartAsync(); }
        catch { OnUi(() => _lock?.SetState(_config.CafeName, _config.ComputerName, false)); }
    }

    private void ApplyLock()
    {
        _unlocked = false;
        _overlay?.Hide();
        _lock ??= new LockWindow();
        _lock.SetState(_config?.CafeName ?? "PanCafe", _config?.ComputerName ?? "",
            _client?.IsConnected ?? false);
        _lock.Show();
        _lock.Activate();
        _lock.Topmost = true;
    }

    private void ApplyUnlock(AgentSessionView view)
    {
        _unlocked = true;
        _overlay ??= new OverlayWindow();
        _overlay.SetSession(view);
        _overlay.Show();
        _lock?.Hide();
    }

    private void HandleCommand(RemoteCommand cmd)
    {
        switch (cmd.Type)
        {
            case "LOCK": ApplyLock(); break;
            case "UNLOCK": _unlocked = true; _lock?.Hide(); break;
            case "MESSAGE":
                if (_unlocked) _overlay?.FlashWarning();
                else if (cmd.Message != null) _lock?.ShowMessage(cmd.Message);
                break;
            case "MUTE": if (!_muted) { NativeMethods.ToggleMute(); _muted = true; } break;
            case "UNMUTE": if (_muted) { NativeMethods.ToggleMute(); _muted = false; } break;
            case "FREEZE_INPUT": NativeMethods.BlockInput(true); break;
            case "UNFREEZE_INPUT": NativeMethods.BlockInput(false); break;
            case "RESTART": RunShutdown("/r"); break;
            case "SHUTDOWN": RunShutdown("/s"); break;
        }
    }

    private void HandleScreenshot(ScreenshotRequest req)
    {
        // Capture off the UI thread, then push back over the hub.
        Task.Run(async () =>
        {
            var dataUrl = ScreenCapture.CaptureDataUrl(req.MaxWidth);
            if (_client != null) await _client.SendScreenshotAsync(req.RequestId, dataUrl);
        });
    }

    private void RunShutdown(string flag)
    {
        if (_lock != null) _lock.AllowClose = true;
        try
        {
            Process.Start(new ProcessStartInfo("shutdown", $"{flag} /t 5") { CreateNoWindow = true, UseShellExecute = false });
        }
        catch { /* best effort */ }
    }
}
