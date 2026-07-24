using System.Threading;
using System.Windows;

namespace PanCafe.Agent;

/// <summary>
/// Entry point. Single-instance, keeps the WPF app alive explicitly (a kiosk
/// agent must never exit just because a window closed).
/// </summary>
public static class Program
{
    [STAThread]
    public static void Main()
    {
        using var mutex = new Mutex(true, "PanCafeAgent.SingleInstance", out var isNew);
        if (!isNew) return; // another copy already guards this PC

        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        var controller = new AgentController(app);
        app.Startup += (_, _) => controller.Start();
        app.Run();
    }
}
