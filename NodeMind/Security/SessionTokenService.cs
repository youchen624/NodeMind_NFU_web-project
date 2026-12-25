using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using NodeMind.Options;

namespace NodeMind.Security;

public class SessionTokenService
{
    public const string SessionCookieName = "NodeMind.Session";
    public const string DeviceCookieName = "NodeMind.DeviceId";

    private readonly SecurityOptions _options;

    public SessionTokenService(IOptions<SecurityOptions> options)
    {
        _options = options.Value;
    }

    public string GenerateRandomToken(int byteLength = 32)
    {
        byte[] bytes = RandomNumberGenerator.GetBytes(byteLength);
        return Base64UrlEncode(bytes);
    }

    public string ComputeSha256Hex(string input)
    {
        byte[] hash = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    public string ComputeKeyedSha256Hex(string input)
    {
        byte[] key = Encoding.UTF8.GetBytes(GetSigningKey());
        using var hmac = new HMACSHA256(key);
        byte[] hash = hmac.ComputeHash(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    public string CreateSignedCookieValue(Guid userId, string rawToken)
    {
        string payload = $"{userId:N}.{rawToken}";
        string sig = ComputeSignature(payload);
        return $"{payload}.{sig}";
    }

    public bool TryParseSignedCookieValue(string? cookieValue, out Guid userId, out string rawToken)
    {
        userId = Guid.Empty;
        rawToken = string.Empty;

        if (string.IsNullOrWhiteSpace(cookieValue))
        {
            return false;
        }

        string[] parts = cookieValue.Split('.');
        if (parts.Length != 3)
        {
            return false;
        }

        if (!Guid.TryParseExact(parts[0], "N", out Guid parsedUserId))
        {
            return false;
        }

        string payload = $"{parts[0]}.{parts[1]}";
        string expectedSig = ComputeSignature(payload);

        if (!FixedTimeEqualsString(parts[2], expectedSig))
        {
            return false;
        }

        userId = parsedUserId;
        rawToken = parts[1];
        return true;
    }

    public bool FixedTimeEqualsString(string? a, string? b)
    {
        if (a is null || b is null)
        {
            return false;
        }

        byte[] aBytes = Encoding.UTF8.GetBytes(a);
        byte[] bBytes = Encoding.UTF8.GetBytes(b);
        return CryptographicOperations.FixedTimeEquals(aBytes, bBytes);
    }

    public CookieOptions BuildSessionCookieOptions(HttpContext httpContext)
    {
        return new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Secure = httpContext.Request.IsHttps,
            Path = "/",
            IsEssential = true
        };
    }

    public void DeleteSessionCookie(HttpContext httpContext)
    {
        if (!httpContext.Response.HasStarted)
        {
            httpContext.Response.Cookies.Delete(SessionCookieName, BuildSessionCookieOptions(httpContext));
        }
    }

    public static DateTime EnsureUtc(DateTime value)
    {
        return value.Kind == DateTimeKind.Utc
            ? value
            : DateTime.SpecifyKind(value, DateTimeKind.Utc);
    }

    public CookieOptions BuildDeviceCookieOptions(HttpContext httpContext)
    {
        return new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Secure = httpContext.Request.IsHttps,
            Path = "/",
            Expires = DateTimeOffset.UtcNow.AddDays(_options.DeviceCookieDays),
            IsEssential = true
        };
    }

    private string ComputeSignature(string payload)
    {
        byte[] key = Encoding.UTF8.GetBytes(GetSigningKey());
        using var hmac = new HMACSHA256(key);
        byte[] sigBytes = hmac.ComputeHash(Encoding.UTF8.GetBytes(payload));
        return Base64UrlEncode(sigBytes);
    }

    private string GetSigningKey()
    {
        if (string.IsNullOrEmpty(_options.SessionSigningKey))
        {
            throw new InvalidOperationException("Security:SessionSigningKey (or SECURITY__SESSION_SIGNING_KEY) must be configured.");
        }

        return _options.SessionSigningKey;
    }

    private static string Base64UrlEncode(byte[] bytes)
    {
        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }
}
