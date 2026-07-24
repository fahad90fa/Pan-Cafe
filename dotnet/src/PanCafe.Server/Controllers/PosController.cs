using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Domain;
using PanCafe.Server.Entities;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Realtime;
using PanCafe.Server.Services;

namespace PanCafe.Server.Controllers;

[ApiController]
[Route("api/products")]
[Authorize]
public class ProductsController(AppDbContext db, RealtimeService rt, AuditService audit) : ControllerBase
{
    public record CreateBody(string? Name, string? Sku, string? Category,
        int? PurchasePrice, int? SalePrice, int? StockQty, int? LowStockThreshold);
    public record UpdateBody(string? Name, string? Sku, string? Category,
        int? PurchasePrice, int? SalePrice, int? LowStockThreshold, bool? Active);
    public record StockBody(string? Type, int Qty, int? UnitCost, string? Note);

    private static ProductDto Dto(Product p) =>
        new(p.Id, p.Name, p.Sku, p.Category, p.PurchasePrice, p.SalePrice, p.StockQty, p.LowStockThreshold, p.Active);

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? includeInactive)
    {
        var q = db.Products.AsQueryable();
        if (includeInactive != "1") q = q.Where(p => p.Active);
        var rows = await q.OrderBy(p => p.Category).ThenBy(p => p.Name).ToListAsync();
        return Ok(rows.Select(Dto));
    }

    [Authorize(Policy = "Admin")]
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateBody body)
    {
        var name = (body.Name ?? "").Trim();
        if (name.Length is 0 or > 80) throw new ApiException(400, "Name is required");
        if (await db.Products.AnyAsync(p => p.Name == name)) throw new ApiException(409, "A product with that name exists");
        if (body.Sku is { Length: > 0 } && await db.Products.AnyAsync(p => p.Sku == body.Sku))
            throw new ApiException(409, "That SKU is taken");
        var p = new Product
        {
            Name = name, Sku = string.IsNullOrWhiteSpace(body.Sku) ? null : body.Sku.Trim(),
            Category = string.IsNullOrWhiteSpace(body.Category) ? "General" : body.Category.Trim(),
            PurchasePrice = Math.Max(0, body.PurchasePrice ?? 0),
            SalePrice = Math.Max(0, body.SalePrice ?? 0),
            StockQty = Math.Max(0, body.StockQty ?? 0),
            LowStockThreshold = Math.Max(0, body.LowStockThreshold ?? 5),
        };
        db.Products.Add(p);
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "product.create", "Product", p.Id, ip: this.ClientIp());
        return Ok(Dto(p));
    }

    [Authorize(Policy = "Admin")]
    [HttpPatch("{id}")]
    public async Task<IActionResult> Update(string id, [FromBody] UpdateBody body)
    {
        var p = await db.Products.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Product not found");
        if (body.Name != null)
        {
            var name = body.Name.Trim();
            if (await db.Products.AnyAsync(x => x.Name == name && x.Id != id)) throw new ApiException(409, "Name taken");
            p.Name = name;
        }
        if (body.Sku != null) p.Sku = string.IsNullOrWhiteSpace(body.Sku) ? null : body.Sku.Trim();
        if (body.Category != null) p.Category = body.Category.Trim();
        if (body.PurchasePrice.HasValue) p.PurchasePrice = Math.Max(0, body.PurchasePrice.Value);
        if (body.SalePrice.HasValue) p.SalePrice = Math.Max(0, body.SalePrice.Value);
        if (body.LowStockThreshold.HasValue) p.LowStockThreshold = Math.Max(0, body.LowStockThreshold.Value);
        if (body.Active.HasValue) p.Active = body.Active.Value;
        p.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "product.update", "Product", id, ip: this.ClientIp());
        return Ok(Dto(p));
    }

    [Authorize(Policy = "Admin")]
    [HttpDelete("{id}")]
    public async Task<IActionResult> Delete(string id)
    {
        var p = await db.Products.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Product not found");
        p.Active = false;
        p.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "product.delete", "Product", id, ip: this.ClientIp());
        return Ok(new { ok = true });
    }

    [Authorize(Policy = "Admin")]
    [HttpPost("{id}/stock")]
    public async Task<IActionResult> Stock(string id, [FromBody] StockBody body)
    {
        var p = await db.Products.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new ApiException(404, "Product not found");
        var type = body.Type;
        if (type is not ("PURCHASE" or "ADJUST" or "WASTE")) throw new ApiException(400, "Invalid movement type");

        int delta;
        switch (type)
        {
            case "PURCHASE":
                if (body.Qty <= 0) throw new ApiException(400, "Quantity must be positive");
                delta = body.Qty; break;
            case "WASTE":
                if (body.Qty <= 0) throw new ApiException(400, "Quantity must be positive");
                if (p.StockQty < body.Qty) throw new ApiException(409, "Not enough stock");
                delta = -body.Qty; break;
            default: // ADJUST
                if (body.Qty == 0) throw new ApiException(400, "Adjustment must be non-zero");
                if (p.StockQty + body.Qty < 0) throw new ApiException(409, "Adjustment would make stock negative");
                delta = body.Qty; break;
        }

        p.StockQty += delta;
        p.UpdatedAt = DateTime.UtcNow;
        db.StockMovements.Add(new StockMovement
        {
            ProductId = id, Type = type, Qty = delta, UnitCost = body.UnitCost, Note = body.Note, StaffId = this.StaffId(),
        });
        await db.SaveChangesAsync();
        if (p.StockQty <= p.LowStockThreshold)
            await rt.EmitDashboard(Events.StockLow, new { productId = p.Id, name = p.Name, stockQty = p.StockQty });
        audit.Log(this.StaffId(), "product.stock", "Product", id, new { type, qty = delta }, this.ClientIp());
        return Ok(Dto(p));
    }
}

