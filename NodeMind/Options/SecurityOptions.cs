namespace NodeMind.Options;

public class SecurityOptions
{
    public const string SectionName = "Security";

    public string PasswordPepper { get; set; } = string.Empty;
    public string SessionSigningKey { get; set; } = string.Empty;

    public int Argon2MemorySizeKb { get; set; } = 65536;
    public int Argon2Iterations { get; set; } = 3;
    public int Argon2DegreeOfParallelism { get; set; } = 2;
    public int Argon2HashLength { get; set; } = 32;

    public int SessionIdleTimeoutMinutes { get; set; } = 30;
    public bool AllowForceTakeoverWithPassword { get; set; } = false;
    public bool StrictDeviceRegister { get; set; } = true;
    public bool StrictDeviceFingerprintCheck { get; set; } = true;
    public int DeviceCookieDays { get; set; } = 365;
}

public class GoogleAuthOptions
{
    public const string SectionName = "Authentication:Google";

    public string ClientId { get; set; } = string.Empty;
    public string ClientSecret { get; set; } = string.Empty;
    public bool AllowLegacyPasswordLogin { get; set; } = false;

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(ClientId) &&
        !string.IsNullOrWhiteSpace(ClientSecret);
}
