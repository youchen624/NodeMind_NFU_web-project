using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NodeMind.Data;
using NodeMind.Options;

namespace NodeMind.Security;

public class SessionAuthenticationHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    public const string SchemeName = "NodeMindSession";
    public const string AuthFailureCodeItemKey = "NodeMind.AuthFailureCode";
    public const string CodeSessionReplaced = "SESSION_REPLACED";
    public const string CodeSessionExpired = "SESSION_EXPIRED";
    public const string CodeSessionInvalid = "SESSION_INVALID";

    private readonly NodeMindDbContext _db;
    private readonly SessionTokenService _tokenService;
    private readonly SecurityOptions _securityOptions;

    public SessionAuthenticationHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        NodeMindDbContext db,
        SessionTokenService tokenService,
        IOptions<SecurityOptions> securityOptions)
        : base(options, logger, encoder)
    {
        _db = db;
        _tokenService = tokenService;
        _securityOptions = securityOptions.Value;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Cookies.TryGetValue(SessionTokenService.SessionCookieName, out string? cookieValue))
        {
            return AuthenticateResult.NoResult();
        }

        if (!_tokenService.TryParseSignedCookieValue(cookieValue, out Guid userId, out string rawToken))
        {
            _tokenService.DeleteSessionCookie(Context);
            Context.Items[AuthFailureCodeItemKey] = CodeSessionInvalid;
            return AuthenticateResult.Fail("Invalid session signature.");
        }

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null || string.IsNullOrEmpty(user.ActiveSessionTokenHash) || !user.SessionLastSeenAt.HasValue)
        {
            _tokenService.DeleteSessionCookie(Context);
            Context.Items[AuthFailureCodeItemKey] = CodeSessionInvalid;
            return AuthenticateResult.Fail("Session is not active.");
        }

        // Check token replacement BEFORE idle timeout so kicked-out devices always receive SESSION_REPLACED
        string presentedHash = _tokenService.ComputeSha256Hex(rawToken);
        if (!_tokenService.FixedTimeEqualsString(presentedHash, user.ActiveSessionTokenHash))
        {
            _tokenService.DeleteSessionCookie(Context);
            Context.Items[AuthFailureCodeItemKey] = CodeSessionReplaced;
            return AuthenticateResult.Fail("Session was replaced by a newer login on another device.");
        }

        DateTime lastSeenUtc = SessionTokenService.EnsureUtc(user.SessionLastSeenAt.Value);
        var timeout = TimeSpan.FromMinutes(Math.Max(1, _securityOptions.SessionIdleTimeoutMinutes));
        if (DateTime.UtcNow - lastSeenUtc >= timeout)
        {
            _tokenService.DeleteSessionCookie(Context);
            Context.Items[AuthFailureCodeItemKey] = CodeSessionExpired;
            return AuthenticateResult.Fail("Session has expired due to inactivity.");
        }

        var claims = new[]
        {
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new Claim(ClaimTypes.Name, user.Username),
            new Claim(ClaimTypes.Email, user.Email)
        };

        var identity = new ClaimsIdentity(claims, SchemeName);
        var principal = new ClaimsPrincipal(identity);
        var ticket = new AuthenticationTicket(principal, SchemeName);
        return AuthenticateResult.Success(ticket);
    }

    protected override async Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        string failureCode = Context.Items.TryGetValue(AuthFailureCodeItemKey, out object? rawCode) && rawCode is string codeStr
            ? codeStr
            : CodeSessionInvalid;

        if (Request.Path.StartsWithSegments("/api"))
        {
            Response.StatusCode = StatusCodes.Status401Unauthorized;
            Response.ContentType = "application/json; charset=utf-8";
            await Response.WriteAsJsonAsync(new
            {
                code = failureCode,
                errorCode = failureCode
            });
            return;
        }

        string returnUrl = Uri.EscapeDataString(Request.Path + Request.QueryString);
        if (string.Equals(failureCode, CodeSessionReplaced, StringComparison.Ordinal))
        {
            Response.Redirect($"/login?reason=replaced&returnUrl={returnUrl}");
            return;
        }

        Response.Redirect($"/login?returnUrl={returnUrl}");
    }
}