[ApiController]
[Route("api/orders")]
[Authorize]
public class OrdersController(AppDbContext db, RealtimeService rt, PaymentService payments, AuditService audit) : ControllerBase
{
    public record ItemBody(string ProductId, int Qty);
    public record CreateBody(List<ItemBody>? Items, string? SessionId, string? MemberId, bool? OnSession, string? Method);

    private static OrderDto Dto(Order o) => new(
        o.Id, o.SessionId, o.MemberId, o.StaffId, o.Status, o.Total, o.CreatedAt.Iso(),
        o.Items.Select(i => new OrderItemDto(i.Id, i.ProductId, i.Product?.Name ?? "", i.Qty, i.UnitPrice, i.Total)).ToList());

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateBody body)
    {
        if (body.Items is null || body.Items.Count is 0 or > 50) throw new ApiException(400, "An order needs 1–50 items");
        // Merge duplicate product lines so the stock check sees combined qty.
        var merged = body.Items
            .GroupBy(i => i.ProductId)
            .Select(g => new { ProductId = g.Key, Qty = g.Sum(x => x.Qty) })
            .ToList();
        if (merged.Any(i => i.Qty is < 1 or > 999)) throw new ApiException(400, "Invalid item quantity");

        var ids = merged.Select(i => i.ProductId).ToList();
        var products = await db.Products.Where(p => ids.Contains(p.Id) && p.Active).ToDictionaryAsync(p => p.Id);
        if (products.Count != merged.Count) throw new ApiException(404, "One or more products not found");
        foreach (var line in merged)
            if (products[line.ProductId].StockQty < line.Qty) throw new ApiException(409, $"Not enough stock for {products[line.ProductId].Name}");

        var total = merged.Sum(l => products[l.ProductId].SalePrice * l.Qty);
        var onSession = body.OnSession == true;
        string status;

        if (onSession)
        {
            if (string.IsNullOrEmpty(body.SessionId)) throw new ApiException(400, "sessionId is required");
            if (!await db.Sessions.AnyAsync(s => s.Id == body.SessionId && s.Status == "ACTIVE"))
                throw new ApiException(409, "Session is not active");
            status = "ON_SESSION";
        }
        else
        {
            status = "PAID";
        }

        var order = new Order
        {
            SessionId = onSession ? body.SessionId : null,
            MemberId = body.MemberId,
            StaffId = this.StaffId(),
            Status = status,
            Total = total,
        };
        foreach (var line in merged)
        {
            var p = products[line.ProductId];
            order.Items.Add(new OrderItem { ProductId = p.Id, Qty = line.Qty, UnitPrice = p.SalePrice, Total = p.SalePrice * line.Qty });
            p.StockQty -= line.Qty;
            db.StockMovements.Add(new StockMovement { ProductId = p.Id, Type = "SALE", Qty = -line.Qty, StaffId = this.StaffId() });
        }
        db.Orders.Add(order);

        if (!onSession)
        {
            var method = body.Method;
            if (method is not ("CASH" or "CARD" or "MEMBER_BALANCE")) throw new ApiException(400, "A payment method is required");
            if (method == "MEMBER_BALANCE")
            {
                if (string.IsNullOrEmpty(body.MemberId)) throw new ApiException(400, "memberId is required");
                var member = await db.Members.FirstOrDefaultAsync(m => m.Id == body.MemberId && m.Active)
                    ?? throw new ApiException(404, "Member not found");
                if (member.Balance < total) throw new ApiException(409, "Member balance is insufficient");
                member.Balance -= total;
                db.MemberTransactions.Add(new MemberTransaction { MemberId = member.Id, Type = "SPEND", Amount = -total, Note = "Shop order", OrderId = order.Id, StaffId = this.StaffId() });
            }
            await payments.RecordAsync(total, method, this.StaffId(), orderId: order.Id, memberId: body.MemberId, note: "Shop order");
        }

        await db.SaveChangesAsync();

        var low = merged.Select(l => products[l.ProductId]).Where(p => p.StockQty <= p.LowStockThreshold).ToList();
        foreach (var p in low)
            await rt.EmitDashboard(Events.StockLow, new { productId = p.Id, name = p.Name, stockQty = p.StockQty });

        audit.Log(this.StaffId(), "order.create", "Order", order.Id, new { total, status }, this.ClientIp());
        var full = await db.Orders.Include(o => o.Items).ThenInclude(i => i.Product).FirstAsync(o => o.Id == order.Id);
        return Ok(Dto(full));
    }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] int take = 15, [FromQuery] int skip = 0, [FromQuery] string? sessionId = null)
    {
        take = Math.Clamp(take, 1, 100);
        var q = db.Orders.Include(o => o.Items).ThenInclude(i => i.Product).AsQueryable();
        if (sessionId != null) q = q.Where(o => o.SessionId == sessionId);
        var total = await q.CountAsync();
        var rows = await q.OrderByDescending(o => o.CreatedAt).Skip(Math.Max(0, skip)).Take(take).ToListAsync();
        return Ok(new { rows = rows.Select(Dto), total });
    }

    [Authorize(Policy = "Admin")]
    [HttpPost("{id}/cancel")]
    public async Task<IActionResult> Cancel(string id)
    {
        var order = await db.Orders.Include(o => o.Items).FirstOrDefaultAsync(o => o.Id == id)
            ?? throw new ApiException(404, "Order not found");
        if (order.Status is not ("PAID" or "ON_SESSION")) throw new ApiException(409, "Order cannot be cancelled");
        order.Status = "CANCELLED";
        foreach (var item in order.Items)
        {
            var p = await db.Products.FirstOrDefaultAsync(x => x.Id == item.ProductId);
            if (p != null)
            {
                p.StockQty += item.Qty;
                db.StockMovements.Add(new StockMovement { ProductId = p.Id, Type = "ADJUST", Qty = item.Qty, Note = "order cancelled", StaffId = this.StaffId() });
            }
        }
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "order.cancel", "Order", id, ip: this.ClientIp());
        return Ok(new { ok = true });
    }
}

