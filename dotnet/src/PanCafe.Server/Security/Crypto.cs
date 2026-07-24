using System.Security.Cryptography;
using System.Text;

namespace PanCafe.Server.Security;

/// <summary>Password hashing + opaque token helpers.</summary>
public static class Crypto
{
    public static string HashPassword(string plain) => BCrypt.Net.BCrypt.HashPassword(plain, workFactor: 12);

    public static bool VerifyPassword(string plain, string hash)
    {
        try { return BCrypt.Net.BCrypt.Verify(plain, hash); }
        catch { return false; }
    }

    /// <summary>Basic strength gate used wherever a password is set. Null = ok.</summary>
    public static string? PasswordProblems(string plain)
    {
        if (plain.Length < 8) return "Password must be at least 8 characters.";
        var hasLetter = plain.Any(char.IsLetter);
        var hasDigit = plain.Any(char.IsDigit);
        if (!hasLetter || !hasDigit) return "Password must contain letters and numbers.";
        return null;
    }

    /// <summary>Opaque random token; only its SHA-256 hash is ever stored.</summary>
    public static string NewOpaqueToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(48);
        return Convert.ToBase64String(bytes).Replace("+", "-").Replace("/", "_").TrimEnd('=');
    }

    public static string Sha256(string value)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(value));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    public static bool SafeEquals(string a, string b)
    {
        var ab = Encoding.UTF8.GetBytes(a);
        var bb = Encoding.UTF8.GetBytes(b);
        return CryptographicOperations.FixedTimeEquals(ab, bb);
    }
}
