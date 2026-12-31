using System.ComponentModel.DataAnnotations;

namespace NodeMind.Models.Dtos;

public class DiagramPermissionsSummaryDto
{
    public Guid DiagramId { get; set; }
    public bool IsPublic { get; set; }
    public bool IsListedInGallery { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
    public string? ShareToken { get; set; }
    public bool AllowPublicDownload { get; set; }
    public long ShareViewCount { get; set; }
    public int ShareUniqueUserViewCount { get; set; }
    public List<PermissionEntryDto> Permissions { get; set; } = new();
}

public class PermissionEntryDto
{
    public int Id { get; set; }
    public Guid UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string Role { get; set; } = "viewer";
    public DateTime CreatedAt { get; set; }
}

public class UpsertPermissionRequest
{
    [Required]
    public string Identifier { get; set; } = string.Empty; // Username or Email

    [Required]
    public string Role { get; set; } = "viewer"; // viewer | editor
}

public class UpdateShareSettingsRequest
{
    public bool IsPublic { get; set; }
    public bool IsListedInGallery { get; set; } = false;
    public bool AllowPublicDownload { get; set; } = true;
    public bool RegenerateToken { get; set; } = false;
}
