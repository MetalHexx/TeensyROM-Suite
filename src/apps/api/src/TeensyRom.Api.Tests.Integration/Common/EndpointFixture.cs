using System.Net.Http.Headers;
using Microsoft.Extensions.DependencyInjection;
using TeensyRom.Core.Abstractions;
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
}
