using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using TeensyRom.Core.Common;

namespace TeensyRom.Api.Tests.Unit.ApiDocs;

/// <summary>
/// Boots the API in-process (no port, no cartridge: hosted services are removed) and checks the generated
/// OpenAPI document and the Scalar page. The document must stay OpenAPI 3.0 because the frontend client
/// generator's input depends on it.
/// </summary>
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
    public async Task ScalarReference_IsServed()
    {
        using var client = _factory.CreateClient();

        var response = await client.GetAsync("/scalar/v1");

        response.StatusCode.Should().Be(System.Net.HttpStatusCode.OK);
        response.Content.Headers.ContentType?.MediaType.Should().Be("text/html");
    }

    private async Task<JsonDocument> GetDocument()
    {
        using var client = _factory.CreateClient();
        var json = await client.GetStringAsync("/openapi/v1.json");
        return JsonDocument.Parse(json);
    }

    public sealed class ApiFactory : WebApplicationFactory<Program>
    {
        private readonly string _home = Path.Combine(Path.GetTempPath(), $"teensyrom-apidocs-test-{Guid.NewGuid():N}");

        public ApiFactory()
        {
            Environment.SetEnvironmentVariable(TeensyRomHome.DataDirVariable, _home);
        }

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

        protected override void Dispose(bool disposing)
        {
            base.Dispose(disposing);
            try { Directory.Delete(_home, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }
}
