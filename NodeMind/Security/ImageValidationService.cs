using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using NodeMind.Options;

namespace NodeMind.Security;

public class ImageValidationService
{
    private static readonly Regex SafeFileNameRegex = new(@"^[a-f0-9]{32}\.(png|jpg|jpeg|webp|gif)$", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    private static readonly Dictionary<string, string> ExtensionToMime = new(StringComparer.OrdinalIgnoreCase)
    {
        [".png"] = "image/png",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".webp"] = "image/webp",
        [".gif"] = "image/gif"
    };

    private readonly StorageOptions _storageOptions;
    private readonly IWebHostEnvironment _env;

    public ImageValidationService(IOptions<StorageOptions> storageOptions, IWebHostEnvironment env)
    {
        _storageOptions = storageOptions.Value;
        _env = env;
    }

    public string GetUploadRootPath()
    {
        string path = _storageOptions.UploadPath;
        if (string.IsNullOrWhiteSpace(path))
        {
            path = "App_Data/uploads";
        }

        return Path.IsPathRooted(path)
            ? path
            : Path.GetFullPath(Path.Combine(_env.ContentRootPath, path));
    }

    public async Task<(bool Ok, string? ErrorCode, string? SavedFileName, string? ContentType)> SaveValidatedImageAsync(
        Guid diagramId, IFormFile file, CancellationToken cancellationToken = default)
    {
        if (file is null || file.Length == 0)
        {
            return (false, "IMAGE_EMPTY", null, null);
        }

        if (file.Length > _storageOptions.MaxImageBytes)
        {
            return (false, "IMAGE_TOO_LARGE", null, null);
        }

        string ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (ext == ".svg" || ext == ".svgz")
        {
            return (false, "IMAGE_SVG_FORBIDDEN", null, null);
        }

        if (!ExtensionToMime.TryGetValue(ext, out string? mimeType))
        {
            return (false, "IMAGE_UNSUPPORTED_FORMAT", null, null);
        }

        byte[] header = new byte[12];
        int bytesRead;
        await using (Stream stream = file.OpenReadStream())
        {
            bytesRead = await stream.ReadAsync(header.AsMemory(0, header.Length), cancellationToken);
        }

        if (!ValidateMagicBytes(ext, header, bytesRead))
        {
            return (false, "IMAGE_INVALID_SIGNATURE", null, null);
        }

        string diagramDir = Path.Combine(GetUploadRootPath(), diagramId.ToString("N"));
        Directory.CreateDirectory(diagramDir);

        string safeName = $"{Guid.NewGuid():N}{ext}";
        string fullPath = Path.Combine(diagramDir, safeName);

        await using (var fs = new FileStream(fullPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            await file.CopyToAsync(fs, cancellationToken);
        }

        return (true, null, safeName, mimeType);
    }

    public (bool Ok, string? FullPath, string? ContentType) ResolveImageFile(Guid diagramId, string fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName) ||
            Path.GetFileName(fileName) != fileName ||
            !SafeFileNameRegex.IsMatch(fileName))
        {
            return (false, null, null);
        }

        string ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (!ExtensionToMime.TryGetValue(ext, out string? mimeType))
        {
            return (false, null, null);
        }

        string root = Path.GetFullPath(GetUploadRootPath())
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string fullPath = Path.GetFullPath(Path.Combine(root, diagramId.ToString("N"), fileName));
        if (!fullPath.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
        {
            return (false, null, null);
        }

        return (true, fullPath, mimeType);
    }

    public void CopyDiagramImages(Guid sourceDiagramId, Guid targetDiagramId)
    {
        string sourceDir = Path.Combine(GetUploadRootPath(), sourceDiagramId.ToString("N"));
        if (!Directory.Exists(sourceDir))
        {
            return;
        }

        string targetDir = Path.Combine(GetUploadRootPath(), targetDiagramId.ToString("N"));
        Directory.CreateDirectory(targetDir);

        foreach (string file in Directory.GetFiles(sourceDir))
        {
            string fileName = Path.GetFileName(file);
            if (SafeFileNameRegex.IsMatch(fileName))
            {
                File.Copy(file, Path.Combine(targetDir, fileName), overwrite: true);
            }
        }
    }

