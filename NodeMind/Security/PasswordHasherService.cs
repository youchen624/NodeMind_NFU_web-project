using System.Security.Cryptography;
using System.Text;
using Konscious.Security.Cryptography;
using Microsoft.Extensions.Options;
using NodeMind.Options;

namespace NodeMind.Security;

public class PasswordHasherService
{
    private readonly SecurityOptions _options;

    public PasswordHasherService(IOptions<SecurityOptions> options)
    {
        _options = options.Value;
    }

    public (string HashBase64, string SaltBase64) HashPassword(string password)
    {
        if (string.IsNullOrEmpty(_options.PasswordPepper))
        {
            throw new InvalidOperationException("Security:PasswordPepper (or SECURITY__PASSWORD_PEPPER) must be configured.");
        }

        byte[] salt = RandomNumberGenerator.GetBytes(16);
        byte[] hash = ComputeArgon2idHash(password, salt);

        return (Convert.ToBase64String(hash), Convert.ToBase64String(salt));
    }

    public bool VerifyPassword(string password, string storedHashBase64, string storedSaltBase64)
    {
        if (string.IsNullOrEmpty(_options.PasswordPepper))
        {
            throw new InvalidOperationException("Security:PasswordPepper (or SECURITY__PASSWORD_PEPPER) must be configured.");
        }

        byte[] expectedHash;
        byte[] salt;
        try
        {
            expectedHash = Convert.FromBase64String(storedHashBase64);
            salt = Convert.FromBase64String(storedSaltBase64);
        }
        catch (FormatException)
        {
            return false;
        }

        byte[] actualHash = ComputeArgon2idHash(password, salt);
        return CryptographicOperations.FixedTimeEquals(actualHash, expectedHash);
    }

    private byte[] ComputeArgon2idHash(string password, byte[] salt)
    {
        byte[] passwordBytes = Encoding.UTF8.GetBytes(password);
        byte[] pepperBytes = Encoding.UTF8.GetBytes(_options.PasswordPepper);

        using var argon2 = new Argon2id(passwordBytes)
        {
            Salt = salt,
            KnownSecret = pepperBytes,
            MemorySize = _options.Argon2MemorySizeKb,
            Iterations = _options.Argon2Iterations,
            DegreeOfParallelism = _options.Argon2DegreeOfParallelism
        };

        return argon2.GetBytes(_options.Argon2HashLength);
    }
}
