namespace PanCafe.Server.Domain;

/// <summary>SignalR method names, mirroring the TypeScript socket contract.</summary>
public static class Events
{
    // Server -> dashboard
    public const string ComputersChanged = "computers:changed";
    public const string SessionStarted = "session:started";
    public const string SessionEnded = "session:ended";
    public const string SessionTick = "session:tick";
    public const string SessionWarning = "session:warning";
    public const string AgentOnline = "agent:online";
    public const string AgentOffline = "agent:offline";
    public const string StockLow = "stock:low";
    public const string ScreenshotReady = "screenshot:ready";

    // Server -> agent
    public const string AgentUnlock = "agent:unlock";
    public const string AgentLock = "agent:lock";
    public const string AgentUpdate = "agent:update";
    public const string AgentCommand = "agent:command";
    public const string AgentWarning = "agent:warning";
    public const string AgentScreenshot = "agent:screenshot";
}
