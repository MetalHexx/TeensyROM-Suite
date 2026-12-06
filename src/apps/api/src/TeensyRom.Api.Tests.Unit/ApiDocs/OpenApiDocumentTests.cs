using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace TeensyRom.Api.Tests.Unit.ApiDocs;

/// <summary>
/// Boots the API in-process (no port, no cartridge: hosted services are removed; the per-process TestHome keeps it off the real home) and checks the generated
/// OpenAPI document and the Scalar page. The document must stay OpenAPI 3.0 because the frontend client
/// generator's input depends on it.
/// </summary>
[Collection(ApiHostCollection.Name)]
public sealed class OpenApiDocumentTests : IClassFixture<OpenApiDocumentTests.ApiFactory>
{
    private readonly ApiFactory _factory;

    public OpenApiDocumentTests(ApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Document_IsOpenApi30()
    {
        using var document = await GetDocument();

        document.RootElement.GetProperty("openapi").GetString().Should().StartWith("3.0");
    }

    [Theory]
    [InlineData("recentCompletions")]
    [InlineData("failures")]
    public async Task TransferJobDto_ListProperties_ReferenceTransferFileCompleted(string property)
    {
        using var document = await GetDocument();

        var items = document.RootElement
            .GetProperty("components").GetProperty("schemas")
            .GetProperty("TransferJobDto").GetProperty("properties")
            .GetProperty(property).GetProperty("items");

        items.GetProperty("$ref").GetString().Should().Be("#/components/schemas/TransferFileCompleted");
    }

    [Theory]
    [InlineData("DjSubtuneMemoryDto", "settings")]
    [InlineData("DjLoopMarkerDto", "settings")]
    [InlineData("DjSetRowDto", "host")]
    public async Task OpaqueJsonProperties_AreUntypedSchemas(string schemaName, string property)
    {
        // A JsonElement? property must stay an open schema: the client generator maps a oneOf of
        // [null, JsonElement] to a type-less property whose generated converters do not compile.
        using var document = await GetDocument();

        var schema = document.RootElement
            .GetProperty("components").GetProperty("schemas")
            .GetProperty(schemaName).GetProperty("properties")
            .GetProperty(property);

        schema.TryGetProperty("oneOf", out _).Should().BeFalse();
        schema.TryGetProperty("anyOf", out _).Should().BeFalse();
    }

    [Fact]
    public async Task NullableReference_IsAllOfWithNullable()
    {
        using var document = await GetDocument();

        var schema = document.RootElement
            .GetProperty("components").GetProperty("schemas")
            .GetProperty("GetHttpsStatusResponse").GetProperty("properties")
            .GetProperty("changeReason");

        schema.GetProperty("nullable").GetBoolean().Should().BeTrue();
        var allOf = schema.GetProperty("allOf").EnumerateArray().ToList();
        allOf.Should().ContainSingle();
        allOf[0].GetProperty("$ref").GetString().Should().Be("#/components/schemas/HttpsCertificateChangeReason");
        schema.TryGetProperty("oneOf", out _).Should().BeFalse();
    }

    [Fact]
    public async Task Document_HasNoOneOfAnywhere()
    {
        // .NET 11 writes a nullable $ref as oneOf [null, $ref]; NSwag reads that as a new class.
        // This is a tripwire: a future polymorphic DTO that legitimately needs oneOf would have to relax it.
        using var document = await GetDocument();

        FindOneOf(document.RootElement, "#").Should().BeEmpty();
    }

    private static List<string> FindOneOf(JsonElement element, string path)
    {
        var found = new List<string>();
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in element.EnumerateObject())
                {
                    if (property.Name == "oneOf") found.Add($"{path}/oneOf");
                    found.AddRange(FindOneOf(property.Value, $"{path}/{property.Name}"));
                }
                break;
            case JsonValueKind.Array:
                var index = 0;
                foreach (var item in element.EnumerateArray())
                {
                    found.AddRange(FindOneOf(item, $"{path}/{index++}"));
                }
                break;
        }
        return found;
    }

    [Fact]
    public async Task Document_HasNoDanglingSchemaReferences()
    {
        // KeepOpaqueJsonElementOpen removes the JsonElement component, so any $ref left pointing at it
        // (or at any other missing schema) would break client generation.
        using var document = await GetDocument();

        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");
        var dangling = FindSchemaRefs(document.RootElement)
            .Where(id => !schemas.TryGetProperty(id, out _))
            .Distinct()
            .ToList();

        dangling.Should().BeEmpty();
    }

    private static List<string> FindSchemaRefs(JsonElement element)
    {
        const string prefix = "#/components/schemas/";
        var found = new List<string>();
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in element.EnumerateObject())
                {
                    if (property.Name == "$ref" && property.Value.ValueKind == JsonValueKind.String
                        && property.Value.GetString() is { } reference && reference.StartsWith(prefix))
                    {
                        found.Add(reference[prefix.Length..]);
                    }
                    else
                    {
                        found.AddRange(FindSchemaRefs(property.Value));
                    }
                }
                break;
            case JsonValueKind.Array:
                foreach (var item in element.EnumerateArray())
                {
                    found.AddRange(FindSchemaRefs(item));
                }
                break;
        }
        return found;
    }

    [Fact]
    public async Task Document_HasNoJsonElementComponent()
    {
        // Nothing references it once opaque properties are open schemas, and a generated JsonElement class
        // would clash with System.Text.Json.JsonElement in every client that imports the generated namespace.
        using var document = await GetDocument();

        document.RootElement.GetProperty("components").GetProperty("schemas")
            .TryGetProperty("JsonElement", out _).Should().BeFalse();
    }

    [Fact]
    public async Task ScalarReference_IsServed()
    {
        using var client = _factory.CreateClient();

        var response = await client.GetAsync("/scalar/v1");

        response.StatusCode.Should().Be(System.Net.HttpStatusCode.OK);
        response.Content.Headers.ContentType.Should().NotBeNull();
        response.Content.Headers.ContentType!.MediaType.Should().Be("text/html");
    }

    [Fact]
    public async Task ScalarReference_HidesDeveloperToolsAgentAndTelemetry()
    {
        // Scalar 3 shows a hosting promo toolbar on localhost, an AI agent chat and telemetry by default;
        // none of that belongs in a local desktop app.
        using var client = _factory.CreateClient();

        var html = await client.GetStringAsync("/scalar/v1");

        html.Should().Contain("\"showDeveloperTools\":\"never\"");
        html.Should().Contain("\"telemetry\":false");
        html.Should().Contain("\"agent\":{\"disabled\":true");
    }

    private async Task<JsonDocument> GetDocument()
    {
        using var client = _factory.CreateClient();
        var json = await client.GetStringAsync("/openapi/v1.json");
        return JsonDocument.Parse(json);
    }

    public sealed class ApiFactory : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.ConfigureServices(services =>
            {
                foreach (var hosted in services.Where(d => d.ServiceType == typeof(IHostedService)).ToList())
                {
                    services.Remove(hosted);
                }
            });
        }
    }
}
