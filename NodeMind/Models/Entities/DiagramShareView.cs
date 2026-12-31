namespace NodeMind.Models.Entities;

public class DiagramShareView
{
    public Guid DiagramId { get; set; }
    public Guid UserId { get; set; }
    public DateTime FirstViewedAt { get; set; } = DateTime.UtcNow;
    public DateTime LastViewedAt { get; set; } = DateTime.UtcNow;
    public int ViewCount { get; set; } = 1;

    public Diagram Diagram { get; set; } = null!;
    public User User { get; set; } = null!;
}
