namespace NodeMind.Models.Entities;

public class DiagramNode
{
    public Guid Id { get; set; }
    public Guid DiagramId { get; set; }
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
    public double Width { get; set; } = 180;
    public double Height { get; set; } = 80;
    public int ZIndex { get; set; } = 0;

    public string FillColor { get; set; } = "#1e293b";
    public string TextColor { get; set; } = "#f1f5f9";
    public string BorderColor { get; set; } = "#38bdf8";
    public double BorderWidth { get; set; } = 2;
    public string BorderStyle { get; set; } = "solid";
    public double BorderRadius { get; set; } = 8;
    public int FontSize { get; set; } = 14;

    public bool IsCollapsed { get; set; } = false;
    public double? CollapsedWidth { get; set; }
    public double? CollapsedHeight { get; set; }
    public double InnerViewX { get; set; } = 0;
    public double InnerViewY { get; set; } = 0;
    public double InnerViewZoom { get; set; } = 1.0;
    public bool ShowChildBadge { get; set; } = true;
    public bool IsChecked { get; set; } = false;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public Diagram Diagram { get; set; } = null!;
    public DiagramNode? ParentNode { get; set; }
    public ICollection<DiagramNode> ChildNodes { get; set; } = new List<DiagramNode>();
    public ICollection<DiagramEdge> OutgoingEdges { get; set; } = new List<DiagramEdge>();
    public ICollection<DiagramEdge> IncomingEdges { get; set; } = new List<DiagramEdge>();
}
