using Microsoft.EntityFrameworkCore;
using PanCafe.Server.Data;
using PanCafe.Server.Entities;

namespace PanCafe.Server.Services;

public class PaymentService(AppDbContext db)
{
    /// <summary>
    /// Records a payment and attaches it to the staff member's currently-open
    /// shift (if any) so shift Z-reports reconcile. Does not call SaveChanges —
    /// the caller commits (often inside a transaction).
    /// </summary>
    public async Task<Payment> RecordAsync(int amount, string method, string staffId,
        string? sessionId = null, string? orderId = null, string? memberId = null, string? note = null)
    {
        var openShift = await db.Shifts
            .Where(s => s.StaffId == staffId && s.ClosedAt == null)
            .OrderByDescending(s => s.OpenedAt)
            .FirstOrDefaultAsync();

        var payment = new Payment
        {
            Amount = amount,
            Method = method,
            StaffId = staffId,
            SessionId = sessionId,
            OrderId = orderId,
            MemberId = memberId,
            ShiftId = openShift?.Id,
            Note = note,
        };
        db.Payments.Add(payment);
        return payment;
    }
}
