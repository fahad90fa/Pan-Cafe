namespace PanCafe.Server.Infrastructure;

/// <summary>Throw anywhere; the exception middleware turns it into a JSON error.</summary>
public class ApiException(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}
