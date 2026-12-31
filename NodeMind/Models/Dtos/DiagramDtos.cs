using System.ComponentModel.DataAnnotations;

namespace NodeMind.Models.Dtos;

public class DiagramListItemDto
{
    public Guid Id { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string Role { get; set; } = "viewer"; // owner | editor | viewer
    public string OwnerUsername { get; set; } = string.Empty;
    public bool IsPublic { get; set; }
    public bool IsListedInGallery { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
    public string? ShareToken { get; set; }
    public long ShareViewCount { get; set; }
    public int ShareUniqueUserViewCount { get; set; }
    public int NodeCount { get; set; }
    public int EdgeCount { get; set; }
    public int Revision { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public class DiagramThumbnailDto
{
    public Guid Id { get; set; }
    public string? BackgroundColor { get; set; }
    public List<ThumbnailNodeDto> Nodes { get; set; } = new();
    public List<ThumbnailEdgeDto> Edges { get; set; } = new();
}

public class ThumbnailNodeDto
{
    public Guid Id { get; set; }
    public string NodeType { get; set; } = "node";
    public string Shape { get; set; } = "rounded";
    public string Title { get; set; } = string.Empty;
    public double PosX { get; set; }
    public double PosY { get; set; }
    public double Width { get; set; }
    public double Height { get; set; }
    public int ZIndex { get; set; }
    public string FillColor { get; set; } = "#1e293b";
    public string BorderColor { get; set; } = "#38bdf8";
    public string TextColor { get; set; } = "#f1f5f9";
    public double BorderRadius { get; set; } = 8;
    public int FontSize { get; set; } = 14;
    public bool IsCollapsed { get; set; }
    public bool IsChecked { get; set; }
}

public class ThumbnailEdgeDto
{
    public Guid SourceNodeId { get; set; }
    public Guid TargetNodeId { get; set; }
    public string CurveType { get; set; } = "bezier";
    public string Color { get; set; } = "#94a3b8";
    public string? WaypointsJson { get; set; }
}

public class CreateDiagramRequest
{
    [Required, StringLength(120, MinimumLength = 1)]
    public string Title { get; set; } = string.Empty;

    [StringLength(500)]
    public string? Description { get; set; }

    public string? GridStyle { get; set; }
    public int? GridSize { get; set; }
}

public class UpdateDiagramMetaRequest
{
    [Required, StringLength(120, MinimumLength = 1)]
    public string Title { get; set; } = string.Empty;

    [StringLength(500)]
    public string? Description { get; set; }

    [StringLength(32)]
    public string? BackgroundColor { get; set; }

    public bool GridEnabled { get; set; } = true;
    public bool GridSnapEnabled { get; set; } = true;
    public int GridSize { get; set; } = 20;
    public string GridStyle { get; set; } = "dots";
    public string DefaultEdgeCurve { get; set; } = "bezier";
    public string DefaultEdgeLineStyle { get; set; } = "solid";
    public string DefaultEdgeArrowType { get; set; } = "forward";
    public bool? AllowPublicDownload { get; set; }
}

public class PublicSharePageMetaDto
{
    public Guid Id { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int NodeCount { get; set; }
    public int EdgeCount { get; set; }
    public long ShareViewCount { get; set; }
    public int ShareUniqueUserViewCount { get; set; }
    public bool IsListedInGallery { get; set; }
    public bool AllowPublicDownload { get; set; }
    public string AuthorDisplayName { get; set; } = string.Empty;
    public string? AuthorSlug { get; set; }
    public string? AuthorAvatarUrl { get; set; }
}

public class DiagramDetailDto
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
    public string OwnerUsername { get; set; } = string.Empty;
    public string Role { get; set; } = "viewer"; // owner | editor | viewer | public
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string? BackgroundColor { get; set; }

    public bool GridEnabled { get; set; }
    public bool GridSnapEnabled { get; set; }
    public int GridSize { get; set; }
    public string GridStyle { get; set; } = "dots";

    public string DefaultEdgeCurve { get; set; } = "bezier";
    public string DefaultEdgeLineStyle { get; set; } = "solid";
    public string DefaultEdgeArrowType { get; set; } = "forward";

    public double ViewportX { get; set; }
    public double ViewportY { get; set; }
    public double ViewportZoom { get; set; }

    public bool IsPublic { get; set; }
    public bool IsListedInGallery { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
    public string? ShareToken { get; set; }
    public bool AllowPublicDownload { get; set; }
    public long ShareViewCount { get; set; }
    public int ShareUniqueUserViewCount { get; set; }
    public string? AuthorDisplayName { get; set; }
    public string? AuthorSlug { get; set; }
    public string? AuthorAvatarUrl { get; set; }
    public int Revision { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }

    public List<DiagramNodeDto> Nodes { get; set; } = new();
    public List<DiagramEdgeDto> Edges { get; set; } = new();
}

public class DiagramNodeDto
{
    public Guid Id { get; set; }
    public Guid? ParentNodeId { get; set; }
    public string NodeType { get; set; } = "node";
    public string Shape { get; set; } = "rounded";
    public string Title { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;

    public string ImageSourceType { get; set; } = "none";
    public string? ImageFileName { get; set; }
    public string? ImageExternalUrl { get; set; }
    public string ImageFit { get; set; } = "contain";

    public double PosX { get; set; }
    public double PosY { get; set; }
    public double Width { get; set; }
    public double Height { get; set; }
    public int ZIndex { get; set; }

    public string FillColor { get; set; } = "#1e293b";
    public string TextColor { get; set; } = "#f1f5f9";
    public string BorderColor { get; set; } = "#38bdf8";
    public double BorderWidth { get; set; } = 2;
    public string BorderStyle { get; set; } = "solid";
    public double BorderRadius { get; set; } = 8;
    public int FontSize { get; set; } = 14;

    public bool IsCollapsed { get; set; }
    public double? CollapsedWidth { get; set; }
    public double? CollapsedHeight { get; set; }
    public double InnerViewX { get; set; } = 0;
    public double InnerViewY { get; set; } = 0;
    public double InnerViewZoom { get; set; } = 1.0;
    public bool ShowChildBadge { get; set; } = true;
    public bool IsChecked { get; set; } = false;
}

public class DiagramEdgeDto
{
    public Guid Id { get; set; }
    public Guid SourceNodeId { get; set; }
    public Guid TargetNodeId { get; set; }

    public string SourceAnchorMode { get; set; } = "auto";
    public double? SourceAnchorX { get; set; }
    public double? SourceAnchorY { get; set; }

    public string TargetAnchorMode { get; set; } = "auto";
    public double? TargetAnchorX { get; set; }
    public double? TargetAnchorY { get; set; }

    public string ArrowType { get; set; } = "forward";
    public string CurveType { get; set; } = "bezier";
    public string LineStyle { get; set; } = "solid";
    public string Color { get; set; } = "#94a3b8";
    public double StrokeWidth { get; set; } = 2;
    public string? Label { get; set; }
    public string? WaypointsJson { get; set; }
    public double LabelPositionT { get; set; } = 0.5;
}

public class SaveDiagramSnapshotRequest
{
    public int ExpectedRevision { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string? BackgroundColor { get; set; }

    public bool GridEnabled { get; set; } = true;
    public bool GridSnapEnabled { get; set; } = true;
    public int GridSize { get; set; } = 20;
    public string GridStyle { get; set; } = "dots";

    public string DefaultEdgeCurve { get; set; } = "bezier";
    public string DefaultEdgeLineStyle { get; set; } = "solid";
    public string DefaultEdgeArrowType { get; set; } = "forward";

    public double ViewportX { get; set; }
    public double ViewportY { get; set; }
    public double ViewportZoom { get; set; } = 1.0;

    public List<DiagramNodeDto> Nodes { get; set; } = new();
    public List<DiagramEdgeDto> Edges { get; set; } = new();
}

public class ImportDiagramRequest
{
    public string? SchemaVersion { get; set; }
    public string? Title { get; set; }
    public string? Description { get; set; }
    public string? BackgroundColor { get; set; }

    public bool GridEnabled { get; set; } = true;
    public bool GridSnapEnabled { get; set; } = true;
    public int GridSize { get; set; } = 20;
    public string GridStyle { get; set; } = "dots";

    public string DefaultEdgeCurve { get; set; } = "bezier";
    public string DefaultEdgeLineStyle { get; set; } = "solid";
    public string DefaultEdgeArrowType { get; set; } = "forward";

    public double ViewportX { get; set; }
    public double ViewportY { get; set; }
    public double ViewportZoom { get; set; } = 1.0;

    public List<ImportNodeDto> Nodes { get; set; } = new();
    public List<ImportEdgeDto> Edges { get; set; } = new();
}

public class ImportNodeDto
{
    public string Id { get; set; } = string.Empty;
    public string? ParentNodeId { get; set; }
    public string NodeType { get; set; } = "node";
    public string Shape { get; set; } = "rounded";
    public string Title { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;

    public string ImageSourceType { get; set; } = "none";
    public string? ImageFileName { get; set; }
    public string? ImageExternalUrl { get; set; }
    public string ImageFit { get; set; } = "contain";

    public double PosX { get; set; }
    public double PosY { get; set; }
    public double Width { get; set; } = 180;
    public double Height { get; set; } = 80;
    public int ZIndex { get; set; }

    public string FillColor { get; set; } = "#1e293b";
    public string TextColor { get; set; } = "#f1f5f9";
    public string BorderColor { get; set; } = "#38bdf8";
    public double BorderWidth { get; set; } = 2;
    public string BorderStyle { get; set; } = "solid";
    public double BorderRadius { get; set; } = 8;
    public int FontSize { get; set; } = 14;

    public bool IsCollapsed { get; set; }
    public double? CollapsedWidth { get; set; }
    public double? CollapsedHeight { get; set; }
    public double InnerViewX { get; set; } = 0;
    public double InnerViewY { get; set; } = 0;
    public double InnerViewZoom { get; set; } = 1.0;
    public bool ShowChildBadge { get; set; } = true;
    public bool IsChecked { get; set; } = false;
}

public class ImportEdgeDto
{
    public string? Id { get; set; }
    public string SourceNodeId { get; set; } = string.Empty;
    public string TargetNodeId { get; set; } = string.Empty;

    public string SourceAnchorMode { get; set; } = "auto";
    public double? SourceAnchorX { get; set; }
    public double? SourceAnchorY { get; set; }

    public string TargetAnchorMode { get; set; } = "auto";
    public double? TargetAnchorX { get; set; }
    public double? TargetAnchorY { get; set; }

    public string ArrowType { get; set; } = "forward";
    public string CurveType { get; set; } = "bezier";
    public string LineStyle { get; set; } = "solid";
    public string Color { get; set; } = "#94a3b8";
    public double StrokeWidth { get; set; } = 2;
    public string? Label { get; set; }
    public string? WaypointsJson { get; set; }
    public double LabelPositionT { get; set; } = 0.5;
}
