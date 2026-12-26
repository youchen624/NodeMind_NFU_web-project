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
    private readonly IMemoryCache _cache;
    private readonly ILogger<HomeController> _logger;

    public HomeController(
        NodeMindDbContext db,
        DiagramService diagramService,
        IOptions<LegalOptions> legalOptions,
        IMemoryCache cache,
        ILogger<HomeController> logger)
    {
        _db = db;
        _diagramService = diagramService;
        _legalOptions = legalOptions.Value;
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
        var diagram = await _diagramService.GetPublicByShareTokenAsync(shareToken);
        ViewData["ShareToken"] = shareToken;
        ViewData["ShareFound"] = diagram is not null;
        ViewData["DiagramTitle"] = diagram?.Title ?? "NodeMind";
        ViewData["DiagramId"] = diagram?.Id.ToString() ?? string.Empty;
        ViewData["IsListedInGallery"] = diagram?.IsListedInGallery ?? false;
        ViewData["AllowPublicDownload"] = diagram?.AllowPublicDownload ?? false;
        ViewData["AuthorDisplayName"] = diagram?.AuthorDisplayName ?? string.Empty;
        ViewData["AuthorSlug"] = diagram?.AuthorSlug ?? string.Empty;
        ViewData["AuthorAvatarUrl"] = diagram?.AuthorAvatarUrl ?? string.Empty;
        return View();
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
