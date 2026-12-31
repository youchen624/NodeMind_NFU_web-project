using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NodeMind.Data;
using NodeMind.Models.Dtos;
using NodeMind.Models.Entities;
using NodeMind.Options;
using NodeMind.Security;

namespace NodeMind.Controllers;

[ApiController]
[Route("api/auth")]
public class AuthController : ControllerBase
{
    private static readonly Regex UsernameRegex = new(@"^[a-zA-Z0-9_.\-\u4e00-\u9fff]{3,50}$", RegexOptions.Compiled);
    private static readonly Regex SlugRegex = new(@"^[a-zA-Z0-9_-]{3,32}$", RegexOptions.Compiled);
    private static readonly HashSet<string> ReservedSlugs = new(StringComparer.OrdinalIgnoreCase)
    {
        "admin", "administrator", "api", "auth", "login", "logout", "register", "signin", "signup",
        "explore", "gallery", "diagrams", "editor", "profile", "share", "terms", "privacy",
        "healthz", "home", "u", "user", "users", "public", "static", "assets", "js", "css",
        "images", "avatar", "avatars", "system", "support", "help", "about", "nodemind",
        "root", "me", "settings", "account", "accounts", "security", "oauth", "google"
    };
    private const string SlugAlphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    private const string ExternalGoogleCookieScheme = "NodeMindGoogleExternal";

    private readonly NodeMindDbContext _db;
    private readonly PasswordHasherService _passwordHasher;
    private readonly SessionTokenService _tokenService;
    private readonly ImageValidationService _imageService;
    private readonly SecurityOptions _securityOptions;
    private readonly GoogleAuthOptions _googleOptions;
    private readonly IAntiforgery _antiforgery;

    public AuthController(
        NodeMindDbContext db,
        PasswordHasherService passwordHasher,
        SessionTokenService tokenService,
        ImageValidationService imageService,
        IOptions<SecurityOptions> securityOptions,
        IOptions<GoogleAuthOptions> googleOptions,
        IAntiforgery antiforgery)
    {
        _db = db;
        _passwordHasher = passwordHasher;
        _tokenService = tokenService;
        _imageService = imageService;
        _securityOptions = securityOptions.Value;
        _googleOptions = googleOptions.Value;
        _antiforgery = antiforgery;
    }

    [HttpGet("config")]
    [AllowAnonymous]
    public IActionResult GetAuthConfig()
    {
        return Ok(new
        {
            googleConfigured = _googleOptions.IsConfigured,
            allowLegacyPasswordLogin = _googleOptions.AllowLegacyPasswordLogin
        });
    }

    [HttpGet("google/login")]
    [AllowAnonymous]
    [EnableRateLimiting("auth")]
    public IActionResult GoogleLogin([FromQuery] string? returnUrl = null)
    {
        if (!_googleOptions.IsConfigured)
        {
            return Redirect("/login?error=google_not_configured");
        }

        string safeReturnUrl = SanitizeLocalReturnUrl(returnUrl, "/diagrams");
        var props = new AuthenticationProperties
        {
            RedirectUri = $"/api/auth/google/callback?returnUrl={Uri.EscapeDataString(safeReturnUrl)}"
        };
        return Challenge(props, "Google");
    }

