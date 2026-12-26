namespace NodeMind.Options;

public class LegalOptions
{
    public const string SectionName = "Legal";

    public string OperatorName { get; set; } = "圖網 NodeMind";
    public string ContactEmail { get; set; } = string.Empty;
    public string EffectiveDate { get; set; } = "2026-12-26";
    public string GoverningLaw { get; set; } = string.Empty;
}
