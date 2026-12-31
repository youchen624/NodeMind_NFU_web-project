using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using NodeMind.Data;
using NodeMind.Models.Dtos;
using NodeMind.Options;
using NodeMind.Services;

namespace NodeMind.Controllers;

public class HomeController : Controller
{
    private const string TotalUserCountCacheKey = "NodeMind:Landing:TotalUserCount";

    private readonly NodeMindDbContext _db;
    private readonly DiagramService _diagramService;
    private readonly LegalOptions _legalOptions;
    private readonly SiteOptions _siteOptions;
    private readonly IMemoryCache _cache;
    private readonly ILogger<HomeController> _logger;

    public HomeController(
        NodeMindDbContext db,
        DiagramService diagramService,
        IOptions<LegalOptions> legalOptions,
        IOptions<SiteOptions> siteOptions,
        IMemoryCache cache,
        ILogger<HomeController> logger)
    {
        _db = db;
        _diagramService = diagramService;
        _legalOptions = legalOptions.Value;
        _siteOptions = siteOptions.Value;
        _cache = cache;
        _logger = logger;
    }

    [HttpGet("/")]
    [AllowAnonymous]
    public async Task<IActionResult> Landing([FromQuery] Guid? diagramId = null)
    {
        if (diagramId.HasValue)
        {
            return Redirect($"/editor?diagramId={diagramId.Value}");
        }

        int? totalUsers = null;
        try
        {
            if (_cache.TryGetValue(TotalUserCountCacheKey, out int cachedCount))
            {
                totalUsers = cachedCount;
            }
            else
            {
                int freshCount = await _db.Users.AsNoTracking().CountAsync();
                _cache.Set(TotalUserCountCacheKey, freshCount, TimeSpan.FromMinutes(5));
                totalUsers = freshCount;
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to compute total user count for Landing page; degrading gracefully.");
            totalUsers = null;
        }

        ViewData["TotalUserCount"] = totalUsers;
        return View("Landing");
    }

    [HttpGet("/explore")]
    [AllowAnonymous]
    public IActionResult Explore()
    {
        return View("Explore");
    }

    [HttpGet("/u/{slug}")]
    [AllowAnonymous]
    public async Task<IActionResult> PublicProfile(string slug)
    {
        if (string.IsNullOrWhiteSpace(slug))
        {
            return NotFound();
        }

        string trimmedSlug = slug.Trim();
        var user = await _db.Users.AsNoTracking()
            .Where(u => u.PublicProfileSlug == trimmedSlug)
            .Select(u => new
            {
                u.Id,
                u.DisplayName,
                u.Username,
                u.PublicProfileSlug,
                u.Bio,
                u.AvatarFileName,
                u.GooglePictureUrl
            })
            .FirstOrDefaultAsync();

        if (user is null)
        {
            return NotFound();
        }

        int publishedCount = await _db.Diagrams.AsNoTracking()
            .CountAsync(d => d.OwnerId == user.Id && d.IsPublic && d.IsListedInGallery && d.ShareToken != null);

        var vm = new PublicProfilePageViewModel
        {
            DisplayName = DiagramService.BuildPublicDisplayName(user.DisplayName, user.Username),
            Slug = user.PublicProfileSlug,
            Bio = user.Bio,
            AvatarUrl = DiagramService.BuildPublicAvatarUrl(user.PublicProfileSlug, user.AvatarFileName, user.GooglePictureUrl),
            PublishedDiagramCount = publishedCount
        };

        ViewData["NoIndex"] = true;
        return View("PublicProfile", vm);
    }

    [HttpGet("/editor")]
    [Authorize]
    public IActionResult Index([FromQuery] Guid? diagramId = null)
    {
        ViewData["InitialDiagramId"] = diagramId?.ToString() ?? string.Empty;
        return View("Index");
    }

    [HttpGet("/editor/{id:guid}")]
    [Authorize]
    public IActionResult Editor(Guid id)
    {
        ViewData["InitialDiagramId"] = id.ToString();
        return View("Index");
    }

    [HttpGet("/diagrams")]
    [Authorize]
    public IActionResult Diagrams()
    {
        return View();
    }

    [HttpGet("/profile")]
    [Authorize]
    public IActionResult Profile()
    {
        return View();
    }

    [HttpGet("/login")]
    [AllowAnonymous]
    public IActionResult Login()
    {
        if (User.Identity?.IsAuthenticated == true)
        {
            return Redirect("/diagrams");
        }
        return View();
    }

    [HttpGet("/register")]
    [AllowAnonymous]
    public IActionResult Register()
    {
        return Redirect("/login");
    }

    [HttpGet("/share/{shareToken}")]
    [AllowAnonymous]
    public async Task<IActionResult> Share(string shareToken)
    {
        var meta = await _diagramService.GetPublicShareMetaByTokenAsync(shareToken);
        string publicBaseUrl = _siteOptions.GetNormalizedPublicBaseUrl();

        ViewData["ShareToken"] = shareToken;
        ViewData["ShareFound"] = meta is not null;
        ViewData["DiagramTitle"] = meta?.Title ?? "NodeMind";
        ViewData["DiagramDescription"] = meta?.Description ?? string.Empty;
        ViewData["DiagramId"] = meta?.Id.ToString() ?? string.Empty;
        ViewData["IsListedInGallery"] = meta?.IsListedInGallery ?? false;
        ViewData["AllowPublicDownload"] = meta?.AllowPublicDownload ?? false;
        ViewData["AuthorDisplayName"] = meta?.AuthorDisplayName ?? string.Empty;
        ViewData["AuthorSlug"] = meta?.AuthorSlug ?? string.Empty;
        ViewData["AuthorAvatarUrl"] = meta?.AuthorAvatarUrl ?? string.Empty;
        ViewData["ShareViewCount"] = meta?.ShareViewCount ?? 0L;
        ViewData["ShareUniqueUserViewCount"] = meta?.ShareUniqueUserViewCount ?? 0;

        if (meta is null)
        {
            Response.StatusCode = StatusCodes.Status404NotFound;
            ViewData["NoIndex"] = true;
            return View();
        }

        // Unlisted link-only shares keep noindex to avoid search-engine scraping while social crawlers still parse og:* tags
        if (!meta.IsListedInGallery)
        {
            ViewData["NoIndex"] = true;
        }

        string safeToken = Uri.EscapeDataString(shareToken.Trim());
        ViewData["OgTitle"] = meta.Title;
        ViewData["OgDescription"] = BuildShareOgDescription(meta);
        ViewData["OgUrl"] = $"{publicBaseUrl}/share/{safeToken}";
        ViewData["OgImage"] = $"{publicBaseUrl}/og-share.png?v=1.2.0";
        return View();
    }

    private static string BuildShareOgDescription(PublicSharePageMetaDto meta)
    {
        string stats = $"作者：{meta.AuthorDisplayName} · {meta.NodeCount} 節點 / {meta.EdgeCount} 連線";
        string rawDesc = (meta.Description ?? string.Empty).Replace('\r', ' ').Replace('\n', ' ').Trim();
        if (string.IsNullOrEmpty(rawDesc))
        {
            return $"於圖網 NodeMind 檢視「{meta.Title}」— {stats}";
        }
        if (rawDesc.Length > 120)
        {
            rawDesc = rawDesc[..120].TrimEnd() + "…";
        }
        return $"{rawDesc} · {stats}";
    }

    [HttpGet("/terms")]
    [AllowAnonymous]
    public IActionResult Terms()
    {
        return View(_legalOptions);
    }

    [HttpGet("/privacy")]
    [AllowAnonymous]
    public IActionResult Privacy()
    {
        return View(_legalOptions);
    }

    [Route("/Home/Error")]
    [AllowAnonymous]
    [IgnoreAntiforgeryToken]
    [ResponseCache(Duration = 0, Location = ResponseCacheLocation.None, NoStore = true)]
    public IActionResult Error()
    {
        if (Request.Path.StartsWithSegments("/api"))
        {
            return StatusCode(StatusCodes.Status500InternalServerError, new { errorCode = "INTERNAL_SERVER_ERROR" });
        }

        Response.StatusCode = StatusCodes.Status500InternalServerError;
        return Content("An unexpected error occurred. Please try again later.", "text/plain; charset=utf-8");
    }
}
