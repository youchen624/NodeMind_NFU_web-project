using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using NodeMind.Data;
using NodeMind.Options;
using NodeMind.Security;
using NodeMind.Services;

var builder = WebApplication.CreateBuilder(args);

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

builder.Services.Configure<StorageOptions>(
    builder.Configuration.GetSection(StorageOptions.SectionName));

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

builder.Services.AddAuthentication(SessionAuthenticationHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, SessionAuthenticationHandler>(
        SessionAuthenticationHandler.SchemeName, _ => { });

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

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();
app.MapControllerRoute(
    name: "default",
    pattern: "{controller=Home}/{action=Index}/{id?}");

app.Run();
