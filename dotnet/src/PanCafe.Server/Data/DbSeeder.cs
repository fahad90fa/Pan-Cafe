using PanCafe.Server.Entities;
using PanCafe.Server.Security;

namespace PanCafe.Server.Data;

/// <summary>First-run seed: admin (forced password change), tariffs, PCs, products.</summary>
public static class DbSeeder
{
    public static void Seed(AppDbContext db)
    {
        if (!db.StaffUsers.Any(u => u.Username == "admin"))
        {
            db.StaffUsers.Add(new StaffUser
            {
                Username = "admin",
                DisplayName = "Administrator",
                Role = "ADMIN",
                PasswordHash = Crypto.HashPassword("ChangeMe123!"),
                MustChangePassword = true,
            });
        }

        void Tariff(string name, string kind, int rate, bool def = false, int? min = null, int? price = null, string? desc = null)
        {
            if (!db.Tariffs.Any(t => t.Name == name))
                db.Tariffs.Add(new Tariff
                {
                    Name = name, Kind = kind, PricePerHour = rate, IsDefault = def,
                    FixedMinutes = min, FixedPrice = price, Description = desc,
                });
        }
        Tariff("Standard Hourly", "HOURLY", 20000, def: true);
        Tariff("Gaming Hourly", "HOURLY", 30000);
        Tariff("3 Hour Package", "PACKAGE", 0, min: 180, price: 50000, desc: "Best value bundle");

        for (var i = 1; i <= 8; i++)
        {
            var name = $"PC-{i:D2}";
            if (!db.Computers.Any(c => c.Name == name))
                db.Computers.Add(new Computer { Name = name, Zone = i <= 4 ? "Gaming" : "Browsing" });
        }

        void Product(string name, string cat, int buy, int sell, int qty)
        {
            if (!db.Products.Any(p => p.Name == name))
                db.Products.Add(new Product { Name = name, Category = cat, PurchasePrice = buy, SalePrice = sell, StockQty = qty });
        }
        Product("Coca Cola 500ml", "Drinks", 8000, 12000, 48);
        Product("Lays Chips", "Snacks", 5000, 8000, 36);
        Product("Coffee", "Drinks", 6000, 15000, 100);
        Product("Instant Noodles", "Food", 9000, 15000, 24);

        db.SaveChanges();
    }
}
