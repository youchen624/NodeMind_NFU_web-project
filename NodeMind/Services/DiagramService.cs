using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NodeMind.Data;
using NodeMind.Models.Dtos;
using NodeMind.Models.Entities;
using NodeMind.Security;

namespace NodeMind.Services;

public class DiagramService
{
    private static readonly HashSet<string> AllowedNodeTypes = new(StringComparer.OrdinalIgnoreCase)
        { "node", "container", "image", "sticky" };

    private static readonly HashSet<string> AllowedShapes = new(StringComparer.OrdinalIgnoreCase)
        { "rect", "rounded", "ellipse", "diamond", "pill", "container" };

    private static readonly HashSet<string> AllowedImageSources = new(StringComparer.OrdinalIgnoreCase)
        { "none", "upload", "url" };

    private static readonly HashSet<string> AllowedImageFits = new(StringComparer.OrdinalIgnoreCase)
        { "contain", "cover" };

    private static readonly HashSet<string> AllowedBorderStyles = new(StringComparer.OrdinalIgnoreCase)
        { "solid", "dashed", "dotted", "none" };

    private static readonly HashSet<string> AllowedAnchorModes = new(StringComparer.OrdinalIgnoreCase)
        { "auto", "top", "right", "bottom", "left", "custom" };

    private static readonly HashSet<string> AllowedArrowTypes = new(StringComparer.OrdinalIgnoreCase)
        { "none", "forward", "backward", "both" };

    private static readonly HashSet<string> AllowedCurveTypes = new(StringComparer.OrdinalIgnoreCase)
        { "straight", "bezier", "orthogonal" };

    private static readonly HashSet<string> AllowedLineStyles = new(StringComparer.OrdinalIgnoreCase)
        { "solid", "dashed", "dotted" };

    private static readonly HashSet<string> AllowedGridStyles = new(StringComparer.OrdinalIgnoreCase)
        { "dots", "lines" };

    private static readonly System.Text.RegularExpressions.Regex SafeHexColorRegex =
        new(@"^#[0-9a-fA-F]{3,8}$", System.Text.RegularExpressions.RegexOptions.Compiled);

    private static readonly System.Text.RegularExpressions.Regex SafeRgbColorRegex =
        new(@"^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$",
            System.Text.RegularExpressions.RegexOptions.Compiled | System.Text.RegularExpressions.RegexOptions.IgnoreCase);

    private const int MaxNodesPerDiagram = 2000;
    private const int MaxEdgesPerDiagram = 5000;
    private const int MaxNestingDepth = 256;
    private const int MaxNodeContentLength = 65536;
    private const int MaxWaypointsPerEdge = 100;
    private const int MaxWaypointsJsonLength = 16384;

    private readonly NodeMindDbContext _db;
    private readonly ImageValidationService _imageService;

    public DiagramService(NodeMindDbContext db, ImageValidationService imageService)
    {
        _db = db;
        _imageService = imageService;
    }

    public async Task<string?> GetUserRoleAsync(Guid diagramId, Guid userId)
    {
        var diagram = await _db.Diagrams.AsNoTracking()
            .Where(d => d.Id == diagramId)
            .Select(d => new { d.OwnerId })
            .FirstOrDefaultAsync();

        if (diagram is null)
        {
            return null;
        }

        if (diagram.OwnerId == userId)
        {
            return "owner";
        }

        var perm = await _db.DiagramPermissions.AsNoTracking()
            .Where(p => p.DiagramId == diagramId && p.UserId == userId)
            .Select(p => p.Role)
            .FirstOrDefaultAsync();

        return perm;
    }

    public async Task<bool> CanViewDiagramAsync(Guid diagramId, Guid? userId, string? shareToken, bool requirePublicDownload = false)
    {
        if (userId.HasValue)
        {
            string? role = await GetUserRoleAsync(diagramId, userId.Value);
            if (role is not null)
            {
                return true;
            }
        }

        if (!string.IsNullOrWhiteSpace(shareToken))
        {
            return await _db.Diagrams.AsNoTracking()
                .AnyAsync(d => d.Id == diagramId &&
                               d.IsPublic &&
                               d.ShareToken == shareToken &&
                               (!requirePublicDownload || d.AllowPublicDownload));
        }

        // Gallery-listed diagrams are publicly viewable without requiring a shareToken query parameter
        return await _db.Diagrams.AsNoTracking()
            .AnyAsync(d => d.Id == diagramId &&
                           d.IsPublic &&
                           d.IsListedInGallery &&
                           (!requirePublicDownload || d.AllowPublicDownload));
    }

