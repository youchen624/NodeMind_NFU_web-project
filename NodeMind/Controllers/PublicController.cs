using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using NodeMind.Data;
using NodeMind.Models.Dtos;
using NodeMind.Security;
using NodeMind.Services;

namespace NodeMind.Controllers;

[ApiController]
[Route("api/public")]
public class PublicController : ControllerBase
{
    private readonly NodeMindDbContext _db;
    private readonly DiagramService _diagramService;
    private readonly ImageValidationService _imageService;

    public PublicController(
        NodeMindDbContext db,
        DiagramService diagramService,
        ImageValidationService imageService)
    {
        _db = db;
        _diagramService = diagramService;
        _imageService = imageService;
    }

    [HttpGet("diagrams")]
    [AllowAnonymous]
    [EnableRateLimiting("share")]
    public async Task<IActionResult> ListGalleryDiagrams(
        [FromQuery] string? q = null,
        [FromQuery] string? sort = "published",
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 12)
    {
        Guid? currentUserId = TryGetUserId();
        var result = await _diagramService.GetPublicGalleryAsync(q, sort, page, pageSize, currentUserId);
        return Ok(result);
    }

    [HttpGet("diagrams/{id:guid}/thumbnail")]
    [AllowAnonymous]
    [EnableRateLimiting("share")]
    public async Task<IActionResult> GetPublicThumbnail(Guid id)
    {
        bool isListed = await _db.Diagrams.AsNoTracking()
            .AnyAsync(d => d.Id == id && d.IsPublic && d.IsListedInGallery);
        if (!isListed)
        {
            return NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" });
        }

        var thumb = await _diagramService.GetThumbnailAsync(id);
        if (thumb is null)
        {
            return NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" });
        }

        return Ok(thumb);
    }

    [HttpPost("diagrams/{id:guid}/fork")]
    [Authorize]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("write")]
    public async Task<IActionResult> ForkPublicDiagram(Guid id, [FromQuery] string? copySuffix = null)
    {
        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        string suffix = string.IsNullOrWhiteSpace(copySuffix) ? "(副本)" : copySuffix.Trim();
        if (suffix.Length > 20)
        {
            suffix = suffix[..20];
        }

        var forked = await _diagramService.ForkGalleryDiagramAsync(id, userId, suffix);
        if (forked is null)
        {
            return NotFound(new { errorCode = "GALLERY_DIAGRAM_NOT_FOUND" });
        }

        return Created($"/api/diagrams/{forked.Id}", forked);
    }

    [HttpPost("diagrams/{id:guid}/unlist")]
    [Authorize]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("write")]
    public async Task<IActionResult> UnlistOwnDiagram(Guid id)
    {
        if (!TryGetUserId(out Guid userId))
        {
            return Unauthorized();
        }

        var diagram = await _db.Diagrams.FirstOrDefaultAsync(d => d.Id == id);
        if (diagram is null)
        {
            return NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" });
        }

        if (diagram.OwnerId != userId)
        {
            return Forbid();
        }

        diagram.IsListedInGallery = false;
        diagram.PublishedAt = null;
        diagram.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        return Ok(new { ok = true, id = diagram.Id, isListedInGallery = false });
    }

    [HttpGet("users/{slug}")]
    [AllowAnonymous]
    [EnableRateLimiting("share")]
    public async Task<IActionResult> GetPublicProfile(
        string slug,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 12)
    {
        if (string.IsNullOrWhiteSpace(slug))
        {
            return NotFound(new { errorCode = "PROFILE_NOT_FOUND" });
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
            return NotFound(new { errorCode = "PROFILE_NOT_FOUND" });
        }

        Guid? currentUserId = TryGetUserId();
        var diagrams = await _diagramService.GetPublicGalleryAsync(
            query: null,
            sort: "published",
            page: page,
            pageSize: pageSize,
            currentUserId: currentUserId,
            filterOwnerId: user.Id);

        var profile = new PublicProfileResponseDto
        {
            DisplayName = DiagramService.BuildPublicDisplayName(user.DisplayName, user.Username),
            Slug = user.PublicProfileSlug,
            Bio = user.Bio,
            AvatarUrl = DiagramService.BuildPublicAvatarUrl(user.PublicProfileSlug, user.AvatarFileName, user.GooglePictureUrl),
            PublishedDiagramCount = diagrams.TotalCount
        };

        return Ok(new { profile, diagrams });
    }

    [HttpGet("users/{slug}/avatar")]
    [AllowAnonymous]
    [EnableRateLimiting("share")]
    public async Task<IActionResult> GetPublicUserAvatar(string slug)
    {
        if (string.IsNullOrWhiteSpace(slug))
        {
            return NotFound();
        }

        string trimmedSlug = slug.Trim();
        var user = await _db.Users.AsNoTracking()
            .Where(u => u.PublicProfileSlug == trimmedSlug)
            .Select(u => new { u.Id, u.AvatarFileName })
            .FirstOrDefaultAsync();

        if (user is null || string.IsNullOrWhiteSpace(user.AvatarFileName))
        {
            return NotFound();
        }

        var resolved = _imageService.ResolveAvatarFile(user.Id, user.AvatarFileName);
        if (!resolved.Ok || resolved.FullPath is null || resolved.ContentType is null)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "public, max-age=3600";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return PhysicalFile(resolved.FullPath, resolved.ContentType);
    }

    private Guid? TryGetUserId()
    {
        string? raw = User.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(raw, out Guid id) ? id : null;
    }

    private bool TryGetUserId(out Guid userId)
    {
        string? raw = User.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(raw, out userId);
    }
}
