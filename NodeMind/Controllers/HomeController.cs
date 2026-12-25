using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using NodeMind.Options;
using NodeMind.Services;

namespace NodeMind.Controllers;

public class HomeController : Controller
{
    private readonly DiagramService _diagramService;
    private readonly LegalOptions _legalOptions;

    public HomeController(DiagramService diagramService, IOptions<LegalOptions> legalOptions)
    {
        _diagramService = diagramService;
        _legalOptions = legalOptions.Value;
    }

    [HttpGet("/")]
    [AllowAnonymous]
    public IActionResult Landing([FromQuery] Guid? diagramId = null)
    {
        if (diagramId.HasValue)
        {
            return Redirect($"/editor?diagramId={diagramId.Value}");
        }
        return View("Landing");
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
