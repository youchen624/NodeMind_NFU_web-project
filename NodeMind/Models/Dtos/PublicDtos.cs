namespace NodeMind.Models.Dtos;

/// <summary>
/// Strictly isolated public author summary (NEVER includes Email, GoogleSubjectId, PasswordHash, or internal UserId).
/// </summary>
public class PublicAuthorSummaryDto
{
    public string DisplayName { get; set; } = string.Empty;
    public string Slug { get; set; } = string.Empty;
    public string? AvatarUrl { get; set; }
}

/// <summary>
/// Lightweight card projection for public gallery listings (no nodes/edges JSON payload).
/// </summary>
public class PublicDiagramCardDto
{
    public Guid Id { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int NodeCount { get; set; }
    public int EdgeCount { get; set; }
    public string ShareToken { get; set; } = string.Empty;
    public bool AllowPublicDownload { get; set; }
    public long ShareViewCount { get; set; }
    public int ShareUniqueUserViewCount { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public PublicAuthorSummaryDto Author { get; set; } = new();
    public bool IsOwner { get; set; }
}

public class PagedPublicDiagramsResponse
{
    public List<PublicDiagramCardDto> Items { get; set; } = new();
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 12;
    public int TotalCount { get; set; }
    public int TotalPages { get; set; }
    public string? Query { get; set; }
    public string Sort { get; set; } = "published";
}

/// <summary>
/// Strictly isolated public user profile payload for /api/public/users/{slug} and /u/{slug}.
/// </summary>
public class PublicProfileResponseDto
{
    public string DisplayName { get; set; } = string.Empty;
    public string Slug { get; set; } = string.Empty;
    public string? Bio { get; set; }
    public string? AvatarUrl { get; set; }
    public int PublishedDiagramCount { get; set; }
}

public class PublicProfilePageViewModel
{
    public string DisplayName { get; set; } = string.Empty;
    public string Slug { get; set; } = string.Empty;
    public string? Bio { get; set; }
    public string? AvatarUrl { get; set; }
    public int PublishedDiagramCount { get; set; }
}