    [HttpGet("google/callback")]
    [AllowAnonymous]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> GoogleCallback([FromQuery] string? returnUrl = null)
    {
        var extResult = await HttpContext.AuthenticateAsync(ExternalGoogleCookieScheme);
        await HttpContext.SignOutAsync(ExternalGoogleCookieScheme);

        if (!extResult.Succeeded || extResult.Principal is null)
        {
            return Redirect("/login?error=google_auth_failed");
        }

        string? googleSub = extResult.Principal.FindFirstValue(ClaimTypes.NameIdentifier)?.Trim();
        string? googleEmail = extResult.Principal.FindFirstValue(ClaimTypes.Email)?.Trim().ToLowerInvariant();
        string? googleName = extResult.Principal.FindFirstValue(ClaimTypes.Name)?.Trim();
        string? googlePic = SanitizeHttpUrl(extResult.Principal.FindFirstValue("urn:google:picture"));
        string? emailVerified = extResult.Principal.FindFirstValue("email_verified")?.Trim();

        if (string.IsNullOrWhiteSpace(googleSub) ||
            string.IsNullOrWhiteSpace(googleEmail) ||
            (!string.IsNullOrEmpty(emailVerified) && !string.Equals(emailVerified, "true", StringComparison.OrdinalIgnoreCase)))
        {
            return Redirect("/login?error=google_auth_failed");
        }

        var now = DateTime.UtcNow;
        string rawSessionToken = _tokenService.GenerateRandomToken(32);
        string newSessionHash = _tokenService.ComputeSha256Hex(rawSessionToken);

        User? signedInUser = null;
        string? conflictRedirectUrl = null;

        var strategy = _db.Database.CreateExecutionStrategy();
        await strategy.ExecuteAsync(async () =>
        {
            _db.ChangeTracker.Clear();
            signedInUser = null;
            conflictRedirectUrl = null;

            await using var tx = await _db.Database.BeginTransactionAsync();

            var user = await _db.Users
                .FromSqlInterpolated($"SELECT * FROM [Users] WITH (UPDLOCK, HOLDLOCK) WHERE [GoogleSubjectId] = {googleSub}")
                .FirstOrDefaultAsync();

            if (user is null)
            {
                // Refuse silent takeover if an existing unbound account owns the same Email
                bool emailExists = await _db.Users.AnyAsync(u => u.Email == googleEmail);
                if (emailExists)
                {
                    string legacyFlag = _googleOptions.AllowLegacyPasswordLogin ? "1" : "0";
                    conflictRedirectUrl = $"/login?error=google_email_conflict&legacy={legacyFlag}";
                    await tx.RollbackAsync();
                    return;
                }

                string generatedUsername = await GenerateUniqueUsernameAsync(googleEmail, googleName);
                string generatedSlug = await GenerateUniquePublicProfileSlugAsync();
                string? displayName = string.IsNullOrWhiteSpace(googleName)
                    ? generatedUsername
                    : (googleName.Length > 60 ? googleName[..60] : googleName);

                user = new User
                {
                    Id = Guid.NewGuid(),
                    Username = generatedUsername,
                    Email = googleEmail,
                    DisplayName = displayName,
                    PublicProfileSlug = generatedSlug,
                    GoogleSubjectId = googleSub,
                    GoogleEmail = googleEmail,
                    GooglePictureUrl = googlePic,
                    PasswordHash = null,
                    PasswordSalt = null,
                    PreferredTheme = "dark",
                    PreferredLanguage = "zh-TW",
                    CreatedAt = now
                };
                _db.Users.Add(user);
            }
            else
            {
                // Last-Login-Wins: atomically revoke any older device session by replacing ActiveSessionTokenHash
                user.GoogleEmail = googleEmail;
                if (!string.IsNullOrWhiteSpace(googlePic))
                {
                    user.GooglePictureUrl = googlePic;
                }
            }

            // Release any previous different account's session held by this browser cookie
            await ClearExistingCookieSessionOwnerAsync(excludeUserId: user.Id);

            user.ActiveSessionTokenHash = newSessionHash;
            user.SessionLastSeenAt = now;
            await _db.SaveChangesAsync();
            await tx.CommitAsync();

            signedInUser = user;
        });

        if (conflictRedirectUrl is not null)
        {
            return Redirect(conflictRedirectUrl);
        }

        if (signedInUser is null)
        {
            return Redirect("/login?error=google_auth_failed");
        }

        string signedSession = _tokenService.CreateSignedCookieValue(signedInUser.Id, rawSessionToken);
        Response.Cookies.Append(
            SessionTokenService.SessionCookieName,
            signedSession,
            _tokenService.BuildSessionCookieOptions(HttpContext));

        string targetUrl = SanitizeLocalReturnUrl(returnUrl, "/diagrams");
        return Redirect(targetUrl);
    }

    [HttpGet("google/link")]
    [Authorize]
    public IActionResult GoogleLink()
    {
        if (!_googleOptions.IsConfigured)
        {
            return Redirect("/profile?error=google_not_configured");
        }

        var props = new AuthenticationProperties
        {
            RedirectUri = "/api/auth/google/link-callback"
        };
        return Challenge(props, "Google");
    }

    [HttpGet("google/link-callback")]
    [Authorize]
    public async Task<IActionResult> GoogleLinkCallback()
    {
        var extResult = await HttpContext.AuthenticateAsync(ExternalGoogleCookieScheme);
        await HttpContext.SignOutAsync(ExternalGoogleCookieScheme);

        if (!TryGetUserId(out Guid userId) || !extResult.Succeeded || extResult.Principal is null)
        {
            return Redirect("/profile?error=google_auth_failed");
        }

        string? googleSub = extResult.Principal.FindFirstValue(ClaimTypes.NameIdentifier)?.Trim();
        string? googleEmail = extResult.Principal.FindFirstValue(ClaimTypes.Email)?.Trim().ToLowerInvariant();
        string? googlePic = SanitizeHttpUrl(extResult.Principal.FindFirstValue("urn:google:picture"));
        string? emailVerified = extResult.Principal.FindFirstValue("email_verified")?.Trim();

        if (string.IsNullOrWhiteSpace(googleSub) ||
            string.IsNullOrWhiteSpace(googleEmail) ||
            (!string.IsNullOrEmpty(emailVerified) && !string.Equals(emailVerified, "true", StringComparison.OrdinalIgnoreCase)))
        {
            return Redirect("/profile?error=google_auth_failed");
        }

        if (await _db.Users.AnyAsync(u => u.GoogleSubjectId == googleSub && u.Id != userId))
        {
            return Redirect("/profile?error=google_already_bound");
        }

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null)
        {
            return Redirect("/login");
        }