    public async Task<bool> IsImageReferencedInDiagramAsync(Guid diagramId, string fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName))
        {
            return false;
        }

        return await _db.DiagramNodes.AsNoTracking()
            .AnyAsync(n => n.DiagramId == diagramId &&
                           n.ImageSourceType == "upload" &&
                           n.ImageFileName == fileName);
    }

    public async Task<List<DiagramListItemDto>> ListForUserAsync(Guid userId)
    {
        var owned = await _db.Diagrams.AsNoTracking()
            .Where(d => d.OwnerId == userId)
            .OrderByDescending(d => d.UpdatedAt)
            .Select(d => new DiagramListItemDto
            {
                Id = d.Id,
                Title = d.Title,
                Description = d.Description,
                Role = "owner",
                OwnerUsername = d.Owner.Username,
                IsPublic = d.IsPublic,
                IsListedInGallery = d.IsListedInGallery,
                PublishedAt = d.PublishedAt,
                ShareToken = d.ShareToken,
                ShareViewCount = d.ShareViewCount,
                ShareUniqueUserViewCount = d.ShareUniqueUserViewCount,
                NodeCount = d.Nodes.Count(),
                EdgeCount = d.Edges.Count(),
                Revision = d.Revision,
                CreatedAt = d.CreatedAt,
                UpdatedAt = d.UpdatedAt
            })
            .ToListAsync();

        var shared = await _db.DiagramPermissions.AsNoTracking()
            .Where(p => p.UserId == userId && p.Diagram.OwnerId != userId)
            .OrderByDescending(p => p.Diagram.UpdatedAt)
            .Select(p => new DiagramListItemDto
            {
                Id = p.Diagram.Id,
                Title = p.Diagram.Title,
                Description = p.Diagram.Description,
                Role = p.Role,
                OwnerUsername = p.Diagram.Owner.Username,
                IsPublic = p.Diagram.IsPublic,
                IsListedInGallery = p.Diagram.IsListedInGallery,
                PublishedAt = p.Diagram.PublishedAt,
                ShareToken = null,
                ShareViewCount = p.Diagram.ShareViewCount,
                ShareUniqueUserViewCount = p.Diagram.ShareUniqueUserViewCount,
                NodeCount = p.Diagram.Nodes.Count(),
                EdgeCount = p.Diagram.Edges.Count(),
                Revision = p.Diagram.Revision,
                CreatedAt = p.Diagram.CreatedAt,
                UpdatedAt = p.Diagram.UpdatedAt
            })
            .ToListAsync();

        return owned.Concat(shared).ToList();
    }

    public async Task<DiagramThumbnailDto?> GetThumbnailAsync(Guid diagramId)
    {
        var meta = await _db.Diagrams.AsNoTracking()
            .Where(d => d.Id == diagramId)
            .Select(d => new { d.Id, d.BackgroundColor })
            .FirstOrDefaultAsync();

        if (meta is null)
        {
            return null;
        }

        var rootNodes = await _db.DiagramNodes.AsNoTracking()
            .Where(n => n.DiagramId == diagramId && n.ParentNodeId == null && n.NodeType != "sticky")
            .OrderBy(n => n.ZIndex)
            .ThenBy(n => n.CreatedAt)
            .Select(n => new ThumbnailNodeDto
            {
                Id = n.Id,
                NodeType = n.NodeType,
                Shape = n.Shape,
                Title = n.Title.Length > 40 ? n.Title.Substring(0, 40) : n.Title,
                PosX = n.PosX,
                PosY = n.PosY,
                Width = n.Width,
                Height = n.Height,
                ZIndex = n.ZIndex,
                FillColor = n.FillColor,
                BorderColor = n.BorderColor,
                TextColor = n.TextColor,
                BorderRadius = n.BorderRadius,
                FontSize = n.FontSize,
                IsCollapsed = n.IsCollapsed,
                IsChecked = n.IsChecked
            })
            .ToListAsync();

        var rootIds = rootNodes.Select(n => n.Id).ToHashSet();

        var rootEdges = rootIds.Count == 0
            ? new List<ThumbnailEdgeDto>()
            : await _db.DiagramEdges.AsNoTracking()
                .Where(e => e.DiagramId == diagramId && rootIds.Contains(e.SourceNodeId) && rootIds.Contains(e.TargetNodeId))
                .Select(e => new ThumbnailEdgeDto
                {
                    SourceNodeId = e.SourceNodeId,
                    TargetNodeId = e.TargetNodeId,
                    CurveType = e.CurveType,
                    Color = e.Color,
                    WaypointsJson = e.WaypointsJson
                })
                .ToListAsync();

        return new DiagramThumbnailDto
        {
            Id = meta.Id,
            BackgroundColor = meta.BackgroundColor,
            Nodes = rootNodes,
            Edges = rootEdges
        };
    }

    public async Task<DiagramDetailDto?> GetDetailAsync(Guid diagramId, string role)
    {
        var diagram = await _db.Diagrams.AsNoTracking()
            .AsSplitQuery()
            .Include(d => d.Owner)
            .Include(d => d.Nodes)
            .Include(d => d.Edges)
            .FirstOrDefaultAsync(d => d.Id == diagramId);

        if (diagram is null)
        {
            return null;
        }

        return MapToDetailDto(diagram, role);
    }

    public async Task<DiagramDetailDto?> GetPublicByShareTokenAsync(string shareToken)
    {
        if (string.IsNullOrWhiteSpace(shareToken))
        {
            return null;
        }

        var diagram = await _db.Diagrams.AsNoTracking()
            .AsSplitQuery()
            .Include(d => d.Owner)
            .Include(d => d.Nodes)
            .Include(d => d.Edges)
            .FirstOrDefaultAsync(d => d.IsPublic && d.ShareToken == shareToken);

        if (diagram is null)
        {
            return null;
        }

        return MapToDetailDto(diagram, "public");
    }

    public async Task<PublicSharePageMetaDto?> GetPublicShareMetaByTokenAsync(string shareToken)
    {
        if (string.IsNullOrWhiteSpace(shareToken))
        {
            return null;
        }

        var row = await _db.Diagrams.AsNoTracking()
            .Where(d => d.IsPublic && d.ShareToken == shareToken)
            .Select(d => new
            {
                d.Id,
                d.Title,
                d.Description,
                NodeCount = d.Nodes.Count(),
                EdgeCount = d.Edges.Count(),
                d.ShareViewCount,
                d.ShareUniqueUserViewCount,
                d.IsListedInGallery,
                d.AllowPublicDownload,
                OwnerDisplayName = d.Owner.DisplayName,
                OwnerUsername = d.Owner.Username,
                OwnerSlug = d.Owner.PublicProfileSlug,
                OwnerAvatarFileName = d.Owner.AvatarFileName,
                OwnerGooglePictureUrl = d.Owner.GooglePictureUrl
            })
            .FirstOrDefaultAsync();

        if (row is null)
        {
            return null;
        }

        string? slug = string.IsNullOrWhiteSpace(row.OwnerSlug) ? null : row.OwnerSlug;
        return new PublicSharePageMetaDto
        {
            Id = row.Id,
            Title = row.Title,
            Description = row.Description,
            NodeCount = row.NodeCount,
            EdgeCount = row.EdgeCount,
            ShareViewCount = row.ShareViewCount,
            ShareUniqueUserViewCount = row.ShareUniqueUserViewCount,
            IsListedInGallery = row.IsListedInGallery,
            AllowPublicDownload = row.AllowPublicDownload,
            AuthorDisplayName = BuildPublicDisplayName(row.OwnerDisplayName, row.OwnerUsername),
            AuthorSlug = slug,
            AuthorAvatarUrl = BuildPublicAvatarUrl(slug, row.OwnerAvatarFileName, row.OwnerGooglePictureUrl)
        };
    }

    public async Task<DiagramDetailDto> CreateDiagramAsync(
        Guid ownerId,
        string title,
        string? description,
        string? gridStyle = null,
        int? gridSize = null)
    {
        var now = DateTime.UtcNow;
        var diagram = new Diagram
        {
            Id = Guid.NewGuid(),
            OwnerId = ownerId,
            Title = title.Trim(),
            Description = string.IsNullOrWhiteSpace(description) ? null : description.Trim(),
            GridEnabled = true,
            GridSnapEnabled = true,
            GridSize = gridSize.HasValue ? Math.Clamp(gridSize.Value, 8, 100) : 20,
            GridStyle = NormalizeEnum(gridStyle, AllowedGridStyles, "dots"),
            DefaultEdgeCurve = "bezier",
            DefaultEdgeLineStyle = "solid",
            DefaultEdgeArrowType = "forward",
            ViewportX = 0,
            ViewportY = 0,
            ViewportZoom = 1.0,
            IsPublic = false,
            IsListedInGallery = false,
            PublishedAt = null,
            AllowPublicDownload = true,
            Revision = 1,
            CreatedAt = now,
            UpdatedAt = now
        };

        _db.Diagrams.Add(diagram);
        await _db.SaveChangesAsync();

        var owner = await _db.Users.AsNoTracking().FirstAsync(u => u.Id == ownerId);
        diagram.Owner = owner;
        return MapToDetailDto(diagram, "owner");
    }

    public async Task<(bool Ok, string? ErrorCode, int? CurrentRevision, DiagramDetailDto? Diagram)> SaveSnapshotAsync(
        Guid diagramId, string role, SaveDiagramSnapshotRequest request)
    {
        var validation = ValidateGraph(request.Nodes, request.Edges);
        if (!validation.Ok)
        {
            return (false, validation.ErrorCode, null, null);
        }

        var normalizedWaypointsByEdge = validation.NormalizedWaypoints!;

        var strategy = _db.Database.CreateExecutionStrategy();
        var txResult = await strategy.ExecuteAsync<(bool Ok, string? ErrorCode, int? CurrentRevision)>(async () =>
        {
            await using var tx = await _db.Database.BeginTransactionAsync();

            var diagram = await _db.Diagrams.FirstOrDefaultAsync(d => d.Id == diagramId);
            if (diagram is null)
            {
                return (false, "DIAGRAM_NOT_FOUND", null);
            }

            if (diagram.Revision != request.ExpectedRevision)
            {
                return (false, "REVISION_CONFLICT", diagram.Revision);
            }

            var now = DateTime.UtcNow;
            if (!string.IsNullOrWhiteSpace(request.Title))
            {
                diagram.Title = request.Title.Trim()[..Math.Min(request.Title.Trim().Length, 120)];
            }

            diagram.Description = string.IsNullOrWhiteSpace(request.Description)
                ? null
                : request.Description.Trim()[..Math.Min(request.Description.Trim().Length, 500)];
            diagram.BackgroundColor = SanitizeColorOrNull(request.BackgroundColor);
            diagram.GridEnabled = request.GridEnabled;
            diagram.GridSnapEnabled = request.GridSnapEnabled;
            diagram.GridSize = Math.Clamp(request.GridSize, 8, 100);
            diagram.GridStyle = NormalizeEnum(request.GridStyle, AllowedGridStyles, "dots");
            diagram.DefaultEdgeCurve = NormalizeEnum(request.DefaultEdgeCurve, AllowedCurveTypes, "bezier");
            diagram.DefaultEdgeLineStyle = NormalizeEnum(request.DefaultEdgeLineStyle, AllowedLineStyles, "solid");
            diagram.DefaultEdgeArrowType = NormalizeEnum(request.DefaultEdgeArrowType, AllowedArrowTypes, "forward");
            diagram.ViewportX = SanitizeDouble(request.ViewportX, 0);
            diagram.ViewportY = SanitizeDouble(request.ViewportY, 0);
            diagram.ViewportZoom = Math.Clamp(SanitizeDouble(request.ViewportZoom, 1.0), 0.1, 5.0);
            diagram.Revision += 1;
            diagram.UpdatedAt = now;

            // 1. Remove existing edges first (NoAction FK safety)
            var existingEdges = await _db.DiagramEdges.Where(e => e.DiagramId == diagramId).ToListAsync();
            if (existingEdges.Count > 0)
            {
                _db.DiagramEdges.RemoveRange(existingEdges);
                await _db.SaveChangesAsync();
            }

            // 2. Nullify ParentNodeId on existing nodes so deletions/re-parenting never violate self-FK
            var existingNodes = await _db.DiagramNodes.Where(n => n.DiagramId == diagramId).ToListAsync();
            foreach (var existing in existingNodes)
            {
                existing.ParentNodeId = null;
            }
            await _db.SaveChangesAsync();

            var existingById = existingNodes.ToDictionary(n => n.Id);
            var incomingIds = request.Nodes.Select(n => n.Id).ToHashSet();

            // 3. Remove deleted nodes
            var nodesToDelete = existingNodes.Where(n => !incomingIds.Contains(n.Id)).ToList();
            if (nodesToDelete.Count > 0)
            {
                _db.DiagramNodes.RemoveRange(nodesToDelete);
                await _db.SaveChangesAsync();
            }

            // 4. Insert new nodes (ParentNodeId = null first) and update existing nodes
            var allNodeEntities = new Dictionary<Guid, DiagramNode>();
            foreach (var dto in request.Nodes)
            {
                if (existingById.TryGetValue(dto.Id, out var entity))
                {
                    ApplyNodeDto(entity, dto, now);
                    entity.ParentNodeId = null;
                    allNodeEntities[entity.Id] = entity;
                }
                else
                {
                    var created = new DiagramNode
                    {
                        Id = dto.Id,
                        DiagramId = diagramId,
                        CreatedAt = now
                    };
                    ApplyNodeDto(created, dto, now);
                    created.ParentNodeId = null;
                    _db.DiagramNodes.Add(created);
                    allNodeEntities[created.Id] = created;
                }
            }
            await _db.SaveChangesAsync();

            // 5. Assign final ParentNodeId
            foreach (var dto in request.Nodes)
            {
                allNodeEntities[dto.Id].ParentNodeId = dto.ParentNodeId;
            }
            await _db.SaveChangesAsync();

            // 6. Insert all edges
            for (int i = 0; i < request.Edges.Count; i++)
            {
                var edgeDto = request.Edges[i];
                var edge = new DiagramEdge
                {
                    Id = edgeDto.Id == Guid.Empty ? Guid.NewGuid() : edgeDto.Id,
                    DiagramId = diagramId,
                    SourceNodeId = edgeDto.SourceNodeId,
                    TargetNodeId = edgeDto.TargetNodeId,
                    SourceAnchorMode = NormalizeEnum(edgeDto.SourceAnchorMode, AllowedAnchorModes, "auto"),
                    SourceAnchorX = ClampNullableUnit(edgeDto.SourceAnchorX),
                    SourceAnchorY = ClampNullableUnit(edgeDto.SourceAnchorY),
                    TargetAnchorMode = NormalizeEnum(edgeDto.TargetAnchorMode, AllowedAnchorModes, "auto"),
                    TargetAnchorX = ClampNullableUnit(edgeDto.TargetAnchorX),
                    TargetAnchorY = ClampNullableUnit(edgeDto.TargetAnchorY),
                    ArrowType = NormalizeEnum(edgeDto.ArrowType, AllowedArrowTypes, "forward"),
                    CurveType = NormalizeEnum(edgeDto.CurveType, AllowedCurveTypes, "bezier"),
                    LineStyle = NormalizeEnum(edgeDto.LineStyle, AllowedLineStyles, "solid"),
                    Color = SanitizeColor(edgeDto.Color, "#94a3b8"),
                    StrokeWidth = Math.Clamp(SanitizeDouble(edgeDto.StrokeWidth, 2), 1, 16),
                    Label = string.IsNullOrWhiteSpace(edgeDto.Label)
                        ? null
                        : edgeDto.Label.Trim()[..Math.Min(edgeDto.Label.Trim().Length, 200)],
                    WaypointsJson = normalizedWaypointsByEdge[i],
                    LabelPositionT = Math.Clamp(SanitizeDouble(edgeDto.LabelPositionT, 0.5), 0.05, 0.95),
                    CreatedAt = now,
                    UpdatedAt = now
                };
                _db.DiagramEdges.Add(edge);
            }
            await _db.SaveChangesAsync();

            await tx.CommitAsync();
            return (true, null, diagram.Revision);
        });

        if (!txResult.Ok)
        {
            return (false, txResult.ErrorCode, txResult.CurrentRevision, null);
        }

        var detail = await GetDetailAsync(diagramId, role);
        return (true, null, txResult.CurrentRevision, detail);
    }

    public async Task<DiagramDetailDto?> DuplicateDiagramAsync(Guid sourceDiagramId, Guid newOwnerId, string copySuffix)
    {
        var source = await _db.Diagrams.AsNoTracking()
            .AsSplitQuery()
            .Include(d => d.Nodes)
            .Include(d => d.Edges)
            .FirstOrDefaultAsync(d => d.Id == sourceDiagramId);

        if (source is null)
        {
            return null;
        }

        var strategy = _db.Database.CreateExecutionStrategy();
        Guid newDiagramId = Guid.Empty;
        await strategy.ExecuteAsync(async () =>
        {
            await using var tx = await _db.Database.BeginTransactionAsync();
            var now = DateTime.UtcNow;
            newDiagramId = Guid.NewGuid();

            string newTitle = $"{source.Title} {copySuffix}".Trim();
            if (newTitle.Length > 120)
            {
                newTitle = newTitle[..120];
            }

            var copy = new Diagram
            {
                Id = newDiagramId,
                OwnerId = newOwnerId,
                Title = newTitle,
                Description = source.Description,
                BackgroundColor = source.BackgroundColor,
                GridEnabled = source.GridEnabled,
                GridSnapEnabled = source.GridSnapEnabled,
                GridSize = source.GridSize,
                GridStyle = source.GridStyle,
                DefaultEdgeCurve = source.DefaultEdgeCurve,
                DefaultEdgeLineStyle = source.DefaultEdgeLineStyle,
                DefaultEdgeArrowType = source.DefaultEdgeArrowType,
                ViewportX = source.ViewportX,
                ViewportY = source.ViewportY,
                ViewportZoom = source.ViewportZoom,
                IsPublic = false,
                IsListedInGallery = false,
                PublishedAt = null,
                ShareToken = null,
                AllowPublicDownload = source.AllowPublicDownload,
                Revision = 1,
                CreatedAt = now,
                UpdatedAt = now
            };
            _db.Diagrams.Add(copy);
            await _db.SaveChangesAsync();

            var idMap = source.Nodes.ToDictionary(n => n.Id, _ => Guid.NewGuid());
            var createdNodes = new Dictionary<Guid, DiagramNode>();

            foreach (var srcNode in source.Nodes)
            {
                var newId = idMap[srcNode.Id];
                var clone = new DiagramNode
                {
                    Id = newId,
                    DiagramId = newDiagramId,
                    ParentNodeId = null,
                    NodeType = srcNode.NodeType,
                    Shape = srcNode.Shape,
                    Title = srcNode.Title,
                    Content = srcNode.Content,
                    ImageSourceType = srcNode.ImageSourceType,
                    ImageFileName = srcNode.ImageFileName,
                    ImageExternalUrl = srcNode.ImageExternalUrl,
                    ImageFit = srcNode.ImageFit,
                    PosX = srcNode.PosX,
                    PosY = srcNode.PosY,
                    Width = srcNode.Width,
                    Height = srcNode.Height,
                    ZIndex = srcNode.ZIndex,
                    FillColor = srcNode.FillColor,
                    TextColor = srcNode.TextColor,
                    BorderColor = srcNode.BorderColor,
                    BorderWidth = srcNode.BorderWidth,
                    BorderStyle = srcNode.BorderStyle,
                    BorderRadius = srcNode.BorderRadius,
                    FontSize = srcNode.FontSize,
                    IsCollapsed = srcNode.IsCollapsed,
                    CollapsedWidth = srcNode.CollapsedWidth,
                    CollapsedHeight = srcNode.CollapsedHeight,
                    InnerViewX = srcNode.InnerViewX,
                    InnerViewY = srcNode.InnerViewY,
                    InnerViewZoom = srcNode.InnerViewZoom,
                    ShowChildBadge = srcNode.ShowChildBadge,
                    IsChecked = srcNode.IsChecked,
                    CreatedAt = now,
                    UpdatedAt = now
                };
                _db.DiagramNodes.Add(clone);
                createdNodes[srcNode.Id] = clone;
            }
            await _db.SaveChangesAsync();

            foreach (var srcNode in source.Nodes)
            {
                if (srcNode.ParentNodeId.HasValue && idMap.TryGetValue(srcNode.ParentNodeId.Value, out var mappedParent))
                {
                    createdNodes[srcNode.Id].ParentNodeId = mappedParent;
                }
            }
            await _db.SaveChangesAsync();

            foreach (var srcEdge in source.Edges)
            {
                if (!idMap.TryGetValue(srcEdge.SourceNodeId, out var newSourceId) ||
                    !idMap.TryGetValue(srcEdge.TargetNodeId, out var newTargetId))
                {
                    continue;
                }

                _db.DiagramEdges.Add(new DiagramEdge
                {
                    Id = Guid.NewGuid(),
                    DiagramId = newDiagramId,
                    SourceNodeId = newSourceId,
                    TargetNodeId = newTargetId,
                    SourceAnchorMode = srcEdge.SourceAnchorMode,
                    SourceAnchorX = srcEdge.SourceAnchorX,
                    SourceAnchorY = srcEdge.SourceAnchorY,
                    TargetAnchorMode = srcEdge.TargetAnchorMode,
                    TargetAnchorX = srcEdge.TargetAnchorX,
                    TargetAnchorY = srcEdge.TargetAnchorY,
                    ArrowType = srcEdge.ArrowType,
                    CurveType = srcEdge.CurveType,
                    LineStyle = srcEdge.LineStyle,
                    Color = srcEdge.Color,
                    StrokeWidth = srcEdge.StrokeWidth,
                    Label = srcEdge.Label,
                    WaypointsJson = srcEdge.WaypointsJson,
                    LabelPositionT = srcEdge.LabelPositionT,
                    CreatedAt = now,
                    UpdatedAt = now
                });
            }
            await _db.SaveChangesAsync();
            await tx.CommitAsync();
        });

        _imageService.CopyDiagramImages(sourceDiagramId, newDiagramId);

        return await GetDetailAsync(newDiagramId, "owner");
    }

    /// <summary>
    /// Forks a gallery-listed diagram into the caller's own account inside a single DB transaction + independent image copy.
    /// Strictly refuses non-gallery or non-public diagrams.
    /// </summary>
    public async Task<DiagramDetailDto?> ForkGalleryDiagramAsync(Guid sourceDiagramId, Guid newOwnerId, string copySuffix)
    {
        bool isEligible = await _db.Diagrams.AsNoTracking()
            .AnyAsync(d => d.Id == sourceDiagramId && d.IsPublic && d.IsListedInGallery);
        if (!isEligible)
        {
            return null;
        }

        return await DuplicateDiagramAsync(sourceDiagramId, newOwnerId, copySuffix);
    }

    /// <summary>
    /// Server-side paginated public gallery query projecting strictly lightweight public card DTOs.
    /// </summary>
    public async Task<PagedPublicDiagramsResponse> GetPublicGalleryAsync(
        string? query,
        string? sort,
        int page,
        int pageSize,
        Guid? currentUserId,
        Guid? filterOwnerId = null)
    {
        int clampedPageSize = Math.Clamp(pageSize <= 0 ? 12 : pageSize, 1, 24);
        string normalizedSort = (sort ?? "published").Trim().ToLowerInvariant() switch
        {
            "updated" => "updated",
            "title" => "title",
            _ => "published"
        };

        string? trimmedQuery = string.IsNullOrWhiteSpace(query) ? null : query.Trim();
        if (trimmedQuery is not null && trimmedQuery.Length > 100)
        {
            trimmedQuery = trimmedQuery[..100];
        }

        IQueryable<Diagram> baseQuery = _db.Diagrams.AsNoTracking()
            .Where(d => d.IsPublic && d.IsListedInGallery && d.ShareToken != null);

        if (filterOwnerId.HasValue)
        {
            Guid ownerId = filterOwnerId.Value;
            baseQuery = baseQuery.Where(d => d.OwnerId == ownerId);
        }

        if (!string.IsNullOrEmpty(trimmedQuery))
        {
            string q = trimmedQuery;
            // Search only diagram title & public author display name (NEVER Email)
            baseQuery = baseQuery.Where(d =>
                d.Title.Contains(q) ||
                (d.Owner.DisplayName != null && d.Owner.DisplayName.Contains(q)) ||
                ((d.Owner.DisplayName == null || d.Owner.DisplayName == "") && d.Owner.Username.Contains(q)));
        }

        int totalCount = await baseQuery.CountAsync();
        int totalPages = totalCount == 0 ? 1 : (int)Math.Ceiling(totalCount / (double)clampedPageSize);
        int clampedPage = Math.Clamp(page <= 0 ? 1 : page, 1, totalPages);

        IOrderedQueryable<Diagram> ordered = normalizedSort switch
        {
            "updated" => baseQuery.OrderByDescending(d => d.UpdatedAt).ThenByDescending(d => d.PublishedAt),
            "title" => baseQuery.OrderBy(d => d.Title).ThenByDescending(d => d.UpdatedAt),
            _ => baseQuery.OrderByDescending(d => d.PublishedAt).ThenByDescending(d => d.UpdatedAt)
        };

        var rows = await ordered
            .Skip((clampedPage - 1) * clampedPageSize)
            .Take(clampedPageSize)
            .Select(d => new
            {
                d.Id,
                d.OwnerId,
                d.Title,
                d.Description,
                NodeCount = d.Nodes.Count(),
                EdgeCount = d.Edges.Count(),
                ShareToken = d.ShareToken!,
                d.AllowPublicDownload,
                d.ShareViewCount,
                d.ShareUniqueUserViewCount,
                d.PublishedAt,
                d.UpdatedAt,
                OwnerDisplayName = d.Owner.DisplayName,
                OwnerUsername = d.Owner.Username,
                OwnerSlug = d.Owner.PublicProfileSlug,
                OwnerAvatarFileName = d.Owner.AvatarFileName,
                OwnerGooglePictureUrl = d.Owner.GooglePictureUrl
            })
            .ToListAsync();

        var items = rows.Select(r => new PublicDiagramCardDto
        {
            Id = r.Id,
            Title = r.Title,
            Description = r.Description,
            NodeCount = r.NodeCount,
            EdgeCount = r.EdgeCount,
            ShareToken = r.ShareToken,
            AllowPublicDownload = r.AllowPublicDownload,
            ShareViewCount = r.ShareViewCount,
            ShareUniqueUserViewCount = r.ShareUniqueUserViewCount,
            PublishedAt = r.PublishedAt,
            UpdatedAt = SessionTokenService.EnsureUtc(r.UpdatedAt),
            IsOwner = currentUserId.HasValue && r.OwnerId == currentUserId.Value,
            Author = new PublicAuthorSummaryDto
            {
                DisplayName = BuildPublicDisplayName(r.OwnerDisplayName, r.OwnerUsername),
                Slug = r.OwnerSlug,
                AvatarUrl = BuildPublicAvatarUrl(r.OwnerSlug, r.OwnerAvatarFileName, r.OwnerGooglePictureUrl)
            }
        }).ToList();

        return new PagedPublicDiagramsResponse
        {
            Items = items,
            Page = clampedPage,
            PageSize = clampedPageSize,
            TotalCount = totalCount,
            TotalPages = totalPages,
            Query = trimmedQuery,
            Sort = normalizedSort
        };
    }

    public static string BuildPublicDisplayName(string? displayName, string? username)
    {
        if (!string.IsNullOrWhiteSpace(displayName))
        {
            return displayName.Trim();
        }
        if (!string.IsNullOrWhiteSpace(username))
        {
            return username.Trim();
        }
        return "NodeMind User";
    }

    public static string? BuildPublicAvatarUrl(string? slug, string? avatarFileName, string? googlePictureUrl)
    {
        if (!string.IsNullOrWhiteSpace(avatarFileName) && !string.IsNullOrWhiteSpace(slug))
        {
            string version = avatarFileName.Length >= 8 ? avatarFileName[..8] : avatarFileName;
            return $"/api/public/users/{Uri.EscapeDataString(slug)}/avatar?v={Uri.EscapeDataString(version)}";
        }
        if (!string.IsNullOrWhiteSpace(googlePictureUrl))
        {
            return googlePictureUrl;
        }
        return null;
    }

    public async Task<(bool Ok, string? ErrorCode, DiagramDetailDto? Diagram)> ImportDiagramAsync(
        Guid ownerId, ImportDiagramRequest request)
    {
        if (request.Nodes is null || request.Edges is null)
        {
            return (false, "IMPORT_INVALID_FORMAT", null);
        }

        var idMap = new Dictionary<string, Guid>(StringComparer.Ordinal);
        foreach (var n in request.Nodes)
        {
            if (string.IsNullOrWhiteSpace(n.Id) || idMap.ContainsKey(n.Id))
            {
                return (false, "IMPORT_DUPLICATE_OR_EMPTY_NODE_ID", null);
            }
            idMap[n.Id] = Guid.NewGuid();
        }

        var mappedNodes = new List<DiagramNodeDto>();
        foreach (var n in request.Nodes)
        {
            Guid? mappedParent = null;
            if (!string.IsNullOrWhiteSpace(n.ParentNodeId))
            {
                if (!idMap.TryGetValue(n.ParentNodeId, out var pid))
                {
                    return (false, "IMPORT_INVALID_PARENT_REF", null);
                }
                mappedParent = pid;
            }

            mappedNodes.Add(new DiagramNodeDto
            {
                Id = idMap[n.Id],
                ParentNodeId = mappedParent,
                NodeType = n.NodeType,
                Shape = n.Shape,
                Title = n.Title ?? string.Empty,
                Content = n.Content ?? string.Empty,
                ImageSourceType = n.ImageSourceType == "upload" ? "none" : n.ImageSourceType,
                ImageFileName = null,
                ImageExternalUrl = n.ImageExternalUrl,
                ImageFit = n.ImageFit,
                PosX = n.PosX,
                PosY = n.PosY,
                Width = n.Width,
                Height = n.Height,
                ZIndex = n.ZIndex,
                FillColor = n.FillColor,
                TextColor = n.TextColor,
                BorderColor = n.BorderColor,
                BorderWidth = n.BorderWidth,
                BorderStyle = n.BorderStyle,
                BorderRadius = n.BorderRadius,
                FontSize = n.FontSize,
                IsCollapsed = n.IsCollapsed,
                CollapsedWidth = n.CollapsedWidth,
                CollapsedHeight = n.CollapsedHeight,
                InnerViewX = n.InnerViewX,
                InnerViewY = n.InnerViewY,
                InnerViewZoom = n.InnerViewZoom,
                ShowChildBadge = n.ShowChildBadge,
                IsChecked = n.IsChecked
            });
        }

        var mappedEdges = new List<DiagramEdgeDto>();
        foreach (var e in request.Edges)
        {
            if (string.IsNullOrWhiteSpace(e.SourceNodeId) ||
                string.IsNullOrWhiteSpace(e.TargetNodeId) ||
                !idMap.TryGetValue(e.SourceNodeId, out var srcId) ||
                !idMap.TryGetValue(e.TargetNodeId, out var tgtId))
            {
                return (false, "IMPORT_INVALID_EDGE_REF", null);
            }

            mappedEdges.Add(new DiagramEdgeDto
            {
                Id = Guid.NewGuid(),
                SourceNodeId = srcId,
                TargetNodeId = tgtId,
                SourceAnchorMode = e.SourceAnchorMode,
                SourceAnchorX = e.SourceAnchorX,
                SourceAnchorY = e.SourceAnchorY,
                TargetAnchorMode = e.TargetAnchorMode,
                TargetAnchorX = e.TargetAnchorX,
                TargetAnchorY = e.TargetAnchorY,
                ArrowType = e.ArrowType,
                CurveType = e.CurveType,
                LineStyle = e.LineStyle,
                Color = e.Color,
                StrokeWidth = e.StrokeWidth,
                Label = e.Label,
                WaypointsJson = e.WaypointsJson,
                LabelPositionT = e.LabelPositionT
            });
        }

        var validation = ValidateGraph(mappedNodes, mappedEdges);
        if (!validation.Ok)
        {
            return (false, validation.ErrorCode, null);
        }

        string title = string.IsNullOrWhiteSpace(request.Title) ? "Imported Diagram" : request.Title.Trim();
        if (title.Length > 120)
        {
            title = title[..120];
        }

        var created = await CreateDiagramAsync(ownerId, title, request.Description, request.GridStyle, request.GridSize);
        var saveReq = new SaveDiagramSnapshotRequest
        {
            ExpectedRevision = created.Revision,
            Title = title,
            Description = request.Description,
            BackgroundColor = request.BackgroundColor,
            GridEnabled = request.GridEnabled,
            GridSnapEnabled = request.GridSnapEnabled,
            GridSize = request.GridSize,
            GridStyle = request.GridStyle,
            DefaultEdgeCurve = request.DefaultEdgeCurve,
            DefaultEdgeLineStyle = request.DefaultEdgeLineStyle,
            DefaultEdgeArrowType = request.DefaultEdgeArrowType,
            ViewportX = request.ViewportX,
            ViewportY = request.ViewportY,
            ViewportZoom = request.ViewportZoom,
            Nodes = mappedNodes,
            Edges = mappedEdges
        };

        var saveResult = await SaveSnapshotAsync(created.Id, "owner", saveReq);
        if (!saveResult.Ok)
        {
            await DeleteDiagramAsync(created.Id);
            return (false, saveResult.ErrorCode, null);
        }

        return (true, null, saveResult.Diagram);
    }

    public async Task<bool> DeleteDiagramAsync(Guid diagramId)
    {
        var strategy = _db.Database.CreateExecutionStrategy();
        bool deleted = await strategy.ExecuteAsync(async () =>
        {
            await using var tx = await _db.Database.BeginTransactionAsync();

            var diagram = await _db.Diagrams.FirstOrDefaultAsync(d => d.Id == diagramId);
            if (diagram is null)
            {
                return false;
            }

            var edges = await _db.DiagramEdges.Where(e => e.DiagramId == diagramId).ToListAsync();
            if (edges.Count > 0)
            {
                _db.DiagramEdges.RemoveRange(edges);
                await _db.SaveChangesAsync();
            }

            var nodes = await _db.DiagramNodes.Where(n => n.DiagramId == diagramId).ToListAsync();
            if (nodes.Count > 0)
            {
                foreach (var n in nodes)
                {
                    n.ParentNodeId = null;
                }
                await _db.SaveChangesAsync();

                _db.DiagramNodes.RemoveRange(nodes);
                await _db.SaveChangesAsync();
            }

            var perms = await _db.DiagramPermissions.Where(p => p.DiagramId == diagramId).ToListAsync();
            if (perms.Count > 0)
            {
                _db.DiagramPermissions.RemoveRange(perms);
                await _db.SaveChangesAsync();
            }

            var shareViews = await _db.DiagramShareViews.Where(v => v.DiagramId == diagramId).ToListAsync();
            if (shareViews.Count > 0)
            {
                _db.DiagramShareViews.RemoveRange(shareViews);
                await _db.SaveChangesAsync();
            }

            _db.Diagrams.Remove(diagram);
            await _db.SaveChangesAsync();
            await tx.CommitAsync();
            return true;
        });

        if (deleted)
        {
            _imageService.DeleteDiagramImages(diagramId);
        }
        return deleted;
    }

    public (bool Ok, string? ErrorCode, List<string?>? NormalizedWaypoints) ValidateGraph(
        List<DiagramNodeDto> nodes, List<DiagramEdgeDto> edges)
    {
        if (nodes.Count > MaxNodesPerDiagram)
        {
            return (false, "DIAGRAM_TOO_MANY_NODES", null);
        }
        if (edges.Count > MaxEdgesPerDiagram)
        {
            return (false, "DIAGRAM_TOO_MANY_EDGES", null);
        }

        var nodeMap = new Dictionary<Guid, DiagramNodeDto>();
        foreach (var n in nodes)
        {
            if (n.Id == Guid.Empty)
            {
                return (false, "NODE_INVALID_ID", null);
            }
            if (!nodeMap.TryAdd(n.Id, n))
            {
                return (false, "NODE_DUPLICATE_ID", null);
            }
            if (n.ImageSourceType.Equals("url", StringComparison.OrdinalIgnoreCase) &&
                !string.IsNullOrWhiteSpace(n.ImageExternalUrl) &&
                !IsSafeHttpUrl(n.ImageExternalUrl))
            {
                return (false, "IMAGE_INVALID_URL", null);
            }
        }

        // Validate ParentNodeId existence, container type, and cycle freedom
        foreach (var n in nodes)
        {
            if (!n.ParentNodeId.HasValue)
            {
                continue;
            }

            if (n.ParentNodeId.Value == n.Id)
            {
                return (false, "NODE_CYCLE_DETECTED", null);
            }

            if (!nodeMap.TryGetValue(n.ParentNodeId.Value, out var parent))
            {
                return (false, "NODE_PARENT_NOT_FOUND", null);
            }

            if (!parent.NodeType.Equals("container", StringComparison.OrdinalIgnoreCase))
            {
                return (false, "NODE_PARENT_MUST_BE_CONTAINER", null);
            }

            var visited = new HashSet<Guid> { n.Id };
            Guid? cursor = n.ParentNodeId;
            int depth = 0;
            while (cursor.HasValue)
            {
                depth++;
                if (depth > MaxNestingDepth)
                {
                    return (false, "NODE_NESTING_TOO_DEEP", null);
                }
                if (!visited.Add(cursor.Value))
                {
                    return (false, "NODE_CYCLE_DETECTED", null);
                }
                cursor = nodeMap.TryGetValue(cursor.Value, out var ancestor) ? ancestor.ParentNodeId : null;
            }
        }

        // Validate Edges: nodes exist, same ParentNodeId, and valid WaypointsJson
        var edgeIds = new HashSet<Guid>();
        var normalizedWaypoints = new List<string?>(edges.Count);
        foreach (var e in edges)
        {
            if (e.Id != Guid.Empty && !edgeIds.Add(e.Id))
            {
                return (false, "EDGE_DUPLICATE_ID", null);
            }

            if (!nodeMap.TryGetValue(e.SourceNodeId, out var src) ||
                !nodeMap.TryGetValue(e.TargetNodeId, out var tgt))
            {
                return (false, "EDGE_NODE_NOT_FOUND", null);
            }

            if (src.NodeType.Equals("sticky", StringComparison.OrdinalIgnoreCase) ||
                tgt.NodeType.Equals("sticky", StringComparison.OrdinalIgnoreCase))
            {
                return (false, "EDGE_STICKY_FORBIDDEN", null);
            }

            if (src.ParentNodeId != tgt.ParentNodeId)
            {
                return (false, "EDGE_CROSS_NESTING_FORBIDDEN", null);
            }

            var wpResult = ValidateAndNormalizeWaypointsJson(e.WaypointsJson);
            if (!wpResult.Ok)
            {
                return (false, "EDGE_INVALID_WAYPOINTS", null);
            }
            normalizedWaypoints.Add(wpResult.Normalized);
        }

        return (true, null, normalizedWaypoints);
    }

    public static (bool Ok, string? Normalized) ValidateAndNormalizeWaypointsJson(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return (true, null);
        }

        if (raw.Length > MaxWaypointsJsonLength)
        {
            return (false, null);
        }

        try
        {
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind != JsonValueKind.Array)
            {
                return (false, null);
            }

            var points = new List<object>();
            int count = 0;
            foreach (var item in doc.RootElement.EnumerateArray())
            {
                count++;
                if (count > MaxWaypointsPerEdge || item.ValueKind != JsonValueKind.Object)
                {
                    return (false, null);
                }

                if (!item.TryGetProperty("x", out var xProp) || !item.TryGetProperty("y", out var yProp) ||
                    xProp.ValueKind != JsonValueKind.Number || yProp.ValueKind != JsonValueKind.Number)
                {
                    return (false, null);
                }

                double x = xProp.GetDouble();
                double y = yProp.GetDouble();
                if (!double.IsFinite(x) || !double.IsFinite(y) ||
                    Math.Abs(x) > 1_000_000 || Math.Abs(y) > 1_000_000)
                {
                    return (false, null);
                }

                points.Add(new { x = Math.Round(x, 2), y = Math.Round(y, 2) });
            }

            return points.Count == 0
                ? (true, null)
                : (true, JsonSerializer.Serialize(points));
        }
        catch (JsonException)
        {
            return (false, null);
        }
    }

    private static void ApplyNodeDto(DiagramNode entity, DiagramNodeDto dto, DateTime now)
    {
        entity.NodeType = NormalizeEnum(dto.NodeType, AllowedNodeTypes, "node");
        entity.Shape = NormalizeEnum(dto.Shape, AllowedShapes, "rounded");
        string title = dto.Title ?? string.Empty;
        entity.Title = title.Length > 500 ? title[..500] : title;
        string content = dto.Content ?? string.Empty;
        entity.Content = content.Length > MaxNodeContentLength ? content[..MaxNodeContentLength] : content;
        entity.ImageSourceType = NormalizeEnum(dto.ImageSourceType, AllowedImageSources, "none");
        entity.ImageFileName = string.IsNullOrWhiteSpace(dto.ImageFileName)
            ? null
            : dto.ImageFileName.Trim()[..Math.Min(dto.ImageFileName.Trim().Length, 255)];
        entity.ImageExternalUrl = string.IsNullOrWhiteSpace(dto.ImageExternalUrl)
            ? null
            : dto.ImageExternalUrl.Trim()[..Math.Min(dto.ImageExternalUrl.Trim().Length, 1000)];
        entity.ImageFit = NormalizeEnum(dto.ImageFit, AllowedImageFits, "contain");
        entity.PosX = SanitizeDouble(dto.PosX, 0);
        entity.PosY = SanitizeDouble(dto.PosY, 0);
        entity.Width = Math.Clamp(SanitizeDouble(dto.Width, 180), 40, 5000);
        entity.Height = Math.Clamp(SanitizeDouble(dto.Height, 80), 30, 5000);
        entity.ZIndex = dto.ZIndex;
        entity.FillColor = SanitizeColor(dto.FillColor, "#1e293b");
        entity.TextColor = SanitizeColor(dto.TextColor, "#f1f5f9");
        entity.BorderColor = SanitizeColor(dto.BorderColor, "#38bdf8");
        entity.BorderWidth = Math.Clamp(SanitizeDouble(dto.BorderWidth, 2), 0, 20);
        entity.BorderStyle = NormalizeEnum(dto.BorderStyle, AllowedBorderStyles, "solid");
        entity.BorderRadius = Math.Clamp(SanitizeDouble(dto.BorderRadius, 8), 0, 200);
        entity.FontSize = Math.Clamp(dto.FontSize, 8, 200);
        entity.IsCollapsed = entity.NodeType == "container" && dto.IsCollapsed;
        entity.CollapsedWidth = dto.CollapsedWidth.HasValue ? Math.Clamp(SanitizeDouble(dto.CollapsedWidth.Value, 180), 60, 1000) : null;
        entity.CollapsedHeight = dto.CollapsedHeight.HasValue ? Math.Clamp(SanitizeDouble(dto.CollapsedHeight.Value, 52), 36, 400) : null;
        entity.InnerViewX = SanitizeDouble(dto.InnerViewX, 0);
        entity.InnerViewY = SanitizeDouble(dto.InnerViewY, 0);
        entity.InnerViewZoom = Math.Clamp(SanitizeDouble(dto.InnerViewZoom, 1.0), 0.1, 5.0);
        entity.ShowChildBadge = dto.ShowChildBadge;
        entity.IsChecked = dto.IsChecked;
        entity.UpdatedAt = now;
    }

    private static DiagramDetailDto MapToDetailDto(Diagram d, string role)
    {
        string publicDisplayName = BuildPublicDisplayName(d.Owner?.DisplayName, d.Owner?.Username);
        string? authorSlug = string.IsNullOrWhiteSpace(d.Owner?.PublicProfileSlug) ? null : d.Owner.PublicProfileSlug;
        string? authorAvatar = BuildPublicAvatarUrl(authorSlug, d.Owner?.AvatarFileName, d.Owner?.GooglePictureUrl);

        return new DiagramDetailDto
        {
            Id = d.Id,
            OwnerId = role == "public" ? Guid.Empty : d.OwnerId,
            OwnerUsername = role == "public" ? publicDisplayName : (d.Owner?.Username ?? string.Empty),
            Role = role,
            Title = d.Title,
            Description = d.Description,
            BackgroundColor = d.BackgroundColor,
            GridEnabled = d.GridEnabled,
            GridSnapEnabled = d.GridSnapEnabled,
            GridSize = d.GridSize,
            GridStyle = d.GridStyle,
            DefaultEdgeCurve = d.DefaultEdgeCurve,
            DefaultEdgeLineStyle = d.DefaultEdgeLineStyle,
            DefaultEdgeArrowType = d.DefaultEdgeArrowType,
            ViewportX = d.ViewportX,
            ViewportY = d.ViewportY,
            ViewportZoom = d.ViewportZoom,
            IsPublic = d.IsPublic,
            IsListedInGallery = d.IsListedInGallery,
            PublishedAt = d.PublishedAt,
            ShareToken = role == "owner" || role == "public" ? d.ShareToken : null,
            AllowPublicDownload = d.AllowPublicDownload,
            ShareViewCount = d.ShareViewCount,
            ShareUniqueUserViewCount = d.ShareUniqueUserViewCount,
            AuthorDisplayName = publicDisplayName,
            AuthorSlug = authorSlug,
            AuthorAvatarUrl = authorAvatar,
            Revision = d.Revision,
            CreatedAt = d.CreatedAt,
            UpdatedAt = d.UpdatedAt,
            Nodes = d.Nodes
                .OrderBy(n => n.ZIndex)
                .ThenBy(n => n.CreatedAt)
                .Select(n => new DiagramNodeDto
                {
                    Id = n.Id,
                    ParentNodeId = n.ParentNodeId,
                    NodeType = n.NodeType,
                    Shape = n.Shape,
                    Title = n.Title,
                    Content = n.Content,
                    ImageSourceType = n.ImageSourceType,
                    ImageFileName = n.ImageFileName,
                    ImageExternalUrl = n.ImageExternalUrl,
                    ImageFit = n.ImageFit,
                    PosX = n.PosX,
                    PosY = n.PosY,
                    Width = n.Width,
                    Height = n.Height,
                    ZIndex = n.ZIndex,
                    FillColor = n.FillColor,
                    TextColor = n.TextColor,
                    BorderColor = n.BorderColor,
                    BorderWidth = n.BorderWidth,
                    BorderStyle = n.BorderStyle,
                    BorderRadius = n.BorderRadius,
                    FontSize = n.FontSize,
                    IsCollapsed = n.IsCollapsed,
                    CollapsedWidth = n.CollapsedWidth,
                    CollapsedHeight = n.CollapsedHeight,
                    InnerViewX = n.InnerViewX,
                    InnerViewY = n.InnerViewY,
                    InnerViewZoom = n.InnerViewZoom,
                    ShowChildBadge = n.ShowChildBadge,
                    IsChecked = n.IsChecked
                }).ToList(),
            Edges = d.Edges
                .OrderBy(e => e.CreatedAt)
                .Select(e => new DiagramEdgeDto
                {
                    Id = e.Id,
                    SourceNodeId = e.SourceNodeId,
                    TargetNodeId = e.TargetNodeId,
                    SourceAnchorMode = e.SourceAnchorMode,
                    SourceAnchorX = e.SourceAnchorX,
                    SourceAnchorY = e.SourceAnchorY,
                    TargetAnchorMode = e.TargetAnchorMode,
                    TargetAnchorX = e.TargetAnchorX,
                    TargetAnchorY = e.TargetAnchorY,
                    ArrowType = e.ArrowType,
                    CurveType = e.CurveType,
                    LineStyle = e.LineStyle,
                    Color = e.Color,
                    StrokeWidth = e.StrokeWidth,
                    Label = e.Label,
                    WaypointsJson = e.WaypointsJson,
                    LabelPositionT = e.LabelPositionT
                }).ToList()
        };
    }

    private static string NormalizeEnum(string? val, HashSet<string> allowed, string fallback)
    {
        if (!string.IsNullOrWhiteSpace(val))
        {
            string lower = val.Trim().ToLowerInvariant();
            if (allowed.Contains(lower))
            {
                return lower;
            }
        }
        return fallback;
    }

    private static double SanitizeDouble(double value, double fallback)
        => double.IsNaN(value) || double.IsInfinity(value) ? fallback : value;

    private static double? ClampNullableUnit(double? value)
        => value.HasValue && !double.IsNaN(value.Value) && !double.IsInfinity(value.Value)
            ? Math.Clamp(value.Value, 0.0, 1.0)
            : null;

    private static string SanitizeColor(string? color, string fallback)
    {
        string? cleaned = SanitizeColorOrNull(color);
        return cleaned ?? fallback;
    }

    public static string? SanitizeColorOrNull(string? color)
    {
        if (string.IsNullOrWhiteSpace(color))
        {
            return null;
        }
        string trimmed = color.Trim();
        if (trimmed.Equals("transparent", StringComparison.OrdinalIgnoreCase) ||
            trimmed.Equals("none", StringComparison.OrdinalIgnoreCase))
        {
            return trimmed.ToLowerInvariant();
        }
        if (trimmed.Length <= 32 &&
            (SafeHexColorRegex.IsMatch(trimmed) || SafeRgbColorRegex.IsMatch(trimmed)))
        {
            return trimmed;
        }
        return null;
    }

    private static bool IsSafeHttpUrl(string url)
    {
        return Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri) &&
               (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);
    }
}