    public void DeleteDiagramImages(Guid diagramId)
    {
        string dir = Path.Combine(GetUploadRootPath(), diagramId.ToString("N"));
        if (Directory.Exists(dir))
        {
            try
            {
                Directory.Delete(dir, recursive: true);
            }
            catch
            {
                // Ignore cleanup failure when files are transiently locked
            }
        }
    }

    public async Task<(bool Ok, string? ErrorCode, string? SavedFileName, string? ContentType)> SaveValidatedAvatarAsync(
        Guid userId, IFormFile file, CancellationToken cancellationToken = default)
    {
        if (file is null || file.Length == 0)
        {
            return (false, "IMAGE_EMPTY", null, null);
        }

        if (file.Length > _storageOptions.MaxImageBytes)
        {
            return (false, "IMAGE_TOO_LARGE", null, null);
        }

        string ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (ext == ".svg" || ext == ".svgz")
        {
            return (false, "IMAGE_SVG_FORBIDDEN", null, null);
        }

        if (!ExtensionToMime.TryGetValue(ext, out string? mimeType))
        {
            return (false, "IMAGE_UNSUPPORTED_FORMAT", null, null);
        }

        byte[] header = new byte[12];
        int bytesRead;
        await using (Stream stream = file.OpenReadStream())
        {
            bytesRead = await stream.ReadAsync(header.AsMemory(0, header.Length), cancellationToken);
        }

        if (!ValidateMagicBytes(ext, header, bytesRead))
        {
            return (false, "IMAGE_INVALID_SIGNATURE", null, null);
        }

        string avatarDir = Path.Combine(GetUploadRootPath(), "avatars", userId.ToString("N"));
        Directory.CreateDirectory(avatarDir);

        string safeName = $"{Guid.NewGuid():N}{ext}";
        string fullPath = Path.Combine(avatarDir, safeName);

        await using (var fs = new FileStream(fullPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            await file.CopyToAsync(fs, cancellationToken);
        }

        return (true, null, safeName, mimeType);
    }

    public (bool Ok, string? FullPath, string? ContentType) ResolveAvatarFile(Guid userId, string fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName) ||
            Path.GetFileName(fileName) != fileName ||
            !SafeFileNameRegex.IsMatch(fileName))
        {
            return (false, null, null);
        }

        string ext = Path.GetExtension(fileName).ToLowerInvariant();
        if (!ExtensionToMime.TryGetValue(ext, out string? mimeType))
        {
            return (false, null, null);
        }

        string root = Path.GetFullPath(Path.Combine(GetUploadRootPath(), "avatars"))
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string fullPath = Path.GetFullPath(Path.Combine(root, userId.ToString("N"), fileName));
        if (!fullPath.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
        {
            return (false, null, null);
        }

        return (true, fullPath, mimeType);
    }

    public void DeleteAvatarFile(Guid userId, string? fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName)) return;
        var resolved = ResolveAvatarFile(userId, fileName);
        if (resolved.Ok && resolved.FullPath is not null)
        {
            try { File.Delete(resolved.FullPath); } catch { }
        }
    }

    public void DeleteUserAvatars(Guid userId)
    {
        string dir = Path.Combine(GetUploadRootPath(), "avatars", userId.ToString("N"));
        if (Directory.Exists(dir))
        {
            try { Directory.Delete(dir, recursive: true); } catch { }
        }
    }

    private static bool ValidateMagicBytes(string ext, byte[] header, int bytesRead)
    {
        return ext switch
        {
            ".png" => bytesRead >= 8 &&
                      header[0] == 0x89 && header[1] == 0x50 && header[2] == 0x4E && header[3] == 0x47 &&
                      header[4] == 0x0D && header[5] == 0x0A && header[6] == 0x1A && header[7] == 0x0A,
            ".jpg" or ".jpeg" => bytesRead >= 3 &&
                      header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF,
            ".gif" => bytesRead >= 6 &&
                      header[0] == 0x47 && header[1] == 0x49 && header[2] == 0x46 && header[3] == 0x38 &&
                      (header[4] == 0x37 || header[4] == 0x39) && header[5] == 0x61,
            ".webp" => bytesRead >= 12 &&
                      header[0] == 0x52 && header[1] == 0x49 && header[2] == 0x46 && header[3] == 0x46 &&
                      header[8] == 0x57 && header[9] == 0x45 && header[10] == 0x42 && header[11] == 0x50,
            _ => false
        };
    }
}
