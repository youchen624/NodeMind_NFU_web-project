using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using NodeMind.Data;
using NodeMind.Models.Dtos;
using NodeMind.Services;

namespace NodeMind.Controllers;

[ApiController]
[Authorize]
[Route("api/diagrams")]
public class DiagramsController : ControllerBase
{
    private readonly NodeMindDbContext _db;
    private readonly DiagramService _diagramService;

    public DiagramsController(NodeMindDbContext db, DiagramService diagramService)
    {
        _db = db;
        _diagramService = diagramService;
    }

    [HttpGet]
    public async Task<IActionResult> List()
    {
        Guid userId = GetUserId();
        var items = await _diagramService.ListForUserAsync(userId);
        return Ok(items);
    }

    [HttpPost]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> Create([FromBody] CreateDiagramRequest request)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new { errorCode = "VALIDATION_FAILED" });
        }

        Guid userId = GetUserId();
        var detail = await _diagramService.CreateDiagramAsync(userId, request.Title, request.Description, request.GridStyle, request.GridSize);
        return CreatedAtAction(nameof(GetById), new { id = detail.Id }, detail);
    }

    [HttpGet("{id:guid}/thumbnail")]
    public async Task<IActionResult> GetThumbnail(Guid id)
    {
        Guid userId = GetUserId();
        string? role = await _diagramService.GetUserRoleAsync(id, userId);
        if (role is null)
        {
            return Forbid();
        }

        var thumb = await _diagramService.GetThumbnailAsync(id);
        return thumb is null ? NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" }) : Ok(thumb);
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> GetById(Guid id)
    {
        Guid userId = GetUserId();
        string? role = await _diagramService.GetUserRoleAsync(id, userId);
        if (role is null)
        {
            return Forbid();
        }

        var detail = await _diagramService.GetDetailAsync(id, role);
        return detail is null ? NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" }) : Ok(detail);
    }

    [HttpPut("{id:guid}/meta")]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> UpdateMeta(Guid id, [FromBody] UpdateDiagramMetaRequest request)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(new { errorCode = "VALIDATION_FAILED" });
        }

        Guid userId = GetUserId();
        string? role = await _diagramService.GetUserRoleAsync(id, userId);
        if (role is not ("owner" or "editor"))
        {
            return Forbid();
        }

        var diagram = await _db.Diagrams.FirstOrDefaultAsync(d => d.Id == id);
        if (diagram is null)
        {
            return NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" });
        }

        diagram.Title = request.Title.Trim();
        diagram.Description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        diagram.BackgroundColor = DiagramService.SanitizeColorOrNull(request.BackgroundColor);
        diagram.GridEnabled = request.GridEnabled;
        diagram.GridSnapEnabled = request.GridSnapEnabled;
        diagram.GridSize = Math.Clamp(request.GridSize, 8, 100);
        diagram.GridStyle = request.GridStyle is "lines" ? "lines" : "dots";
        diagram.DefaultEdgeCurve = request.DefaultEdgeCurve is "straight" or "orthogonal" ? request.DefaultEdgeCurve : "bezier";
        diagram.DefaultEdgeLineStyle = request.DefaultEdgeLineStyle is "dashed" or "dotted" ? request.DefaultEdgeLineStyle : "solid";
        diagram.DefaultEdgeArrowType = request.DefaultEdgeArrowType is "none" or "backward" or "both" ? request.DefaultEdgeArrowType : "forward";

        if (role == "owner" && request.AllowPublicDownload.HasValue)
        {
            diagram.AllowPublicDownload = request.AllowPublicDownload.Value;
        }

        diagram.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        var detail = await _diagramService.GetDetailAsync(id, role);
        return Ok(detail);
    }

    [HttpPut("{id:guid}/snapshot")]
    [ValidateAntiForgeryToken]
    [RequestSizeLimit(5 * 1024 * 1024)]
    public async Task<IActionResult> SaveSnapshot(Guid id, [FromBody] SaveDiagramSnapshotRequest request)
    {
        Guid userId = GetUserId();
        string? role = await _diagramService.GetUserRoleAsync(id, userId);
        if (role is not ("owner" or "editor"))
        {
            return Forbid();
        }

        var result = await _diagramService.SaveSnapshotAsync(id, role, request);
        if (!result.Ok)
        {
            if (result.ErrorCode == "REVISION_CONFLICT")
            {
                return Conflict(new
                {
                    errorCode = "REVISION_CONFLICT",
                    serverRevision = result.CurrentRevision
                });
            }

            if (result.ErrorCode == "DIAGRAM_NOT_FOUND")
            {
                return NotFound(new { errorCode = result.ErrorCode });
            }

            return BadRequest(new { errorCode = result.ErrorCode });
        }

        return Ok(result.Diagram);
    }

    [HttpPost("{id:guid}/duplicate")]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> Duplicate(Guid id, [FromQuery] string? suffix = null)
    {
        Guid userId = GetUserId();
        string? role = await _diagramService.GetUserRoleAsync(id, userId);
        if (role is null)
        {
            return Forbid();
        }

        string cleanSuffix = string.IsNullOrWhiteSpace(suffix) ? "(Copy)" : suffix.Trim();
        var duplicated = await _diagramService.DuplicateDiagramAsync(id, userId, cleanSuffix);
        return duplicated is null ? NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" }) : Ok(duplicated);
    }

    [HttpDelete("{id:guid}")]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> Delete(Guid id)
    {
        Guid userId = GetUserId();
        string? role = await _diagramService.GetUserRoleAsync(id, userId);
        if (role != "owner")
        {
            return Forbid();
        }

        bool deleted = await _diagramService.DeleteDiagramAsync(id);
        return deleted ? Ok(new { ok = true }) : NotFound(new { errorCode = "DIAGRAM_NOT_FOUND" });
    }

    [HttpPost("import")]
    [ValidateAntiForgeryToken]
    [EnableRateLimiting("write")]
    [RequestSizeLimit(5 * 1024 * 1024)]
    public async Task<IActionResult> Import([FromBody] ImportDiagramRequest request)
    {
        Guid userId = GetUserId();
        var result = await _diagramService.ImportDiagramAsync(userId, request);
        if (!result.Ok)
        {
            return BadRequest(new { errorCode = result.ErrorCode });
        }

        return Ok(result.Diagram);
    }

    private Guid GetUserId()
    {
        return Guid.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);
    }
}
