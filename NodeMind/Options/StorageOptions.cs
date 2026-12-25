namespace NodeMind.Options;

public class StorageOptions
{
    public const string SectionName = "Storage";

    public string UploadPath { get; set; } = "App_Data/uploads";
    public string DataProtectionKeysPath { get; set; } = "App_Data/dataprotection-keys";
    public long MaxImageBytes { get; set; } = 10 * 1024 * 1024;
}
