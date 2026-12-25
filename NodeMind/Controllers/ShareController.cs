using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using NodeMind.Services;

namespace NodeMind.Controllers;

[ApiController]
[AllowAnonymous]
[EnableRateLimiting("share")]
[Route("api/share")]
public class ShareController : ControllerBase
{
    private readonly DiagramService _diagramService;

    public ShareController(DiagramService diagramService)
    {
        _diagramService = diagramService;
    }

    [HttpGet("{shareToken}")]
    public async Task<IActionResult> GetPublicDiagram(string shareToken)
    {
        var diagram = await _diagramService.GetPublicByShareTokenAsync(shareToken);
        if (diagram is null)
        {
            return NotFound(new { errorCode = "SHARE_NOT_FOUND" });
        }

        return Ok(diagram);
    }
}
