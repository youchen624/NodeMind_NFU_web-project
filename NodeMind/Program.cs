using System.Net;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using NodeMind.Data;
using NodeMind.Options;
using NodeMind.Security;
using NodeMind.Services;

LoadDotEnv();
var builder = WebApplication.CreateBuilder(args);

static void LoadDotEnv()
{
    var dir = new DirectoryInfo(Directory.GetCurrentDirectory());
    string? envPath = null;

    // 從目前工作目錄往上找（最多到專案根目錄為止，避免誤讀專案外的 .env）
    for (var i = 0; i < 5 && dir is not null; i++, dir = dir.Parent)
    {
        var candidate = Path.Combine(dir.FullName, ".env");
        if (File.Exists(candidate))
        {
            envPath = candidate;
            break;
        }
        if (File.Exists(Path.Combine(dir.FullName, "NodeMind.sln")) ||
            Directory.Exists(Path.Combine(dir.FullName, ".git")))
        {
            break;
        }
    }

    if (envPath is null) return;

    foreach (var rawLine in File.ReadAllLines(envPath))
    {
        var line = rawLine.Trim();
        if (line.Length == 0 || line.StartsWith('#')) continue;
        if (line.StartsWith("export ", StringComparison.Ordinal))
            line = line[7..].TrimStart();

        var sep = line.IndexOf('=');
        if (sep <= 0) continue;

        var key = line[..sep].Trim();
        var value = line[(sep + 1)..].Trim();

        if (value.Length >= 2 &&
            ((value[0] == '"' && value[^1] == '"') ||
             (value[0] == '\'' && value[^1] == '\'')))
        {
            value = value[1..^1];
        }

        // 不覆寫系統或 Docker 容器已經注入的環境變數
        if (Environment.GetEnvironmentVariable(key) is null)
        {
            Environment.SetEnvironmentVariable(key, value);
        }
    }
}

// Configure SecurityOptions supporting both Security:PasswordPepper and SECURITY__PASSWORD_PEPPER
builder.Services.Configure<SecurityOptions>(options =>
{
    builder.Configuration.GetSection(SecurityOptions.SectionName).Bind(options);

    string? envPepper = builder.Configuration["Security:Password_Pepper"];
    if (!string.IsNullOrWhiteSpace(envPepper))
    {
        options.PasswordPepper = envPepper;
    }

    string? envSessionKey = builder.Configuration["Security:Session_Signing_Key"];
    if (!string.IsNullOrWhiteSpace(envSessionKey))
    {
        options.SessionSigningKey = envSessionKey;
    }
});

// Configure GoogleAuthOptions (supports appsettings + env Authentication__Google__ClientId / ClientSecret & Auth__AllowLegacyPasswordLogin)
var googleAuthConfig = new GoogleAuthOptions();
builder.Configuration.GetSection(GoogleAuthOptions.SectionName).Bind(googleAuthConfig);
googleAuthConfig.AllowLegacyPasswordLogin = builder.Configuration.GetValue("Auth:AllowLegacyPasswordLogin", false);
builder.Services.Configure<GoogleAuthOptions>(options =>
{
    options.ClientId = googleAuthConfig.ClientId;
    options.ClientSecret = googleAuthConfig.ClientSecret;
    options.AllowLegacyPasswordLogin = googleAuthConfig.AllowLegacyPasswordLogin;
});

builder.Services.Configure<StorageOptions>(
    builder.Configuration.GetSection(StorageOptions.SectionName));

