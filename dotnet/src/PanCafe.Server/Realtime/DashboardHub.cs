using Microsoft.AspNetCore.SignalR;
using PanCafe.Server.Security;

namespace PanCafe.Server.Realtime;

/// <summary>
/// Dashboard clients connect here. Auth: an access token passed as the
/// `access_token` query string (SignalR's standard bearer mechanism) or in the
/// connection's Authorization header. Server pushes computers:changed,
/// session:tick, etc. The hub exposes no callable server methods.
/// </summary>
public class DashboardHub(TokenService tokens) : Hub
{
    public override async Task OnConnectedAsync()
    {
        var http = Context.GetHttpContext();
        var token = http?.Request.Query["access_token"].ToString();
        if (string.IsNullOrEmpty(token))
        {
            var auth = http?.Request.Headers.Authorization.ToString() ?? "";
            if (auth.StartsWith("Bearer ")) token = auth["Bearer ".Length..];
        }
        if (string.IsNullOrEmpty(token) || tokens.ValidateAccessToken(token) is null)
        {
            Context.Abort();
            return;
        }
        await base.OnConnectedAsync();
    }
}