        user.GoogleSubjectId = googleSub;
        user.GoogleEmail = googleEmail;
        if (!string.IsNullOrWhiteSpace(googlePic))
        {
            user.GooglePictureUrl = googlePic;
        }
        await _db.SaveChangesAsync();

        return Redirect("/profile?linked=1");
    }

    [HttpGet("csrf")]
    [AllowAnonymous]
    public IActionResult GetCsrfToken()
    {
        var tokens = _antiforgery.GetAndStoreTokens(HttpContext);
        return Ok(new { token = tokens.RequestToken });
    }

    [HttpPost("register")]
    [AllowAnonymous]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Register([FromBody] RegisterRequest request)
    {
        if (!_googleOptions.AllowLegacyPasswordLogin)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { errorCode = "AUTH_LEGACY_DISABLED" });
        }

        if (!ModelState.IsValid)
        {
            return BadRequest(new { errorCode = "VALIDATION_FAILED" });
        }

        string username = request.Username.Trim();
        string email = request.Email.Trim().ToLowerInvariant();

        if (!UsernameRegex.IsMatch(username))
        {
            return BadRequest(new { errorCode = "AUTH_USERNAME_INVALID" });
        }

        if (await _db.Users.AnyAsync(u => u.Username == username))
        {
            return Conflict(new { errorCode = "AUTH_USERNAME_TAKEN" });
        }

        if (await _db.Users.AnyAsync(u => u.Email == email))
        {
            return Conflict(new { errorCode = "AUTH_EMAIL_TAKEN" });
        }

        Request.Cookies.TryGetValue(SessionTokenService.DeviceCookieName, out string? existingDeviceCookie);
        string? cookieTokenHash = !string.IsNullOrWhiteSpace(existingDeviceCookie)
            ? _tokenService.ComputeKeyedSha256Hex(existingDeviceCookie.Trim())
            : null;

        string? clientTokenHash = !string.IsNullOrWhiteSpace(request.DeviceToken)
            ? _tokenService.ComputeKeyedSha256Hex(request.DeviceToken.Trim())
            : null;

        string userAgent = Request.Headers.UserAgent.ToString();
        string fingerprintInput = $"{request.DeviceFingerprint?.Trim() ?? string.Empty}|{userAgent}";
        string? fingerprintHash = !string.IsNullOrWhiteSpace(request.DeviceFingerprint)
            ? _tokenService.ComputeKeyedSha256Hex(fingerprintInput)
            : null;

        if (_securityOptions.StrictDeviceRegister)
        {
            if (cookieTokenHash is not null &&
                await _db.Users.AnyAsync(u => u.RegisterDeviceTokenHash == cookieTokenHash))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { errorCode = "AUTH_DEVICE_ALREADY_REGISTERED" });
            }

            if (clientTokenHash is not null &&
                await _db.Users.AnyAsync(u => u.RegisterDeviceTokenHash == clientTokenHash))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { errorCode = "AUTH_DEVICE_ALREADY_REGISTERED" });
            }

            if (_securityOptions.StrictDeviceFingerprintCheck &&
                fingerprintHash is not null &&
                await _db.Users.AnyAsync(u => u.RegisterDeviceHash == fingerprintHash))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { errorCode = "AUTH_DEVICE_ALREADY_REGISTERED" });
            }
        }

        string effectiveDeviceToken = !string.IsNullOrWhiteSpace(request.DeviceToken)
            ? request.DeviceToken.Trim()
            : _tokenService.GenerateRandomToken(24);
        string effectiveDeviceTokenHash = _tokenService.ComputeKeyedSha256Hex(effectiveDeviceToken);

        var (passwordHash, passwordSalt) = _passwordHasher.HashPassword(request.Password);

        string rawSessionToken = _tokenService.GenerateRandomToken(32);
        string sessionTokenHash = _tokenService.ComputeSha256Hex(rawSessionToken);
        var now = DateTime.UtcNow;

        // If browser currently holds another account's active session cookie, release that old account cleanly
        await ClearExistingCookieSessionOwnerAsync(excludeUserId: null);

        string generatedSlug = await GenerateUniquePublicProfileSlugAsync();

        var user = new User
        {
            Id = Guid.NewGuid(),
            Username = username,
            Email = email,
            PublicProfileSlug = generatedSlug,
            PasswordHash = passwordHash,
            PasswordSalt = passwordSalt,
            ActiveSessionTokenHash = sessionTokenHash,
            SessionLastSeenAt = now,
            RegisterDeviceHash = fingerprintHash,
            RegisterDeviceTokenHash = effectiveDeviceTokenHash,
            PreferredTheme = request.PreferredTheme == "light" ? "light" : "dark",
            PreferredLanguage = request.PreferredLanguage == "en-US" ? "en-US" : "zh-TW",
            CreatedAt = now
        };

        _db.Users.Add(user);
        await _db.SaveChangesAsync();

        Response.Cookies.Append(
            SessionTokenService.DeviceCookieName,
            effectiveDeviceToken,
            _tokenService.BuildDeviceCookieOptions(HttpContext));

        string signedSession = _tokenService.CreateSignedCookieValue(user.Id, rawSessionToken);
        Response.Cookies.Append(
            SessionTokenService.SessionCookieName,
            signedSession,
            _tokenService.BuildSessionCookieOptions(HttpContext));

        return Ok(new
        {
            user = ToProfileDto(user),
            deviceToken = effectiveDeviceToken
        });
    }

    [HttpPost("login")]
    [AllowAnonymous]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Login([FromBody] LoginRequest request)
    {
        if (!_googleOptions.AllowLegacyPasswordLogin)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { errorCode = "AUTH_LEGACY_DISABLED" });
        }

        if (!ModelState.IsValid)
        {
            return BadRequest(new { errorCode = "VALIDATION_FAILED" });
        }

        string identifier = request.Identifier.Trim();
        string lowerIdentifier = identifier.ToLowerInvariant();

        var userCheck = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u =>
            u.Username == identifier || u.Email == lowerIdentifier);

        if (userCheck is null ||
            string.IsNullOrEmpty(userCheck.PasswordHash) ||
            string.IsNullOrEmpty(userCheck.PasswordSalt) ||
            !_passwordHasher.VerifyPassword(request.Password, userCheck.PasswordHash, userCheck.PasswordSalt))
        {
            return Unauthorized(new { errorCode = "AUTH_INVALID_CREDENTIALS" });
        }

        // Last-Login-Wins: atomically replace ActiveSessionTokenHash inside a single DB transaction
        var now = DateTime.UtcNow;
        string rawSessionToken = _tokenService.GenerateRandomToken(32);
        string newSessionHash = _tokenService.ComputeSha256Hex(rawSessionToken);
        Guid targetUserId = userCheck.Id;
        User? signedInUser = null;

        var strategy = _db.Database.CreateExecutionStrategy();
        await strategy.ExecuteAsync(async () =>
        {
            _db.ChangeTracker.Clear();
            signedInUser = null;

            await using var tx = await _db.Database.BeginTransactionAsync();

            var lockedUser = await _db.Users
                .FromSqlInterpolated($"SELECT * FROM [Users] WITH (UPDLOCK, ROWLOCK) WHERE [Id] = {targetUserId}")
                .FirstOrDefaultAsync();
            if (lockedUser is null)
            {
                await tx.RollbackAsync();
                return;
            }

            // If browser currently holds another account's active session cookie, release that previous account cleanly
            await ClearExistingCookieSessionOwnerAsync(excludeUserId: lockedUser.Id);

            lockedUser.ActiveSessionTokenHash = newSessionHash;
            lockedUser.SessionLastSeenAt = now;
            await _db.SaveChangesAsync();
            await tx.CommitAsync();

            signedInUser = lockedUser;
        });

        if (signedInUser is null)
        {
            return Unauthorized(new { errorCode = "AUTH_INVALID_CREDENTIALS" });
        }

        string signedSession = _tokenService.CreateSignedCookieValue(signedInUser.Id, rawSessionToken);
        Response.Cookies.Append(
            SessionTokenService.SessionCookieName,
            signedSession,
            _tokenService.BuildSessionCookieOptions(HttpContext));

        return Ok(new { user = ToProfileDto(signedInUser) });
    }

    [HttpPost("logout")]
    [AllowAnonymous]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> Logout()
    {
        // Only revoke DB session when the presented cookie matches the currently active token hash
        // (prevents a kicked-out device from accidentally revoking a newer device's active session)
        if (Request.Cookies.TryGetValue(SessionTokenService.SessionCookieName, out string? cookieValue) &&
            _tokenService.TryParseSignedCookieValue(cookieValue, out Guid cookieUserId, out string rawToken))
        {
            string presentedHash = _tokenService.ComputeSha256Hex(rawToken);
            await _db.Users
                .Where(u => u.Id == cookieUserId && u.ActiveSessionTokenHash == presentedHash)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(u => u.ActiveSessionTokenHash, (string?)null)
                    .SetProperty(u => u.SessionLastSeenAt, (DateTime?)null));
        }

        _tokenService.DeleteSessionCookie(HttpContext);
        return Ok(new { ok = true });
    }

    [HttpPost("heartbeat")]
    [Authorize]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> Heartbeat()
    {
        if (!TryGetUserId(out Guid userId) ||
            !Request.Cookies.TryGetValue(SessionTokenService.SessionCookieName, out string? cookieValue) ||
            !_tokenService.TryParseSignedCookieValue(cookieValue, out Guid cookieUserId, out string rawToken) ||
            cookieUserId != userId)
        {
            _tokenService.DeleteSessionCookie(HttpContext);
            return Unauthorized(new
            {
                code = SessionAuthenticationHandler.CodeSessionInvalid,
                errorCode = SessionAuthenticationHandler.CodeSessionInvalid
            });
        }

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null || string.IsNullOrEmpty(user.ActiveSessionTokenHash) || !user.SessionLastSeenAt.HasValue)
        {
            _tokenService.DeleteSessionCookie(HttpContext);
            return Unauthorized(new
            {
                code = SessionAuthenticationHandler.CodeSessionInvalid,
                errorCode = SessionAuthenticationHandler.CodeSessionInvalid
            });
        }

        string presentedHash = _tokenService.ComputeSha256Hex(rawToken);
        if (!_tokenService.FixedTimeEqualsString(presentedHash, user.ActiveSessionTokenHash))
        {
            _tokenService.DeleteSessionCookie(HttpContext);
            return Unauthorized(new
            {
                code = SessionAuthenticationHandler.CodeSessionReplaced,
                errorCode = SessionAuthenticationHandler.CodeSessionReplaced
            });
        }

        DateTime lastSeenUtc = SessionTokenService.EnsureUtc(user.SessionLastSeenAt.Value);
        var idleTimeout = TimeSpan.FromMinutes(Math.Max(1, _securityOptions.SessionIdleTimeoutMinutes));
        if (DateTime.UtcNow - lastSeenUtc >= idleTimeout)
        {
            _tokenService.DeleteSessionCookie(HttpContext);
            return Unauthorized(new
            {
                code = SessionAuthenticationHandler.CodeSessionExpired,
                errorCode = SessionAuthenticationHandler.CodeSessionExpired
            });
        }

        DateTime nowUtc = DateTime.UtcNow;
        int updated = await _db.Users
            .Where(u => u.Id == userId && u.ActiveSessionTokenHash == presentedHash)
            .ExecuteUpdateAsync(setters => setters.SetProperty(u => u.SessionLastSeenAt, nowUtc));
        if (updated == 0)
        {
            _tokenService.DeleteSessionCookie(HttpContext);
            return Unauthorized(new
            {
                code = SessionAuthenticationHandler.CodeSessionReplaced,
                errorCode = SessionAuthenticationHandler.CodeSessionReplaced
            });
        }

        return Ok(new { ok = true, lastSeenAt = nowUtc });
    }

    [HttpGet("me")]
    [AllowAnonymous]
    public async Task<IActionResult> Me()
    {
        string? failureCode = HttpContext.Items.TryGetValue(SessionAuthenticationHandler.AuthFailureCodeItemKey, out object? rawCode)
            ? rawCode as string
            : null;

        if (!TryGetUserId(out Guid userId))
        {
            return Ok(new { authenticated = false, user = (UserProfileDto?)null, code = failureCode });
        }

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null)
        {
            return Ok(new { authenticated = false, user = (UserProfileDto?)null, code = failureCode });
        }

        return Ok(new { authenticated = true, user = ToProfileDto(user) });
    }

    [HttpGet("profile")]
    [Authorize]
    public async Task<IActionResult> GetProfile()
    {
        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null)
        {
            return Unauthorized();
        }

        int ownedCount = await _db.Diagrams.CountAsync(d => d.OwnerId == userId);
        int publicCount = await _db.Diagrams.CountAsync(d => d.OwnerId == userId && d.IsPublic);
        int sharedCount = await _db.DiagramPermissions.CountAsync(p => p.UserId == userId && p.Diagram.OwnerId != userId);

        return Ok(new UserFullProfileDto
        {
            Id = user.Id,
            Username = user.Username,
            Email = user.Email,
            DisplayName = user.DisplayName,
            PublicProfileSlug = user.PublicProfileSlug,
            Bio = user.Bio,
            AvatarFileName = user.AvatarFileName,
            GoogleEmail = user.GoogleEmail,
            GooglePictureUrl = user.GooglePictureUrl,
            IsGoogleBound = !string.IsNullOrEmpty(user.GoogleSubjectId),
            HasLocalPassword = !string.IsNullOrEmpty(user.PasswordHash) && !string.IsNullOrEmpty(user.PasswordSalt),
            PreferredTheme = user.PreferredTheme,
            PreferredLanguage = user.PreferredLanguage,
            CreatedAt = SessionTokenService.EnsureUtc(user.CreatedAt),
            SessionLastSeenAt = user.SessionLastSeenAt.HasValue ? SessionTokenService.EnsureUtc(user.SessionLastSeenAt.Value) : null,
            SessionIdleTimeoutMinutes = Math.Max(1, _securityOptions.SessionIdleTimeoutMinutes),
            HasRegisteredDevice = !string.IsNullOrEmpty(user.RegisterDeviceTokenHash) || !string.IsNullOrEmpty(user.RegisterDeviceHash),
            OwnedCount = ownedCount,
            SharedCount = sharedCount,
            PublicCount = publicCount
        });
    }

    [HttpPut("profile")]
    [Authorize]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> UpdateProfile([FromBody] UpdateProfileRequest request)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new { errorCode = "VALIDATION_FAILED" });
        }

        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null)
        {
            return Unauthorized();
        }

        string newUsername = request.Username.Trim();
        string newEmail = request.Email.Trim().ToLowerInvariant();

        if (!UsernameRegex.IsMatch(newUsername))
        {
            return BadRequest(new { errorCode = "AUTH_USERNAME_INVALID" });
        }

        if (!string.Equals(user.Username, newUsername, StringComparison.Ordinal) &&
            await _db.Users.AnyAsync(u => u.Username == newUsername && u.Id != userId))
        {
            return Conflict(new { errorCode = "AUTH_USERNAME_TAKEN" });
        }

        bool isGoogleBound = !string.IsNullOrEmpty(user.GoogleSubjectId);
        bool emailChanged = !string.Equals(user.Email, newEmail, StringComparison.OrdinalIgnoreCase);
        if (emailChanged)
        {
            if (isGoogleBound)
            {
                return BadRequest(new { errorCode = "AUTH_GOOGLE_EMAIL_READONLY" });
            }

            if (string.IsNullOrEmpty(request.CurrentPassword) ||
                string.IsNullOrEmpty(user.PasswordHash) ||
                string.IsNullOrEmpty(user.PasswordSalt) ||
                !_passwordHasher.VerifyPassword(request.CurrentPassword, user.PasswordHash, user.PasswordSalt))
            {
                return BadRequest(new { errorCode = "AUTH_CURRENT_PASSWORD_REQUIRED" });
            }

            if (await _db.Users.AnyAsync(u => u.Email == newEmail && u.Id != userId))
            {
                return Conflict(new { errorCode = "AUTH_EMAIL_TAKEN" });
            }

            user.Email = newEmail;
        }

        if (request.PublicProfileSlug is not null)
        {
            string requestedSlug = request.PublicProfileSlug.Trim();
            if (!string.IsNullOrEmpty(requestedSlug))
            {
                if (!SlugRegex.IsMatch(requestedSlug) || ReservedSlugs.Contains(requestedSlug))
                {
                    return BadRequest(new { errorCode = "AUTH_SLUG_INVALID" });
                }

                if (!string.Equals(user.PublicProfileSlug, requestedSlug, StringComparison.OrdinalIgnoreCase) &&
                    await _db.Users.AnyAsync(u => u.PublicProfileSlug == requestedSlug && u.Id != userId))
                {
                    return Conflict(new { errorCode = "AUTH_SLUG_TAKEN" });
                }

                user.PublicProfileSlug = requestedSlug;
            }
        }

        user.Username = newUsername;
        user.DisplayName = string.IsNullOrWhiteSpace(request.DisplayName) ? null : request.DisplayName.Trim();
        user.Bio = string.IsNullOrWhiteSpace(request.Bio) ? null : request.Bio.Trim();

        await _db.SaveChangesAsync();
        return Ok(new { user = ToProfileDto(user) });
    }

    [HttpPost("change-password")]
    [Authorize]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordRequest request)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new { errorCode = "VALIDATION_FAILED" });
        }

        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null)
        {
            return Unauthorized();
        }

        if (string.IsNullOrEmpty(user.PasswordHash) || string.IsNullOrEmpty(user.PasswordSalt))
        {
            return BadRequest(new { errorCode = "AUTH_NO_LOCAL_PASSWORD" });
        }

        if (!_passwordHasher.VerifyPassword(request.CurrentPassword, user.PasswordHash, user.PasswordSalt))
        {
            return BadRequest(new { errorCode = "AUTH_CURRENT_PASSWORD_INVALID" });
        }

        // Compute Argon2id hash with a brand-new random 16-byte Salt + server Pepper
        var (newHash, newSalt) = _passwordHasher.HashPassword(request.NewPassword);
        user.PasswordHash = newHash;
        user.PasswordSalt = newSalt;
        await _db.SaveChangesAsync();

        return Ok(new { ok = true });
    }

    [HttpPost("avatar")]
    [Authorize]
    [ValidateAntiForgeryToken]
    [RequestSizeLimit(12 * 1024 * 1024)]
    public async Task<IActionResult> UploadAvatar(IFormFile file, CancellationToken cancellationToken)
    {
        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId, cancellationToken);
        if (user is null)
        {
            return Unauthorized();
        }

        var result = await _imageService.SaveValidatedAvatarAsync(userId, file, cancellationToken);
        if (!result.Ok)
        {
            return BadRequest(new { errorCode = result.ErrorCode });
        }

        string? previousAvatar = user.AvatarFileName;
        user.AvatarFileName = result.SavedFileName;
        await _db.SaveChangesAsync(cancellationToken);

        if (!string.IsNullOrWhiteSpace(previousAvatar))
        {
            _imageService.DeleteAvatarFile(userId, previousAvatar);
        }

        return Ok(new
        {
            avatarFileName = user.AvatarFileName,
            url = $"/api/auth/avatar/{user.AvatarFileName}"
        });
    }

    [HttpDelete("avatar")]
    [Authorize]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> DeleteAvatar()
    {
        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null)
        {
            return Unauthorized();
        }

        string? previousAvatar = user.AvatarFileName;
        user.AvatarFileName = null;
        await _db.SaveChangesAsync();

        if (!string.IsNullOrWhiteSpace(previousAvatar))
        {
            _imageService.DeleteAvatarFile(userId, previousAvatar);
        }

        return Ok(new { ok = true });
    }

    [HttpGet("avatar/{fileName}")]
    [Authorize]
    public async Task<IActionResult> GetAvatar(string fileName)
    {
        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null || !string.Equals(user.AvatarFileName, fileName, StringComparison.OrdinalIgnoreCase))
        {
            return NotFound();
        }

        var resolved = _imageService.ResolveAvatarFile(userId, fileName);
        if (!resolved.Ok || resolved.FullPath is null || resolved.ContentType is null)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "private, max-age=3600";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return PhysicalFile(resolved.FullPath, resolved.ContentType);
    }

    [HttpDelete("account")]
    [Authorize]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> DeleteAccount([FromBody] DeleteAccountRequest request)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new { errorCode = "VALIDATION_FAILED" });
        }

        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var userCheck = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
        if (userCheck is null)
        {
            return Unauthorized();
        }

        bool hasLocalPwd = !string.IsNullOrEmpty(userCheck.PasswordHash) && !string.IsNullOrEmpty(userCheck.PasswordSalt);
        if (hasLocalPwd)
        {
            if (string.IsNullOrEmpty(request.CurrentPassword) ||
                !_passwordHasher.VerifyPassword(request.CurrentPassword, userCheck.PasswordHash!, userCheck.PasswordSalt!))
            {
                return BadRequest(new { errorCode = "AUTH_CURRENT_PASSWORD_INVALID" });
            }
        }
        else
        {
            string confirm = request.ConfirmText?.Trim() ?? string.Empty;
            bool okConfirm = string.Equals(confirm, userCheck.Username, StringComparison.Ordinal) ||
                             string.Equals(confirm, "DELETE", StringComparison.OrdinalIgnoreCase);
            if (!okConfirm)
            {
                return BadRequest(new { errorCode = "AUTH_DELETE_CONFIRM_INVALID" });
            }
        }

        List<Guid> ownedDiagramIds = new();
        var strategy = _db.Database.CreateExecutionStrategy();
        await strategy.ExecuteAsync(async () =>
        {
            await using var tx = await _db.Database.BeginTransactionAsync();

            ownedDiagramIds = await _db.Diagrams
                .Where(d => d.OwnerId == userId)
                .Select(d => d.Id)
                .ToListAsync();

            // 1. Delete permissions granted to user, granted by user, or belonging to owned diagrams
            var perms = await _db.DiagramPermissions
                .Where(p => p.UserId == userId || p.GrantedByUserId == userId || ownedDiagramIds.Contains(p.DiagramId))
                .ToListAsync();
            if (perms.Count > 0)
            {
                _db.DiagramPermissions.RemoveRange(perms);
                await _db.SaveChangesAsync();
            }

            // 1b. Delete public share view records associated with user or user's owned diagrams (NoAction FK safety)
            var shareViews = await _db.DiagramShareViews
                .Where(v => v.UserId == userId || ownedDiagramIds.Contains(v.DiagramId))
                .ToListAsync();
            if (shareViews.Count > 0)
            {
                _db.DiagramShareViews.RemoveRange(shareViews);
                await _db.SaveChangesAsync();
            }

            if (ownedDiagramIds.Count > 0)
            {
                // 2. Delete edges of owned diagrams
                var edges = await _db.DiagramEdges
                    .Where(e => ownedDiagramIds.Contains(e.DiagramId))
                    .ToListAsync();
                if (edges.Count > 0)
                {
                    _db.DiagramEdges.RemoveRange(edges);
                    await _db.SaveChangesAsync();
                }

                // 3. Nullify ParentNodeId and delete nodes of owned diagrams
                var nodes = await _db.DiagramNodes
                    .Where(n => ownedDiagramIds.Contains(n.DiagramId))
                    .ToListAsync();
                if (nodes.Count > 0)
                {
                    foreach (var n in nodes) n.ParentNodeId = null;
                    await _db.SaveChangesAsync();

                    _db.DiagramNodes.RemoveRange(nodes);
                    await _db.SaveChangesAsync();
                }

                // 4. Delete owned diagrams
                var diagrams = await _db.Diagrams
                    .Where(d => d.OwnerId == userId)
                    .ToListAsync();
                _db.Diagrams.RemoveRange(diagrams);
                await _db.SaveChangesAsync();
            }

            // 5. Delete User
            var userEntity = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
            if (userEntity is not null)
            {
                _db.Users.Remove(userEntity);
                await _db.SaveChangesAsync();
            }

            await tx.CommitAsync();
        });

        // Clean up files on disk outside DB transaction
        foreach (var did in ownedDiagramIds)
        {
            _imageService.DeleteDiagramImages(did);
        }
        _imageService.DeleteUserAvatars(userId);

        _tokenService.DeleteSessionCookie(HttpContext);
        return Ok(new { ok = true });
    }

    private async Task ClearExistingCookieSessionOwnerAsync(Guid? excludeUserId)
    {
        if (!Request.Cookies.TryGetValue(SessionTokenService.SessionCookieName, out string? existingCookie) ||
            !_tokenService.TryParseSignedCookieValue(existingCookie, out Guid prevUserId, out string prevRawToken))
        {
            return;
        }

        if (excludeUserId.HasValue && prevUserId == excludeUserId.Value)
        {
            return;
        }

        var prevUser = await _db.Users.FirstOrDefaultAsync(u => u.Id == prevUserId);
        if (prevUser is null || string.IsNullOrEmpty(prevUser.ActiveSessionTokenHash))
        {
            return;
        }

        string presentedHash = _tokenService.ComputeSha256Hex(prevRawToken);
        if (_tokenService.FixedTimeEqualsString(presentedHash, prevUser.ActiveSessionTokenHash))
        {
            prevUser.ActiveSessionTokenHash = null;
            prevUser.SessionLastSeenAt = null;
        }
    }

    [HttpPatch("preferences")]
    [Authorize]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> UpdatePreferences([FromBody] UpdatePreferencesRequest request)
    {
        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user is null)
        {
            return Unauthorized();
        }

        if (request.PreferredTheme is "dark" or "light")
        {
            user.PreferredTheme = request.PreferredTheme;
        }

        if (request.PreferredLanguage is "zh-TW" or "en-US")
        {
            user.PreferredLanguage = request.PreferredLanguage;
        }

        await _db.SaveChangesAsync();
        return Ok(new { user = ToProfileDto(user) });
    }

    private bool TryGetUserId(out Guid userId)
    {
        string? raw = User.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(raw, out userId);
    }

    private async Task<string> GenerateUniqueUsernameAsync(string email, string? displayName)
    {
        string emailPrefix = email.Split('@')[0];
        string raw = !string.IsNullOrWhiteSpace(emailPrefix) ? emailPrefix : (displayName ?? "user");
        string cleaned = Regex.Replace(raw, @"[^a-zA-Z0-9_.\-\u4e00-\u9fff]", "");
        if (cleaned.Length < 3)
        {
            cleaned = $"user_{cleaned}".TrimEnd('_');
            if (cleaned.Length < 3) cleaned = "user_nm";
        }
        if (cleaned.Length > 40)
        {
            cleaned = cleaned[..40];
        }

        string candidate = cleaned;
        int suffix = 1;
        while (await _db.Users.AnyAsync(u => u.Username == candidate))
        {
            string tag = suffix <= 99 ? suffix.ToString() : Guid.NewGuid().ToString("N")[..6];
            string stem = cleaned.Length > 42 ? cleaned[..42] : cleaned;
            candidate = $"{stem}_{tag}";
            suffix++;
        }
        return candidate;
    }

    private async Task<string> GenerateUniquePublicProfileSlugAsync()
    {
        byte[] randomBytes = new byte[10];
        char[] chars = new char[11];
        for (int attempt = 0; attempt < 20; attempt++)
        {
            RandomNumberGenerator.Fill(randomBytes);
            chars[0] = 'u';
            for (int i = 0; i < 10; i++)
            {
                chars[i + 1] = SlugAlphabet[randomBytes[i] % SlugAlphabet.Length];
            }
            string candidate = new string(chars);
            if (!ReservedSlugs.Contains(candidate) &&
                !await _db.Users.AnyAsync(u => u.PublicProfileSlug == candidate))
            {
                return candidate;
            }
        }

        return $"u{Guid.NewGuid():N}"[..15];
    }

    private static string SanitizeLocalReturnUrl(string? returnUrl, string fallback)
    {
        if (!string.IsNullOrWhiteSpace(returnUrl) &&
            returnUrl.StartsWith('/') &&
            !returnUrl.StartsWith("//") &&
            !returnUrl.StartsWith("/\\"))
        {
            return returnUrl;
        }
        return fallback;
    }

    private static string? SanitizeHttpUrl(string? url)
    {
        if (string.IsNullOrWhiteSpace(url)) return null;
        string trimmed = url.Trim();
        if (trimmed.Length > 500) return null;
        return Uri.TryCreate(trimmed, UriKind.Absolute, out var uri) &&
               (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            ? trimmed
            : null;
    }

    private static UserProfileDto ToProfileDto(User user) => new()
    {
        Id = user.Id,
        Username = user.Username,
        Email = user.Email,
        DisplayName = user.DisplayName,
        PublicProfileSlug = user.PublicProfileSlug,
        Bio = user.Bio,
        AvatarFileName = user.AvatarFileName,
        GoogleEmail = user.GoogleEmail,
        GooglePictureUrl = user.GooglePictureUrl,
        IsGoogleBound = !string.IsNullOrEmpty(user.GoogleSubjectId),
        HasLocalPassword = !string.IsNullOrEmpty(user.PasswordHash) && !string.IsNullOrEmpty(user.PasswordSalt),
        PreferredTheme = user.PreferredTheme,
        PreferredLanguage = user.PreferredLanguage
    };
}
