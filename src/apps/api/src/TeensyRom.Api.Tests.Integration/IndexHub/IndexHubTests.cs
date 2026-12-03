using System.Collections.Concurrent;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using TeensyRom.Api.Models;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Integration.IndexHub
{
    /// <summary>
    /// A client connected to the index hub hears about every change to a device's last-fully-indexed time,
    /// whichever caller saved it. Settings are saved directly - there is no hardware to run a real index.
    /// </summary>
    [Collection("Transfer")]
    public class IndexHubTests(TransferFixture f) : IAsyncLifetime
    {
        private const string DeviceId = "index-hub-test-device";
        private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(15);

        private readonly List<HubConnection> _connections = [];

        private IDeviceSettingsProvider Settings => f.Services.GetRequiredService<IDeviceSettingsProvider>();

        public Task InitializeAsync() => Task.CompletedTask;

        public async Task DisposeAsync()
        {
            foreach (var connection in _connections)
            {
                await connection.DisposeAsync();
            }

            Settings.RemoveDeviceSettings(DeviceId);
        }

        [Fact]
        public async Task SettingThenClearingTheIndexTime_PushesIndexedTrueThenFalse()
        {
            var messages = await ConnectAsync();
            var device = Settings.GetOrCreateDeviceSettings(DeviceId);

            Settings.SaveDeviceSettings(device with { IndexingStatus = new IndexingStatus { SdLastIndexed = DateTime.UtcNow } });
            await WaitUntilAsync(() => messages.Count == 1, "the indexed push");
            messages.TryPeek(out var set).Should().BeTrue();
            set.Should().Be(new IndexStatusChangedDto { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, Indexed = true });

            Settings.SaveDeviceSettings(device with { IndexingStatus = new IndexingStatus() });
            await WaitUntilAsync(() => messages.Count == 2, "the cleared push");
            messages.Last().Should().Be(new IndexStatusChangedDto { DeviceId = DeviceId, StorageType = TeensyStorageType.SD, Indexed = false });
        }

        [Fact]
        public async Task VideoOrAudioSettingsEdit_PushesNothing()
        {
            var messages = await ConnectAsync();
            var device = Settings.GetOrCreateDeviceSettings(DeviceId);

            Settings.SaveDeviceSettings(device with { VideoSettings = new VideoSettings { EnableVideo = true } });
            Settings.SaveDeviceSettings(device with { AudioSettings = new AudioSettings { EnableAudioStream = true } });

            // Pushes are fire-and-forget; give any wrongly-sent one time to arrive.
            await Task.Delay(500);
            messages.Should().BeEmpty();
        }

        private async Task<ConcurrentQueue<IndexStatusChangedDto>> ConnectAsync()
        {
            var connection = new HubConnectionBuilder()
                .WithUrl("http://localhost/api/indexHub", options =>
                {
                    options.HttpMessageHandlerFactory = _ => f.Server.CreateHandler();
                    options.Transports = HttpTransportType.LongPolling;
                })
                .AddJsonProtocol(o => o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter()))
                .Build();

            var messages = new ConcurrentQueue<IndexStatusChangedDto>();
            connection.On<IndexStatusChangedDto>("IndexStatusChanged", messages.Enqueue);
            _connections.Add(connection);

            await connection.StartAsync();
            return messages;
        }

        private static async Task WaitUntilAsync(Func<bool> condition, string waitingFor)
        {
            var deadline = DateTime.UtcNow + Timeout;
            while (!condition())
            {
                if (DateTime.UtcNow > deadline) throw new TimeoutException($"Timed out waiting for {waitingFor}.");
                await Task.Delay(50);
            }
        }
    }
}
