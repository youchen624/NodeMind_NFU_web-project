namespace NodeMind.Models.Entities;

public class User
{
    public Guid Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string? DisplayName { get; set; }
    public string PublicProfileSlug { get; set; } = string.Empty;
    public string? Bio { get; set; }
    public string? AvatarFileName { get; set; }
    public string? PasswordHash { get; set; }
    public string? PasswordSalt { get; set; }

    public string? GoogleSubjectId { get; set; }
    public string? GoogleEmail { get; set; }
    public string? GooglePictureUrl { get; set; }

    public string? ActiveSessionTokenHash { get; set; }
    public DateTime? SessionLastSeenAt { get; set; }

    public string? RegisterDeviceHash { get; set; }
    public string? RegisterDeviceTokenHash { get; set; }

    public string PreferredTheme { get; set; } = "dark";
    public string PreferredLanguage { get; set; } = "zh-TW";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public ICollection<Diagram> OwnedDiagrams { get; set; } = new List<Diagram>();
    public ICollection<DiagramPermission> DiagramPermissions { get; set; } = new List<DiagramPermission>();
    public ICollection<DiagramPermission> GrantedPermissions { get; set; } = new List<DiagramPermission>();
    public ICollection<DiagramShareView> DiagramShareViews { get; set; } = new List<DiagramShareView>();
}
