namespace NodeMind.Options;

public class SiteOptions
{
    public const string SectionName = "Site";

    public string PublicBaseUrl { get; set; } = "https://nodemind.bkhome.cc";

    public string GetNormalizedPublicBaseUrl()
    {
        string raw = (PublicBaseUrl ?? string.Empty).Trim().TrimEnd('/');
        if (Uri.TryCreate(raw, UriKind.Absolute, out var uri) &&
            (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
        {
            return $"{uri.Scheme}://{uri.Authority}";
        }
        return "https://nodemind.bkhome.cc";
    }
}
