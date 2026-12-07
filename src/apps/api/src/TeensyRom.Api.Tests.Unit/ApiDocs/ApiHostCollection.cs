namespace TeensyRom.Api.Tests.Unit.ApiDocs;

/// <summary>
/// Tests that boot <c>Program</c> in-process share one per-process TestHome, and every host writes its
/// Settings.json at startup. Running these classes one at a time stops two hosts from writing the file together.
/// </summary>
[CollectionDefinition(Name, DisableParallelization = true)]
public sealed class ApiHostCollection
{
    public const string Name = "ApiHost";
}
