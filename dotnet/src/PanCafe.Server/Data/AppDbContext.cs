using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Entities;

namespace PanCafe.Server.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<StaffUser> StaffUsers => Set<StaffUser>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<Computer> Computers => Set<Computer>();
    public DbSet<Tariff> Tariffs => Set<Tariff>();
    public DbSet<Member> Members => Set<Member>();
    public DbSet<MemberTransaction> MemberTransactions => Set<MemberTransaction>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<StockMovement> StockMovements => Set<StockMovement>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<Shift> Shifts => Set<Shift>();
    public DbSet<PrintJob> PrintJobs => Set<PrintJob>();
    public DbSet<Setting> Settings => Set<Setting>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<StaffUser>().HasIndex(x => x.Username).IsUnique();
        b.Entity<RefreshToken>().HasIndex(x => x.TokenHash).IsUnique();
        b.Entity<RefreshToken>().HasIndex(x => x.StaffId);
        b.Entity<RefreshToken>()
            .HasOne(x => x.Staff).WithMany(x => x.RefreshTokens)
            .HasForeignKey(x => x.StaffId).OnDelete(DeleteBehavior.Cascade);

        b.Entity<Computer>().HasIndex(x => x.Name).IsUnique();
        b.Entity<Tariff>().HasIndex(x => x.Name).IsUnique();

        b.Entity<Member>().HasIndex(x => x.Code).IsUnique();
        b.Entity<MemberTransaction>().HasIndex(x => x.MemberId);
        b.Entity<MemberTransaction>()
            .HasOne(x => x.Member).WithMany(x => x.Transactions)
            .HasForeignKey(x => x.MemberId).OnDelete(DeleteBehavior.Cascade);

        b.Entity<Session>().HasIndex(x => new { x.ComputerId, x.Status });
        b.Entity<Session>().HasIndex(x => x.Status);
        b.Entity<Session>().HasOne(x => x.Computer).WithMany(x => x.Sessions).HasForeignKey(x => x.ComputerId);
        b.Entity<Session>().HasOne(x => x.Member).WithMany(x => x.Sessions).HasForeignKey(x => x.MemberId).OnDelete(DeleteBehavior.SetNull);
        b.Entity<Session>().HasOne(x => x.Tariff).WithMany(x => x.Sessions).HasForeignKey(x => x.TariffId).OnDelete(DeleteBehavior.SetNull);

        b.Entity<Product>().HasIndex(x => x.Name).IsUnique();
        b.Entity<Product>().HasIndex(x => x.Sku).IsUnique();
        b.Entity<StockMovement>().HasIndex(x => x.ProductId);
        b.Entity<StockMovement>()
            .HasOne(x => x.Product).WithMany(x => x.StockMovements)
            .HasForeignKey(x => x.ProductId).OnDelete(DeleteBehavior.Cascade);

        b.Entity<Order>().HasIndex(x => x.SessionId);
        b.Entity<Order>().HasOne(x => x.Session).WithMany(x => x.Orders).HasForeignKey(x => x.SessionId).OnDelete(DeleteBehavior.SetNull);
        b.Entity<OrderItem>()
            .HasOne(x => x.Order).WithMany(x => x.Items)
            .HasForeignKey(x => x.OrderId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<OrderItem>().HasOne(x => x.Product).WithMany(x => x.OrderItems).HasForeignKey(x => x.ProductId);

        b.Entity<Payment>().HasIndex(x => x.ShiftId);
        b.Entity<Payment>().HasIndex(x => x.CreatedAt);
        b.Entity<Payment>()
            .HasOne<Shift>().WithMany(x => x.Payments)
            .HasForeignKey(x => x.ShiftId).OnDelete(DeleteBehavior.SetNull);

        b.Entity<Shift>().HasIndex(x => x.StaffId);
        b.Entity<Shift>().HasOne(x => x.Staff).WithMany().HasForeignKey(x => x.StaffId);

        b.Entity<AuditLog>().HasIndex(x => x.CreatedAt);
        b.Entity<AuditLog>().HasOne(x => x.Staff).WithMany().HasForeignKey(x => x.StaffId).OnDelete(DeleteBehavior.SetNull);
    }
}
