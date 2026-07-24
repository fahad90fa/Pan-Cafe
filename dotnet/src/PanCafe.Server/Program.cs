using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using PanCafe.Server.Data;
using PanCafe.Server.Infrastructure;
using PanCafe.Server.Realtime;
using PanCafe.Server.Security;
using PanCafe.Server.Services;

var builder = WebApplication.CreateBuilder(args);

// ---- configuration ----
var config = new AppConfig
{
    JwtAccessSecret = builder.Configuration["JWT_ACCESS_SECRET"] ?? "",
    JwtRefreshSecret = builder.Configuration["JWT_REFRESH_SECRET"] ?? "",
    CorsOrigin = builder.Configuration["CORS_ORIGIN"] ?? "http://localhost:5173",
};
config.Validate(builder.Environment.IsProduction());
builder.Services.AddSingleton(config);

var dbPath = builder.Configuration["DATABASE_PATH"] ?? "pancafe.db";
builder.Services.AddDbContext<AppDbContext>(o => o.UseSqlite($"Data Source={dbPath}"));

// ---- auth ----
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = AppConfig.Issuer,
            ValidateAudience = true,
            ValidAudience = AppConfig.Audience,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(config.JwtAccessSecret)),
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(10),
        };
    });
builder.Services.AddAuthorization(o =>
    o.AddPolicy("Admin", p => p.RequireRole("ADMIN")));

// ---- services ----
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<AgentRegistry>();
builder.Services.AddSingleton<RealtimeService>();
builder.Services.AddScoped<AuditService>();
builder.Services.AddScoped<SettingsService>();
builder.Services.AddScoped<PaymentService>();
builder.Services.AddScoped<SessionService>();
builder.Services.AddHostedService<SessionEngine>();

builder.Services.AddControllers().AddJsonOptions(o =>
{
    o.JsonSerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
    o.JsonSerializerOptions.DictionaryKeyPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
});
builder.Services.AddSignalR(o => o.MaximumReceiveMessageSize = 2_000_000);

builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
    p.WithOrigins(config.CorsOrigin).AllowAnyHeader().AllowAnyMethod().AllowCredentials()));

// Strict limiter for credential + enrollment endpoints.
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddFixedWindowLimiter("strict", opt =>
    {
        opt.Window = TimeSpan.FromMinutes(15);
        opt.PermitLimit = 30;
        opt.QueueLimit = 0;
    });
});

var app = builder.Build();

// ---- create/seed database on startup ----
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    db.Database.EnsureCreated();
    DbSeeder.Seed(db);
}

app.UseMiddleware<ExceptionMiddleware>();
app.UseCors();
app.UseRateLimiter();

// Serve the built React dashboard (copied to wwwroot) with SPA fallback.
app.UseDefaultFiles();
app.UseStaticFiles();

app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/api/health", () => Results.Json(new { ok = true, name = "pancafe-server" }));
app.MapControllers();
app.MapHub<DashboardHub>("/hubs/dashboard");
app.MapHub<AgentHub>("/hubs/agent");

// SPA fallback: any non-API, non-hub path returns index.html.
app.MapFallbackToFile("index.html");

app.Run();
