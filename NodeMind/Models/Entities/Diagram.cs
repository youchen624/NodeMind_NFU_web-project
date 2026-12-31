namespace NodeMind.Models.Entities;

public class Diagram
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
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

    public double ViewportX { get; set; } = 0;
    public double ViewportY { get; set; } = 0;
    public double ViewportZoom { get; set; } = 1.0;

    public bool IsPublic { get; set; } = false;
    public string? ShareToken { get; set; }
    public bool AllowPublicDownload { get; set; } = true;
    public bool IsListedInGallery { get; set; } = false;
    public DateTimeOffset? PublishedAt { get; set; }
    public long ShareViewCount { get; set; } = 0;
    public int ShareUniqueUserViewCount { get; set; } = 0;

    public int Revision { get; set; } = 1;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public User Owner { get; set; } = null!;
    public ICollection<DiagramNode> Nodes { get; set; } = new List<DiagramNode>();
    public ICollection<DiagramEdge> Edges { get; set; } = new List<DiagramEdge>();
    public ICollection<DiagramPermission> Permissions { get; set; } = new List<DiagramPermission>();
    public ICollection<DiagramShareView> ShareViews { get; set; } = new List<DiagramShareView>();
}
