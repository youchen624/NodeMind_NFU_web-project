using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NodeMind.Services;

namespace NodeMind.Controllers;

public class HomeController : Controller
{
    private readonly DiagramService _diagramService;

    public HomeController(DiagramService diagramService)
    {
        _diagramService = diagramService;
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
}
