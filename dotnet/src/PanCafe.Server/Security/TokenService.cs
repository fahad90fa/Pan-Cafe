using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.IdentityModel.Tokens;

namespace PanCafe.Server.Security;

public class TokenService(AppConfig config)
{
    public string SignAccessToken(string staffId, string username, string role)
    {
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(config.JwtAccessSecret));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub, staffId),
            new Claim("username", username),
            new Claim(ClaimTypes.Role, role),
            new Claim("role", role),
        };
        var token = new JwtSecurityToken(
            issuer: AppConfig.Issuer,
            audience: AppConfig.Audience,
            claims: claims,
            expires: DateTime.UtcNow.AddSeconds(config.AccessTokenTtlSeconds),
            signingCredentials: creds);
        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    /// <summary>Validate a raw token (used by the SignalR dashboard hub handshake).</summary>
    public ClaimsPrincipal? ValidateAccessToken(string token)
    {
        try
        {
            var handler = new JwtSecurityTokenHandler();
            var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(config.JwtAccessSecret));
            return handler.ValidateToken(token, new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidIssuer = AppConfig.Issuer,
                ValidateAudience = true,
                ValidAudience = AppConfig.Audience,
                ValidateIssuerSigningKey = true,
                IssuerSigningKey = key,
                ValidateLifetime = true,
                ClockSkew = TimeSpan.FromSeconds(10),
            }, out _);
        }
        catch
        {
            return null;
        }
    }
}
