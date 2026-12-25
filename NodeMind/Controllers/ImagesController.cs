using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using NodeMind.Security;
using NodeMind.Services;

namespace NodeMind.Controllers;

[ApiController]
[Route("api/diagrams/{diagramId:guid}/images")]
public class ImagesController : ControllerBase
{
    private readonly DiagramService _diagramService;
    private readonly ImageValidationService _imageService;

    public ImagesController(DiagramService diagramService, ImageValidationService imageService)
    {
        _diagramService = diagramService;
        _imageService = imageService;
    }

    [HttpPost]
    [Authorize]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("write")]
    [RequestSizeLimit(12 * 1024 * 1024)]
    public async Task<IActionResult> Upload(Guid diagramId, IFormFile file, CancellationToken cancellationToken)
    {
        Guid userId = Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
        string? role = await _diagramService.GetUserRoleAsync(diagramId, userId);
        if (role is not ("owner" or "editor"))
        {
            return Forbid();
        }

        var result = await _imageService.SaveValidatedImageAsync(diagramId, file, cancellationToken);
        if (!result.Ok)
        {
            return BadRequest(new { errorCode = result.ErrorCode });
        }

        return Ok(new
        {
            fileName = result.SavedFileName,
            contentType = result.ContentType,
            url = $"/api/diagrams/{diagramId}/images/{result.SavedFileName}"
        });
    }

    [HttpGet("{fileName}")]
    [AllowAnonymous]
    public async Task<IActionResult> GetImage(Guid diagramId, string fileName, [FromQuery] string? shareToken = null)
    {
        Guid? userId = TryGetUserId();
        string? role = userId.HasValue ? await _diagramService.GetUserRoleAsync(diagramId, userId.Value) : null;
        bool isEditorOrOwner = role is "owner" or "editor";

        if (!isEditorOrOwner && !await _diagramService.CanViewDiagramAsync(diagramId, userId, shareToken))
        {
            return Forbid();
        }

        // Non-editors (viewers & anonymous public guests) may only fetch images explicitly referenced by this diagram's nodes
        if (!isEditorOrOwner && !await _diagramService.IsImageReferencedInDiagramAsync(diagramId, fileName))
        {
            return NotFound();
        }

        var resolved = _imageService.ResolveImageFile(diagramId, fileName);
        if (!resolved.Ok || resolved.FullPath is null || resolved.ContentType is null)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "private, max-age=3600";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return PhysicalFile(resolved.FullPath, resolved.ContentType);
    }

    [HttpGet("{fileName}/data-uri")]
    [AllowAnonymous]
    public async Task<IActionResult> GetImageDataUri(Guid diagramId, string fileName, [FromQuery] string? shareToken = null)
    {
        Guid? userId = TryGetUserId();
        string? role = userId.HasValue ? await _diagramService.GetUserRoleAsync(diagramId, userId.Value) : null;
        bool isEditorOrOwner = role is "owner" or "editor";

        if (!isEditorOrOwner && !await _diagramService.CanViewDiagramAsync(diagramId, userId, shareToken, requirePublicDownload: true))
        {
            return Forbid();
        }

        if (!isEditorOrOwner && !await _diagramService.IsImageReferencedInDiagramAsync(diagramId, fileName))
        {
            return NotFound(new { errorCode = "IMAGE_NOT_FOUND" });
        }

        var resolved = _imageService.ResolveImageFile(diagramId, fileName);
        if (!resolved.Ok || resolved.FullPath is null || resolved.ContentType is null)
        {
            return NotFound(new { errorCode = "IMAGE_NOT_FOUND" });
        }

        byte[] bytes = await System.IO.File.ReadAllBytesAsync(resolved.FullPath);
        string dataUri = $"data:{resolved.ContentType};base64,{Convert.ToBase64String(bytes)}";
        return Ok(new { dataUri });
    }

    private Guid? TryGetUserId()
    {
        string? raw = User.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(raw, out Guid id) ? id : null;
    }
}
