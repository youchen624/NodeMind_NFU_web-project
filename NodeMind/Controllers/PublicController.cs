using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using NodeMind.Data;
using NodeMind.Models.Dtos;
using NodeMind.Models.Entities;
using NodeMind.Security;
using NodeMind.Services;

namespace NodeMind.Controllers;

[ApiController]
[Route("api/public")]
public class PublicController : ControllerBase
{
    private static readonly string[] CrawlerTokens =
    {
        "bot", "crawler", "spider", "slurp", "discordbot", "line-poker", "line/",
        "facebookexternalhit", "facebot", "twitterbot", "slackbot", "telegrambot",
        "whatsapp", "linkedinbot", "pinterest", "embedly", "quora link preview",
        "bingpreview", "preview", "curl/", "wget/", "python-requests", "python-urllib",
        "httpx", "aiohttp", "go-http-client", "java/", "headlesschrome", "lighthouse"
    };

    private static readonly TimeSpan ShareViewCooldown = TimeSpan.FromMinutes(5);

    private readonly NodeMindDbContext _db;
    private readonly DiagramService _diagramService;
    private readonly ImageValidationService _imageService;
    private readonly IMemoryCache _cache;

    public PublicController(
        NodeMindDbContext db,
        DiagramService diagramService,
        ImageValidationService imageService,
        IMemoryCache cache)
    {
        _db = db;
        _diagramService = diagramService;
        _imageService = imageService;
        _cache = cache;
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

    [HttpPost("share/{shareToken}/view")]
    [AllowAnonymous]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("share")]
    public async Task<IActionResult> RecordShareView(string shareToken)
    {
        if (string.IsNullOrWhiteSpace(shareToken))
        {
            return NotFound(new { errorCode = "SHARE_NOT_FOUND" });
        }

        string trimmedToken = shareToken.Trim();
        var diagram = await _db.Diagrams.AsNoTracking()
            .Where(d => d.IsPublic && d.ShareToken == trimmedToken)
            .Select(d => new
            {
                d.Id,
                d.OwnerId,
                d.ShareViewCount,
                d.ShareUniqueUserViewCount
            })
            .FirstOrDefaultAsync();

        if (diagram is null)
        {
            return NotFound(new { errorCode = "SHARE_NOT_FOUND" });
        }

        string ua = Request.Headers.UserAgent.ToString();
        if (IsLikelyCrawler(ua))
        {
            return Ok(new
            {
                shareViewCount = diagram.ShareViewCount,
                shareUniqueUserViewCount = diagram.ShareUniqueUserViewCount,
                counted = false
            });
        }

        Guid? currentUserId = TryGetUserId();

        // Owner self-views do not inflate total or unique user counts
        if (currentUserId.HasValue && currentUserId.Value == diagram.OwnerId)
        {
            return Ok(new
            {
                shareViewCount = diagram.ShareViewCount,
                shareUniqueUserViewCount = diagram.ShareUniqueUserViewCount,
                counted = false
            });
        }

        string cooldownKey;
        if (currentUserId.HasValue)
        {
            cooldownKey = $"NodeMind:ShareView:U:{diagram.Id:N}:{currentUserId.Value:N}";
        }
        else
        {
            string remoteIp = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            string anonSig = ComputeShortHash($"{remoteIp}|{ua}");
            cooldownKey = $"NodeMind:ShareView:A:{diagram.Id:N}:{anonSig}";
        }

        bool isCoolingDown = _cache.TryGetValue(cooldownKey, out _);
        bool counted = false;

        if (!isCoolingDown)
        {
            _cache.Set(cooldownKey, true, ShareViewCooldown);

            await _db.Diagrams
                .Where(d => d.Id == diagram.Id && d.IsPublic && d.ShareToken == trimmedToken)
                .ExecuteUpdateAsync(s => s.SetProperty(d => d.ShareViewCount, d => d.ShareViewCount + 1));
            counted = true;
        }

        // Track authenticated non-owner unique account views atomically
        if (currentUserId.HasValue)
        {
            Guid viewerUserId = currentUserId.Value;
            DateTime nowUtc = DateTime.UtcNow;

            if (counted)
            {
                int updated = await _db.DiagramShareViews
                    .Where(v => v.DiagramId == diagram.Id && v.UserId == viewerUserId)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(v => v.LastViewedAt, nowUtc)
                        .SetProperty(v => v.ViewCount, v => v.ViewCount + 1));

                if (updated == 0)
                {
                    await TryInsertUniqueShareViewAsync(diagram.Id, viewerUserId, nowUtc);
                }
            }
            else
            {
                bool alreadyRecorded = await _db.DiagramShareViews.AsNoTracking()
                    .AnyAsync(v => v.DiagramId == diagram.Id && v.UserId == viewerUserId);
                if (!alreadyRecorded)
                {
                    await TryInsertUniqueShareViewAsync(diagram.Id, viewerUserId, nowUtc);
                }
            }
        }

        var latest = await _db.Diagrams.AsNoTracking()
            .Where(d => d.Id == diagram.Id)
            .Select(d => new { d.ShareViewCount, d.ShareUniqueUserViewCount })
            .FirstOrDefaultAsync();

        return Ok(new
        {
            shareViewCount = latest?.ShareViewCount ?? diagram.ShareViewCount,
            shareUniqueUserViewCount = latest?.ShareUniqueUserViewCount ?? diagram.ShareUniqueUserViewCount,
            counted
        });
    }

    private async Task TryInsertUniqueShareViewAsync(Guid diagramId, Guid viewerUserId, DateTime nowUtc)
    {
        try
        {
            _db.DiagramShareViews.Add(new DiagramShareView
            {
                DiagramId = diagramId,
                UserId = viewerUserId,
                FirstViewedAt = nowUtc,
                LastViewedAt = nowUtc,
                ViewCount = 1
            });
            await _db.SaveChangesAsync();

            await _db.Diagrams
                .Where(d => d.Id == diagramId)
                .ExecuteUpdateAsync(s => s.SetProperty(d => d.ShareUniqueUserViewCount, d => d.ShareUniqueUserViewCount + 1));
        }
        catch (DbUpdateException)
        {
            // Concurrent duplicate (DiagramId, UserId) insert: safely ignore without 500 or double-counting
            _db.ChangeTracker.Clear();
        }
    }

    private static bool IsLikelyCrawler(string userAgent)
    {
        if (string.IsNullOrWhiteSpace(userAgent))
        {
            return true;
        }
        foreach (string token in CrawlerTokens)
        {
            if (userAgent.Contains(token, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }
        return false;
    }

    private static string ComputeShortHash(string input)
    {
        byte[] bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(bytes.AsSpan(0, 12));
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
