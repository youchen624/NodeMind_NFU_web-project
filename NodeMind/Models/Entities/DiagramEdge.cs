namespace NodeMind.Models.Entities;

public class DiagramEdge
{
    public Guid Id { get; set; }
    public Guid DiagramId { get; set; }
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

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public Diagram Diagram { get; set; } = null!;
    public DiagramNode SourceNode { get; set; } = null!;
    public DiagramNode TargetNode { get; set; } = null!;
}
