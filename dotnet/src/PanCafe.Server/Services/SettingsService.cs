using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Entities;

namespace PanCafe.Server.Services;

public class SettingsService(AppDbContext db)
{
    public static readonly SettingsDto Defaults =
        new("PanCafe Pro", "PKR", "Rs", "en", "neon-dark", 5);

    public async Task<SettingsDto> GetAsync()
    {
        var map = await db.Settings.ToDictionaryAsync(s => s.Key, s => s.Value);
        string V(string k, string d) => map.TryGetValue(k, out var v) ? v : d;
        return new SettingsDto(
            V("cafeName", Defaults.CafeName),
            V("currency", Defaults.Currency),
            V("currencySymbol", Defaults.CurrencySymbol),
            V("language", Defaults.Language),
            V("theme", Defaults.Theme),
            int.TryParse(V("sessionWarningMinutes", Defaults.SessionWarningMinutes.ToString()), out var n)
                ? n : Defaults.SessionWarningMinutes);
    }

    public async Task SetAsync(string key, string value)
    {
        var existing = await db.Settings.FindAsync(key);
        if (existing is null) db.Settings.Add(new Setting { Key = key, Value = value });
        else existing.Value = value;
        await db.SaveChangesAsync();
    }
}
