using System.IO;
using System.Text.Json;

namespace PanCafe.Agent;

public class AgentConfig
{
    public string ServerUrl { get; set; } = "";
    public string DeviceId { get; set; } = "";
    public string DeviceKey { get; set; } = "";
    public string ComputerName { get; set; } = "";
    public string CafeName { get; set; } = "PanCafe";

    private static string ConfigPath()
    {
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "PanCafeAgent");
        Directory.CreateDirectory(dir);
        return Path.Combine(dir, "agent-config.json");
    }

    public static AgentConfig? Load()
    {
        try
        {
            var path = ConfigPath();
            if (!File.Exists(path)) return null;
            var cfg = JsonSerializer.Deserialize<AgentConfig>(File.ReadAllText(path));
            return cfg is { ServerUrl.Length: > 0, DeviceId.Length: > 0, DeviceKey.Length: > 0 } ? cfg : null;
        }
        catch { return null; }
    }

    public void Save() => File.WriteAllText(ConfigPath(),
        JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }));
}
