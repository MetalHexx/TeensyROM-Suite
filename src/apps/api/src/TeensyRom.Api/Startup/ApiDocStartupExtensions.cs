using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using Scalar.AspNetCore;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace TeensyRom.Api.Startup
{
    public static class ApiDocStartupExtensions
    {
        /// <summary>
        /// Adds and configures OpenAPI/Scalar with XML comments and custom UI options.
        /// </summary>
        public static IServiceCollection AddApiDocs(this IServiceCollection services)
        {
            var version = Assembly.GetExecutingAssembly()
                .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?
                .InformationalVersion ?? "0.0.0";

            //Needed to avoid adding patterns to nullable ints.
            services.ConfigureHttpJsonOptions(options =>
            {
                options.SerializerOptions.NumberHandling = JsonNumberHandling.Strict;
                options.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
            });

            services.AddOpenApi(options =>
            {
                options.AddDocumentTransformer((document, context, cancellationToken) =>
                {
                    document.Info.Title = $"TeensyRom.Api | v{version}";
                    document.Info.Version = version;
                    return Task.CompletedTask;
                });

                options.OpenApiVersion = OpenApiSpecVersion.OpenApi3_0;
                options.AddDocumentTransformer(KeepOpaqueJsonElementOpen);
                options.AddDocumentTransformer(WriteNullableReferencesAsAllOf);
            });

            return services;
        }

        /// <summary>
        /// A <c>JsonElement?</c> property carries arbitrary JSON. ASP.NET Core exports it as a
        /// <c>oneOf</c> of a null type and the <c>JsonElement</c> component, which the client generator
        /// turns into a type-less property with converters that do not compile. Replacing it with an
        /// open schema (any JSON, null included) gives the generator the <c>any</c> it produced before.
        /// </summary>
        private static Task KeepOpaqueJsonElementOpen(
            OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken cancellationToken)
        {
            foreach (var schema in document.Components?.Schemas?.Values ?? [])
            {
                if (schema.Properties is not { } properties) continue;

                foreach (var name in properties.Keys.ToList())
                {
                    var isNullableJsonElement = properties[name].OneOf?
                        .OfType<OpenApiSchemaReference>()
                        .Any(reference => reference.Reference.Id == nameof(JsonElement)) == true;

                    if (isNullableJsonElement)
                    {
                        properties[name] = new OpenApiSchema { Description = properties[name].Description };
                    }
                }
            }

            // Every use of the JsonElement component is now an open schema, so it is left unreferenced; drop it
            // so no client generates a JsonElement class that clashes with System.Text.Json.JsonElement.
            document.Components?.Schemas?.Remove(nameof(JsonElement));

            return Task.CompletedTask;
        }

        /// <summary>
        /// .NET 11 writes a nullable <c>$ref</c> as <c>oneOf: [null, $ref]</c>. NSwag reads that as a new
        /// wrapper class instead of the referenced type (a nullable enum becomes a class), so this rewrites
        /// each such schema to <c>allOf: [$ref]</c> with <c>nullable: true</c>, the OpenAPI 3.0 idiom both
        /// NSwag and openapi-generator understand. It walks component schemas (and their properties, array
        /// items and nested schemas), component and operation parameters, and the request-body and response
        /// content of each operation. A shape reached some other way is not rewritten; the
        /// <c>Document_HasNoOneOfAnywhere</c> test is the guard that catches one.
        /// </summary>
        private static Task WriteNullableReferencesAsAllOf(
            OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken cancellationToken)
        {
            var visited = new HashSet<IOpenApiSchema>(ReferenceEqualityComparer.Instance);

            foreach (var schema in (document.Components?.Schemas?.Keys.ToList() ?? []))
            {
                document.Components!.Schemas![schema] = RewriteNullableReferences(document.Components.Schemas[schema], visited);
            }

            foreach (var parameter in document.Components?.Parameters?.Values ?? [])
            {
                if (parameter is OpenApiParameter p && p.Schema is { } ps) p.Schema = RewriteNullableReferences(ps, visited);
            }

            foreach (var operation in document.Paths.Values.SelectMany(path => path.Operations?.Values ?? Enumerable.Empty<OpenApiOperation>()))
            {
                foreach (var parameter in operation.Parameters ?? [])
                {
                    if (parameter is OpenApiParameter p && p.Schema is { } ps) p.Schema = RewriteNullableReferences(ps, visited);
                }

                RewriteContent(operation.RequestBody?.Content, visited);

                foreach (var response in operation.Responses?.Values ?? Enumerable.Empty<IOpenApiResponse>())
                {
                    RewriteContent(response.Content, visited);
                }
            }

            return Task.CompletedTask;
        }

        private static void RewriteContent(IDictionary<string, IOpenApiMediaType>? content, HashSet<IOpenApiSchema> visited)
        {
            foreach (var media in content?.Values ?? [])
            {
                if (media is OpenApiMediaType concrete && concrete.Schema is { } schema) concrete.Schema = RewriteNullableReferences(schema, visited);
            }
        }

        private static IOpenApiSchema RewriteNullableReferences(IOpenApiSchema schema, HashSet<IOpenApiSchema> visited)
        {
            if (schema is not OpenApiSchema concrete) return schema;

            if (concrete.OneOf is { Count: 2 } oneOf)
            {
                var reference = oneOf.OfType<OpenApiSchemaReference>().SingleOrDefault();
                var nullOnly = oneOf.OfType<OpenApiSchema>().SingleOrDefault(IsNullOnly);

                if (reference is not null && nullOnly is not null)
                {
                    // Type = Null beside AllOf is only right because the OpenAPI 3.0 writer emits it as
                    // `nullable: true`. Revisit this if the 3.0 pin is lifted.
                    return new OpenApiSchema
                    {
                        AllOf = [reference],
                        Type = JsonSchemaType.Null,
                        Description = concrete.Description
                    };
                }
            }

            if (!visited.Add(concrete)) return schema;

            if (concrete.Properties is { } properties)
            {
                foreach (var name in properties.Keys.ToList())
                {
                    properties[name] = RewriteNullableReferences(properties[name], visited);
                }
            }

            if (concrete.Items is { } items) concrete.Items = RewriteNullableReferences(items, visited);
            if (concrete.AdditionalProperties is { } additional) concrete.AdditionalProperties = RewriteNullableReferences(additional, visited);

            foreach (var list in new[] { concrete.AllOf, concrete.AnyOf, concrete.OneOf })
            {
                if (list is null) continue;
                for (var i = 0; i < list.Count; i++) list[i] = RewriteNullableReferences(list[i], visited);
            }

            return schema;
        }

        private static bool IsNullOnly(OpenApiSchema schema) =>
            schema.Type == JsonSchemaType.Null ||
            (schema.Type is null && schema.Enum is { Count: 1 } values && values[0] is null);

        /// <summary>
        /// Maps OpenAPI and Scalar endpoints with custom UI options.
        /// </summary>
        public static WebApplication MapApiDocs(this WebApplication app)
        {
            var version = Assembly.GetExecutingAssembly()
                .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?
                .InformationalVersion ?? "0.0.0";

            app.MapOpenApi();
            app.MapScalarApiReference(options =>
            {
                options
                    .WithTitle($"TeensyROM API v{version}")
                    .WithTheme(ScalarTheme.Laserwave)
                    // Local desktop app: Scalar 3 adds a hosting promo toolbar, Agent chat and telemetry; keep 2.4.3 parity.
                    .HideDeveloperTools()
                    .DisableAgent()
                    .DisableTelemetry();
            });
            return app;
        }
    }
}