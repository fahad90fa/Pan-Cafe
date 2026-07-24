namespace PanCafe.Server.Domain;

/// <summary>Money is integer minor units. Time cost is billed by the minute.</summary>
public static class Money
{
    /// <summary>Cost of <paramref name="seconds"/> at an hourly rate, rounded up to the minute.</summary>
    public static int CostForSeconds(int seconds, int pricePerHour)
    {
        var minutes = (int)Math.Ceiling(seconds / 60.0);
        return (int)Math.Round((double)minutes * pricePerHour / 60.0);
    }

    /// <summary>Whole seconds a balance buys at an hourly rate.</summary>
    public static int SecondsAffordable(int balance, int pricePerHour)
    {
        if (pricePerHour <= 0) return 0;
        return (int)((long)balance * 3600 / pricePerHour);
    }
}