builder.Services.Configure<LegalOptions>(
    builder.Configuration.GetSection(LegalOptions.SectionName));

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    var configuredProxies = builder.Configuration.GetSection("ForwardedHeaders:KnownProxies").Get<string[]>();
    if (configuredProxies is { Length: > 0 })
    {
        foreach (var rawIp in configuredProxies)
        {
            if (IPAddress.TryParse(rawIp?.Trim(), out var ip))
            {
                options.KnownProxies.Add(ip);
            }
        }
    }
    else
    {
        options.KnownNetworks.Clear();
        options.KnownProxies.Clear();
    }
});

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("auth", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 30,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
    options.AddPolicy("share", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 60,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
    options.AddPolicy("write", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 60,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
});

builder.Services.AddDbContext<NodeMindDbContext>(options =>
{
    string connStr = builder.Configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required.");
    options.UseSqlServer(connStr, sql => sql.EnableRetryOnFailure(maxRetryCount: 5, maxRetryDelay: TimeSpan.FromSeconds(5), errorNumbersToAdd: null));
});

builder.Services.AddScoped<PasswordHasherService>();
builder.Services.AddScoped<SessionTokenService>();
builder.Services.AddScoped<ImageValidationService>();
builder.Services.AddScoped<DiagramService>();

var authBuilder = builder.Services.AddAuthentication(SessionAuthenticationHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, SessionAuthenticationHandler>(
        SessionAuthenticationHandler.SchemeName, _ => { })
    .AddCookie("NodeMindGoogleExternal", options =>
    {
        options.Cookie.Name = "NodeMind.External";
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Lax;
        options.ExpireTimeSpan = TimeSpan.FromMinutes(10);
    });

if (googleAuthConfig.IsConfigured)
{
    authBuilder.AddGoogle("Google", options =>
    {
        options.SignInScheme = "NodeMindGoogleExternal";
        options.ClientId = googleAuthConfig.ClientId;
        options.ClientSecret = googleAuthConfig.ClientSecret;
        options.CallbackPath = "/signin-google";
        options.Scope.Add("openid");
        options.Scope.Add("profile");
        options.Scope.Add("email");
        options.SaveTokens = false;
        options.ClaimActions.MapJsonKey("urn:google:picture", "picture", "url");
        options.ClaimActions.MapJsonKey("email_verified", "email_verified");
        options.Events.OnRemoteFailure = ctx =>
        {
            ctx.HandleResponse();
            ctx.Response.Redirect("/login?error=google_auth_failed");
            return Task.CompletedTask;
        };
    });
}

builder.Services.AddAuthorization();

builder.Services.AddAntiforgery(options =>
{
    options.HeaderName = "X-CSRF-TOKEN";
    options.Cookie.Name = "NodeMind.Antiforgery";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Lax;
});

builder.Services.AddControllersWithViews();

var app = builder.Build();

// Validate critical secrets at startup
var secConfig = app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<SecurityOptions>>().Value;
if (string.IsNullOrWhiteSpace(secConfig.PasswordPepper))
{
    throw new InvalidOperationException("Security:PasswordPepper (or env SECURITY__PASSWORD_PEPPER) must be configured.");
}
if (string.IsNullOrWhiteSpace(secConfig.SessionSigningKey))
{
    throw new InvalidOperationException("Security:SessionSigningKey (or env SECURITY__SESSION_SIGNING_KEY) must be configured.");
}

// Ensure upload directory exists
using (var scope = app.Services.CreateScope())
{
    var imageService = scope.ServiceProvider.GetRequiredService<ImageValidationService>();
    Directory.CreateDirectory(imageService.GetUploadRootPath());

    bool autoMigrate = app.Configuration.GetValue("Database:AutoMigrate", true);
    if (autoMigrate)
    {
        var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();
        var db = scope.ServiceProvider.GetRequiredService<NodeMindDbContext>();
        const int maxAttempts = 10;
        for (int attempt = 1; attempt <= maxAttempts; attempt++)
        {
            try
            {
                await db.Database.MigrateAsync();
                logger.LogInformation("Database migrations applied successfully.");
                break;
            }
            catch (Exception ex) when (attempt < maxAttempts)
            {
                logger.LogWarning(ex, "Database migration attempt {Attempt}/{Max} failed; retrying in 3s...", attempt, maxAttempts);
                await Task.Delay(TimeSpan.FromSeconds(3));
            }
        }
    }
}

app.UseForwardedHeaders();

// Defensive baseline security response headers
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    context.Response.Headers["X-Frame-Options"] = "DENY";
    context.Response.Headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
    await next();
});

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Home/Error");
    app.UseHsts();
}

app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = ctx =>
    {
        string path = ctx.File.PhysicalPath ?? string.Empty;
        if (path.EndsWith(".js", StringComparison.OrdinalIgnoreCase) ||
            path.EndsWith(".css", StringComparison.OrdinalIgnoreCase))
        {
            // Prevent stale ES sub-module caching while still allowing fast ETag 304 validation
            ctx.Context.Response.Headers.CacheControl = "no-cache, must-revalidate";
        }
    }
});
app.UseRouting();
app.UseRateLimiter();

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();
app.MapControllerRoute(
    name: "default",
    pattern: "{controller=Home}/{action=Index}/{id?}");

app.Run();
