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
                    .WithTheme(ScalarTheme.Laserwave);
            });
            return app;
        }
    }
}