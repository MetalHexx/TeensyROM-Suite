using System.Net.Http.Headers;
using Microsoft.Extensions.DependencyInjection;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;
using TeensyRom.Core.Storage;

namespace TeensyRom.Api.Tests.Integration.Common
{
    /// <summary>Boots the engine with no devices at all, so every device lookup answers "unknown device".</summary>
    public class EndpointFixture : IDisposable
    {
        public TrClient Client
        {
            get
            {
                var httpClient = _factory.CreateClient(new WebApplicationFactoryClientOptions
                {
                    AllowAutoRedirect = false
                });

                httpClient.Timeout = TimeSpan.FromMinutes(10);
                httpClient.DefaultRequestHeaders.CacheControl = new CacheControlHeaderValue
                {
                    NoCache = true,
                    NoStore = true,
                    MustRevalidate = true
                };

                return new TrClient(httpClient);
            }
        }

        public IServiceProvider Services => _factory.Services;

        private readonly WebApplicationFactory<Program> _factory;

        public EndpointFixture()
        {
            _factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder =>
                {
                    builder.ConfigureServices(services =>
                    {
                        var settingsServiceDescriptor = services.FirstOrDefault(d => d.ServiceType == typeof(SettingsService));
                        if (settingsServiceDescriptor != null)
                        {
                            services.Remove(settingsServiceDescriptor);
                        }
                        var iSettingsServiceDescriptor = services.FirstOrDefault(d => d.ServiceType == typeof(ISettingsService));
                        if (iSettingsServiceDescriptor != null)
                        {
                            services.Remove(iSettingsServiceDescriptor);
                        }

                        services.AddSingleton<SettingsService, TestSettingsService>();
                        services.AddSingleton<ISettingsService>(sp => sp.GetRequiredService<SettingsService>());

                        // No device discovery: the engine never opens a serial port or scans the network.
                        var deviceManagerDescriptor = services.FirstOrDefault(d => d.ServiceType == typeof(IDeviceConnectionManager));
                        if (deviceManagerDescriptor != null)
                        {
                            services.Remove(deviceManagerDescriptor);
                        }
                        services.AddSingleton<IDeviceConnectionManager>(sp =>
                            new FakeDeviceConnectionManager(sp.GetRequiredService<IStorageFactory>(), deviceCount: 0));
                    });
                });
        }

        public void Dispose() => _factory.Dispose();
    }

    /// <summary>
    /// The settings service the test fixtures register in place of the engine's own. It behaves the same.
    /// </summary>
    public class TestSettingsService(ILoggingService log) : SettingsService(log)
    {
    }
}
