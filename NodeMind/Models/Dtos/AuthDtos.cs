using System.ComponentModel.DataAnnotations;

namespace NodeMind.Models.Dtos;

public class RegisterRequest
{
    [Required, StringLength(50, MinimumLength = 3)]
    public string Username { get; set; } = string.Empty;

    [Required, EmailAddress, StringLength(150)]
    public string Email { get; set; } = string.Empty;

    [Required, StringLength(128, MinimumLength = 8)]
    public string Password { get; set; } = string.Empty;

    public string? DeviceToken { get; set; }
    public string? DeviceFingerprint { get; set; }
    public string? PreferredTheme { get; set; }
    public string? PreferredLanguage { get; set; }
}

public class LoginRequest
{
    [Required]
    public string Identifier { get; set; } = string.Empty;

    [Required]
    public string Password { get; set; } = string.Empty;

    public bool ForceTakeover { get; set; } = false;
}

public class UpdatePreferencesRequest
{
    public string? PreferredTheme { get; set; }
    public string? PreferredLanguage { get; set; }
}

public class UpdateProfileRequest
{
    [StringLength(60)]
    public string? DisplayName { get; set; }

    [Required, StringLength(50, MinimumLength = 3)]
    public string Username { get; set; } = string.Empty;

    [Required, EmailAddress, StringLength(150)]
    public string Email { get; set; } = string.Empty;

    [StringLength(500)]
    public string? Bio { get; set; }

    [StringLength(40)]
    public string? PublicProfileSlug { get; set; }

    public string? CurrentPassword { get; set; }
}

public class ChangePasswordRequest
{
    [Required]
    public string CurrentPassword { get; set; } = string.Empty;

    [Required, StringLength(128, MinimumLength = 8)]
    public string NewPassword { get; set; } = string.Empty;
}

public class DeleteAccountRequest
{
    public string? CurrentPassword { get; set; }
    public string? ConfirmText { get; set; }
}

public class UserProfileDto
{
    public Guid Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string? DisplayName { get; set; }
    public string PublicProfileSlug { get; set; } = string.Empty;
    public string? Bio { get; set; }
    public string? AvatarFileName { get; set; }
    public string? GoogleEmail { get; set; }
    public string? GooglePictureUrl { get; set; }
    public bool IsGoogleBound { get; set; }
    public bool HasLocalPassword { get; set; }
    public string PreferredTheme { get; set; } = "dark";
    public string PreferredLanguage { get; set; } = "zh-TW";
}

public class UserFullProfileDto : UserProfileDto
{
    public DateTime CreatedAt { get; set; }
    public DateTime? SessionLastSeenAt { get; set; }
    public int SessionIdleTimeoutMinutes { get; set; }
    public bool HasRegisteredDevice { get; set; }
    public int OwnedCount { get; set; }
    public int SharedCount { get; set; }
    public int PublicCount { get; set; }
}
