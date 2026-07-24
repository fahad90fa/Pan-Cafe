namespace PanCafe.Server.Security;

/// <summary>Strongly-typed settings bound from configuration / environment.</summary>
public class AppConfig
{
    public string JwtAccessSecret { get; set; } = "";
    public string JwtRefreshSecret { get; set; } = "";
    public int AccessTokenTtlSeconds { get; set; } = 15 * 60;
    public int RefreshTokenTtlSeconds { get; set; } = 7 * 24 * 3600;
    public string CorsOrigin { get; set; } = "http://localhost:5173";
    public int EngineTickMs { get; set; } = 5000;

    public const string Issuer = "pancafe-server";
    public const string Audience = "pancafe-dashboard";

    /// <summary>Fail fast in production if signing secrets are weak/missing.</summary>
    public void Validate(bool isProduction)
    {
        static bool Weak(string s) => string.IsNullOrEmpty(s) || s.Length < 32;
        if (isProduction && (Weak(JwtAccessSecret) || Weak(JwtRefreshSecret)))
        {
            throw new InvalidOperationException(
                "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must each be at least 32 characters in production.");
        }
        if (Weak(JwtAccessSecret)) JwtAccessSecret = Guid.NewGuid().ToString("n") + Guid.NewGuid().ToString("n");
        if (Weak(JwtRefreshSecret)) JwtRefreshSecret = Guid.NewGuid().ToString("n") + Guid.NewGuid().ToString("n");
    }
}
