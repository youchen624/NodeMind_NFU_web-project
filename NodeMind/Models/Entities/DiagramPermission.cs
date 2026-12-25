namespace NodeMind.Models.Entities;

public class DiagramPermission
{
    public int Id { get; set; }
    public Guid DiagramId { get; set; }
    public Guid UserId { get; set; }
    public string Role { get; set; } = "viewer";
    public Guid GrantedByUserId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public Diagram Diagram { get; set; } = null!;
    public User User { get; set; } = null!;
    public User GrantedByUser { get; set; } = null!;
}
