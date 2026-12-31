using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using NodeMind.Data;
using NodeMind.Models.Dtos;
using NodeMind.Models.Entities;
using NodeMind.Security;
using NodeMind.Services;

namespace NodeMind.Controllers;

[ApiController]
[Authorize]
[Route("api/diagrams/{diagramId:guid}")]
public class PermissionsController : ControllerBase
{
    private readonly NodeMindDbContext _db;
    private readonly DiagramService _diagramService;
    private readonly SessionTokenService _tokenService;

    public PermissionsController(
        NodeMindDbContext db,
        DiagramService diagramService,
        SessionTokenService tokenService)
    {
        _db = db;
        _diagramService = diagramService;
        _tokenService = tokenService;
    }

    [HttpGet("permissions")]
    public async Task<IActionResult> GetPermissions(Guid diagramId)
    {
        Guid userId = GetUserId();
        if (await _diagramService.GetUserRoleAsync(diagramId, userId) != "owner")
        {
            return Forbid();
        }

        var diagram = await _db.Diagrams.AsNoTracking()
            .Include(d => d.Permissions)
            .ThenInclude(p => p.User)
            .FirstOrDefaultAsync(d => d.Id == diagramId);

        if (diagram is null)
        {
            return NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" });
        }

        return Ok(new DiagramPermissionsSummaryDto
        {
            DiagramId = diagram.Id,
            IsPublic = diagram.IsPublic,
            IsListedInGallery = diagram.IsListedInGallery,
            PublishedAt = diagram.PublishedAt,
            ShareToken = diagram.ShareToken,
            AllowPublicDownload = diagram.AllowPublicDownload,
            ShareViewCount = diagram.ShareViewCount,
            ShareUniqueUserViewCount = diagram.ShareUniqueUserViewCount,
            Permissions = diagram.Permissions
                .OrderBy(p => p.CreatedAt)
                .Select(p => new PermissionEntryDto
                {
                    Id = p.Id,
                    UserId = p.UserId,
                    Username = p.User.Username,
                    Email = p.User.Email,
                    Role = p.Role,
                    CreatedAt = p.CreatedAt
                }).ToList()
        });
    }

    [HttpPost("permissions")]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("write")]
    public async Task<IActionResult> UpsertPermission(Guid diagramId, [FromBody] UpsertPermissionRequest request)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new { errorCode = "VALIDATION_FAILED" });
        }

        Guid currentUserId = GetUserId();
        if (await _diagramService.GetUserRoleAsync(diagramId, currentUserId) != "owner")
        {
            return Forbid();
        }

        string role = request.Role.Trim().ToLowerInvariant();
        if (role is not ("viewer" or "editor"))
        {
            return BadRequest(new { errorCode = "PERMISSION_INVALID_ROLE" });
        }

        string identifier = request.Identifier.Trim();
        string lowerIdentifier = identifier.ToLowerInvariant();
        var targetUser = await _db.Users.FirstOrDefaultAsync(u =>
            u.Username == identifier || u.Email == lowerIdentifier);

        if (targetUser is null)
        {
            return NotFound(new { errorCode = "USER_NOT_FOUND" });
        }

        if (targetUser.Id == currentUserId)
        {
            return BadRequest(new { errorCode = "PERMISSION_CANNOT_GRANT_OWNER" });
        }

        var existing = await _db.DiagramPermissions
            .FirstOrDefaultAsync(p => p.DiagramId == diagramId && p.UserId == targetUser.Id);

        if (existing is not null)
        {
            existing.Role = role;
            existing.GrantedByUserId = currentUserId;
        }
        else
        {
            existing = new DiagramPermission
            {
                DiagramId = diagramId,
                UserId = targetUser.Id,
                Role = role,
                GrantedByUserId = currentUserId,
                CreatedAt = DateTime.UtcNow
            };
            _db.DiagramPermissions.Add(existing);
        }

        await _db.SaveChangesAsync();

        return Ok(new PermissionEntryDto
        {
            Id = existing.Id,
            UserId = targetUser.Id,
            Username = targetUser.Username,
            Email = targetUser.Email,
            Role = existing.Role,
            CreatedAt = existing.CreatedAt
        });
    }

    [HttpDelete("permissions/{targetUserId:guid}")]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> RemovePermission(Guid diagramId, Guid targetUserId)
    {
        Guid currentUserId = GetUserId();
        if (await _diagramService.GetUserRoleAsync(diagramId, currentUserId) != "owner")
        {
            return Forbid();
        }

        var existing = await _db.DiagramPermissions
            .FirstOrDefaultAsync(p => p.DiagramId == diagramId && p.UserId == targetUserId);

        if (existing is null)
        {
            return NotFound(new { errorCode = "PERMISSION_NOT_FOUND" });
        }

        _db.DiagramPermissions.Remove(existing);
        await _db.SaveChangesAsync();
        return Ok(new { ok = true });
    }

    [HttpPut("share")]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> UpdateShare(Guid diagramId, [FromBody] UpdateShareSettingsRequest request)
    {
        Guid currentUserId = GetUserId();
        if (await _diagramService.GetUserRoleAsync(diagramId, currentUserId) != "owner")
        {
            return Forbid();
        }

        var diagram = await _db.Diagrams.FirstOrDefaultAsync(d => d.Id == diagramId);
        if (diagram is null)
        {
            return NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" });
        }

        // Bidirectional 2-tier public sync rules:
        // 1) Enabling gallery showcase automatically enables read-only link & generates token if missing
        // 2) Disabling read-only link forces gallery showcase off
        bool isPublic = request.IsPublic;
        bool isListed = request.IsListedInGallery;

        if (isListed && !isPublic)
        {
            isPublic = true;
        }
        if (!isPublic)
        {
            isListed = false;
        }

        bool wasListed = diagram.IsListedInGallery;
        diagram.IsPublic = isPublic;
        diagram.IsListedInGallery = isListed;
        diagram.AllowPublicDownload = request.AllowPublicDownload;

        if (isListed && (!wasListed || diagram.PublishedAt is null))
        {
            diagram.PublishedAt = DateTimeOffset.UtcNow;
        }
        else if (!isListed)
        {
            diagram.PublishedAt = null;
        }

        if ((diagram.IsPublic && string.IsNullOrEmpty(diagram.ShareToken)) || request.RegenerateToken)
        {
            diagram.ShareToken = _tokenService.GenerateRandomToken(24);
        }

        diagram.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        return Ok(new
        {
            isPublic = diagram.IsPublic,
            isListedInGallery = diagram.IsListedInGallery,
            publishedAt = diagram.PublishedAt,
            shareToken = diagram.ShareToken,
            allowPublicDownload = diagram.AllowPublicDownload
        });
    }

    private Guid GetUserId() => Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
}