[ApiController]
[Route("api/print-jobs")]
[Authorize]
public class PrintJobsController(AppDbContext db, PaymentService payments, AuditService audit) : ControllerBase
{
    public record CreateBody(string? ComputerId, string? MemberId, int Pages, int Amount, string? Method, string? Note);

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateBody body)
    {
        if (body.Pages is < 1 or > 10000) throw new ApiException(400, "Invalid page count");
        if (body.Amount < 0) throw new ApiException(400, "Invalid amount");
        var method = body.Method is "CARD" ? "CARD" : "CASH";
        var job = new PrintJob
        {
            ComputerId = body.ComputerId, MemberId = body.MemberId,
            Pages = body.Pages, Amount = body.Amount, Note = body.Note,
        };
        db.PrintJobs.Add(job);
        if (body.Amount > 0)
            await payments.RecordAsync(body.Amount, method, this.StaffId(), memberId: body.MemberId, note: $"Printing {body.Pages} pages");
        await db.SaveChangesAsync();
        audit.Log(this.StaffId(), "print.create", "PrintJob", job.Id, ip: this.ClientIp());
        return Ok(new { ok = true, id = job.Id });
    }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] int take = 25)
    {
        take = Math.Clamp(take, 1, 100);
        var rows = await db.PrintJobs.OrderByDescending(j => j.CreatedAt).Take(take).ToListAsync();
        var compIds = rows.Where(r => r.ComputerId != null).Select(r => r.ComputerId!).Distinct().ToList();
        var memIds = rows.Where(r => r.MemberId != null).Select(r => r.MemberId!).Distinct().ToList();
        var comps = await db.Computers.Where(c => compIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => c.Name);
        var mems = await db.Members.Where(m => memIds.Contains(m.Id)).ToDictionaryAsync(m => m.Id, m => m.FullName);
        return Ok(rows.Select(j => new
        {
            id = j.Id,
            computerName = j.ComputerId != null ? comps.GetValueOrDefault(j.ComputerId) : null,
            memberName = j.MemberId != null ? mems.GetValueOrDefault(j.MemberId) : null,
            pages = j.Pages, amount = j.Amount, note = j.Note, createdAt = j.CreatedAt.Iso(),
        }));
    }
}
