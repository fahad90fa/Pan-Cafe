using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Infrastructure;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/reports")]
[Authorize]
public class ReportsController(AppDbContext db) : ControllerBase
{
    private static object RevenueBuckets(IEnumerable<Entities.Payment> pays)
    {
        var cash = pays.Where(p => p.Method == "CASH").Sum(p => p.Amount);
        var card = pays.Where(p => p.Method == "CARD").Sum(p => p.Amount);
        var member = pays.Where(p => p.Method == "MEMBER_BALANCE").Sum(p => p.Amount);
        return new { CASH = cash, CARD = card, MEMBER_BALANCE = member, total = cash + card + member };
    }

    [HttpGet("today")]
    public async Task<IActionResult> Today()
    {
        var start = DateTime.UtcNow.Date;
        var pays = await db.Payments.Where(p => p.CreatedAt >= start).ToListAsync();
        var lowStock = await db.Products
            .Where(p => p.Active && p.StockQty <= p.LowStockThreshold)
            .Select(p => new { id = p.Id, name = p.Name, stockQty = p.StockQty, lowStockThreshold = p.LowStockThreshold })
            .ToListAsync();
        return Ok(new
        {
            revenue = RevenueBuckets(pays),
            sessionsStarted = await db.Sessions.CountAsync(s => s.StartedAt >= start),
            activeSessions = await db.Sessions.CountAsync(s => s.Status == "ACTIVE"),
            ordersCount = await db.Orders.CountAsync(o => o.CreatedAt >= start && o.Status != "CANCELLED"),
            printJobs = await db.PrintJobs.CountAsync(p => p.CreatedAt >= start),
            newMembers = await db.Members.CountAsync(m => m.CreatedAt >= start),
            lowStockProducts = lowStock,
        });
    }

    [Authorize(Policy = "Admin")]
    [HttpGet("summary")]
    public async Task<IActionResult> Summary([FromQuery] string? from, [FromQuery] string? to)
    {
        var toDate = DateTime.TryParse(to, out var t) ? t.ToUniversalTime() : DateTime.UtcNow;
        var fromDate = DateTime.TryParse(from, out var f) ? f.ToUniversalTime() : toDate.AddDays(-7);
        if ((toDate - fromDate).TotalDays > 366) throw new ApiException(400, "Range too large");

        var pays = await db.Payments.Where(p => p.CreatedAt >= fromDate && p.CreatedAt <= toDate).ToListAsync();
        var endedSessions = await db.Sessions
            .Where(s => s.EndedAt != null && s.EndedAt >= fromDate && s.EndedAt <= toDate).ToListAsync();
        var minutes = endedSessions.Sum(s =>
            (int)Math.Max(0, ((s.EndedAt!.Value - s.StartedAt).TotalMilliseconds - s.PausedMsTotal) / 60000));
        var orders = await db.Orders.Where(o => o.CreatedAt >= fromDate && o.CreatedAt <= toDate && o.Status != "CANCELLED").ToListAsync();
        var topups = await db.MemberTransactions.Where(x => x.Type == "TOPUP" && x.CreatedAt >= fromDate && x.CreatedAt <= toDate).SumAsync(x => (int?)x.Amount) ?? 0;
        var prints = await db.PrintJobs.Where(p => p.CreatedAt >= fromDate && p.CreatedAt <= toDate).ToListAsync();

        return Ok(new
        {
            revenue = RevenueBuckets(pays),
            paymentsCount = pays.Count,
            sessions = new { count = endedSessions.Count, minutes, revenue = endedSessions.Sum(s => s.AmountPaid) },
            orders = new { count = orders.Count, total = orders.Sum(o => o.Total) },
            topups,
            printing = new { jobs = prints.Count, pages = prints.Sum(p => p.Pages), amount = prints.Sum(p => p.Amount) },
        });
    }

    [Authorize(Policy = "Admin")]
    [HttpGet("daily")]
    public async Task<IActionResult> Daily([FromQuery] int days = 14)
    {
        days = Math.Clamp(days, 7, 90);
        var start = DateTime.UtcNow.Date.AddDays(-(days - 1));
        var pays = await db.Payments.Where(p => p.CreatedAt >= start).ToListAsync();
        var sessions = await db.Sessions.Where(s => s.StartedAt >= start).Select(s => s.StartedAt).ToListAsync();

        var result = new List<object>();
        for (var i = 0; i < days; i++)
        {
            var day = start.AddDays(i);
            var next = day.AddDays(1);
            var dayPays = pays.Where(p => p.CreatedAt >= day && p.CreatedAt < next).ToList();
            var cash = dayPays.Where(p => p.Method == "CASH").Sum(p => p.Amount);
            var card = dayPays.Where(p => p.Method == "CARD").Sum(p => p.Amount);
            var member = dayPays.Where(p => p.Method == "MEMBER_BALANCE").Sum(p => p.Amount);
            result.Add(new
            {
                date = day.ToString("yyyy-MM-dd"),
                cash, card, memberBalance = member, total = cash + card + member,
                sessionsStarted = sessions.Count(d => d >= day && d < next),
            });
        }
        return Ok(result);
    }

    [Authorize(Policy = "Admin")]
    [HttpGet("top-products")]
    public async Task<IActionResult> TopProducts([FromQuery] int days = 30)
    {
        days = Math.Clamp(days, 1, 365);
        var start = DateTime.UtcNow.Date.AddDays(-(days - 1));
        var items = await db.OrderItems
            .Include(i => i.Order).Include(i => i.Product)
            .Where(i => i.Order!.CreatedAt >= start && i.Order.Status != "CANCELLED")
            .ToListAsync();
        var top = items
            .GroupBy(i => new { i.ProductId, Name = i.Product?.Name ?? "" })
            .Select(g => new { productId = g.Key.ProductId, name = g.Key.Name, qtySold = g.Sum(x => x.Qty), revenue = g.Sum(x => x.Total) })
            .OrderByDescending(x => x.revenue).Take(10).ToList();
        return Ok(top);
    }

    [Authorize(Policy = "Admin")]
    [HttpGet("usage")]
    public async Task<IActionResult> Usage([FromQuery] int days = 14)
    {
        days = Math.Clamp(days, 1, 90);
        var start = DateTime.UtcNow.Date.AddDays(-(days - 1));
        var sessions = await db.Sessions.Include(s => s.Computer).Where(s => s.StartedAt >= start).ToListAsync();
        var usage = sessions
            .GroupBy(s => new { s.ComputerId, Name = s.Computer?.Name ?? "" })
            .Select(g => new
            {
                computerId = g.Key.ComputerId,
                name = g.Key.Name,
                sessions = g.Count(),
                minutes = g.Sum(s => s.EndedAt != null
                    ? (int)Math.Max(0, ((s.EndedAt.Value - s.StartedAt).TotalMilliseconds - s.PausedMsTotal) / 60000)
                    : 0),
                revenue = g.Sum(s => s.AmountPaid),
            })
            .OrderByDescending(x => x.revenue).ToList();
        return Ok(usage);
    }
}
