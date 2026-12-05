using System.Collections.Concurrent;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Api.Endpoints.Files.IndexAll;
using TeensyRom.Api.Models;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Integration.IndexHub
{
    /// <summary>
    /// A client connected to the index hub hears about every change to a device's last-fully-indexed time,
    /// whichever caller saved it, and about every whole-storage index run, which the fake device can run for real.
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

            var device = f.DeviceManager.Devices[0];
            f.DeviceManager.PortFor(device.DeviceId).ClearListingScript();
            device.GetStorage(TeensyStorageType.SD)!.ClearCache();
            Settings.SaveDeviceSettings(Settings.GetOrCreateDeviceSettings(device.DeviceId) with { IndexingStatus = new IndexingStatus() });
            await f.WaitForQuiescenceAsync();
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

        /// <summary>
        /// The shape the web app's SignalR client reads: camelCase names and the storage type as a string. The client
        /// in <see cref="ConnectAsync"/> carries a string-enum converter, which also reads a number, so it can't tell
        /// the two wire shapes apart. This one reads the raw JSON.
        /// </summary>
        [Fact]
        public async Task IndexStatusChanged_GoesOutAsCamelCaseWithTheStorageTypeAsAString()
        {
            var messages = new ConcurrentQueue<JsonElement>();
            await ConnectAsync(builder => { }, connection => connection.On<JsonElement>("IndexStatusChanged", messages.Enqueue));
            var device = Settings.GetOrCreateDeviceSettings(DeviceId);

            Settings.SaveDeviceSettings(device with { IndexingStatus = new IndexingStatus { SdLastIndexed = DateTime.UtcNow } });
            await WaitUntilAsync(() => messages.Count == 1, "the indexed push");

            messages.TryPeek(out var wire).Should().BeTrue();
            wire.GetProperty("deviceId").GetString().Should().Be(DeviceId);
            wire.GetProperty("storageType").ValueKind.Should().Be(JsonValueKind.String);
            wire.GetProperty("storageType").GetString().Should().Be("SD");
            wire.GetProperty("indexed").GetBoolean().Should().BeTrue();
        }

        [Fact]
        public async Task WholeStorageIndex_PushesIndexStartedThenIndexFinished_AndGetActiveRunsListsTheRunOnlyWhileItReads()
        {
            var device = f.DeviceManager.Devices[0];
            var port = f.DeviceManager.PortFor(device.DeviceId);
            port.SeedListing("/", [], ("game.prg", 100));
            var gate = port.GateListing("/");
            var started = new ConcurrentQueue<JsonElement>();
            var finished = new ConcurrentQueue<JsonElement>();
            var connection = await ConnectAsync(builder => { }, c =>
            {
                c.On<JsonElement>("IndexStarted", started.Enqueue);
                c.On<JsonElement>("IndexFinished", finished.Enqueue);
            });

            var running = f.RawClient.PostAsync($"/api/devices/{device.DeviceId}/storage/SD/index?clientRunId=my-run", null);
            await gate.Reached.WaitAsync(Timeout);
            await WaitUntilAsync(() => started.Count == 1, "IndexStarted");

            var viaHub = await connection.InvokeAsync<List<JsonElement>>("GetActiveRuns");
            var viaRest = await f.RawClient.GetFromJsonAsync<JsonElement>("/api/files/index/active");

            viaHub.Should().ContainSingle();
            viaHub[0].GetProperty("clientRunId").GetString().Should().Be("my-run");
            viaHub[0].GetProperty("scope").GetString().Should().Be("Storage");
            viaHub[0].GetProperty("targets")[0].GetProperty("deviceId").GetString().Should().Be(device.DeviceId);
            viaRest.GetProperty("runs").GetArrayLength().Should().Be(1);
            viaRest.GetProperty("runs")[0].GetProperty("runId").GetString().Should().Be(viaHub[0].GetProperty("runId").GetString());
            started.Single().GetProperty("runId").GetString().Should().Be(viaHub[0].GetProperty("runId").GetString());
            finished.Should().BeEmpty();

            gate.Release();
            (await running.WaitAsync(Timeout)).StatusCode.Should().Be(HttpStatusCode.OK);
            await WaitUntilAsync(() => finished.Count == 1, "IndexFinished");

            var done = finished.Single();
            done.GetProperty("runId").GetString().Should().Be(viaHub[0].GetProperty("runId").GetString());
            done.GetProperty("clientRunId").GetString().Should().Be("my-run");
            done.GetProperty("logFilePath").GetString().Should().NotBeNullOrEmpty();
            var row = done.GetProperty("storages").EnumerateArray().Should().ContainSingle().Subject;
            row.GetProperty("deviceId").GetString().Should().Be(device.DeviceId);
            row.GetProperty("storageType").GetString().Should().Be("SD");
            row.GetProperty("outcome").GetString().Should().Be("Indexed");
            (await connection.InvokeAsync<List<JsonElement>>("GetActiveRuns")).Should().BeEmpty();
            (await f.RawClient.GetFromJsonAsync<JsonElement>("/api/files/index/active")).GetProperty("runs").GetArrayLength().Should().Be(0);
        }

        [Fact]
        public async Task FolderIndex_PushesNeitherIndexStartedNorIndexFinished()
        {
            var device = f.DeviceManager.Devices[0];
            f.DeviceManager.PortFor(device.DeviceId).SeedListing("/music", [], ("tune.sid", 100));
            var pushes = new ConcurrentQueue<JsonElement>();
            await ConnectAsync(builder => { }, c =>
            {
                c.On<JsonElement>("IndexStarted", pushes.Enqueue);
                c.On<JsonElement>("IndexFinished", pushes.Enqueue);
            });

            var response = await f.RawClient.PostAsync($"/api/devices/{device.DeviceId}/storage/SD/index?startingPath=/music", null);

            response.StatusCode.Should().Be(HttpStatusCode.OK);
            await Task.Delay(500);
            pushes.Should().BeEmpty();
        }

        [Fact]
        public async Task ClientRunIdOfSixtyFiveCharacters_Answers400()
        {
            var device = f.DeviceManager.Devices[0];

            var response = await f.RawClient.PostAsync($"/api/devices/{device.DeviceId}/storage/SD/index?clientRunId={new string('a', 65)}", null);

            response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        }

        /// <summary>
        /// The run messages as the web client reads them: camelCase names, enums (scope, storage type, outcome) as strings
        /// and a missing client run id as null. Serialised through the hub's own JSON options, from the phase's pinned sample
        /// (plus a NotStarted row).
        /// </summary>
        [Fact]
        public void RunMessages_SerialiseThroughTheHubsJsonOptionsWithCamelCaseNamesAndEnumStrings()
        {
            const string runId = "5f0c2a7e9b1d4e6f8a3b2c1d0e9f8a7b";
            var options = f.Services.GetRequiredService<IOptions<JsonHubProtocolOptions>>().Value.PayloadSerializerOptions;
            var started = new IndexRunDto
            {
                RunId = runId,
                ClientRunId = null,
                Scope = IndexRunScope.All,
                StartedUtc = new DateTime(2026, 12, 5, 11, 40, 2, 123, DateTimeKind.Utc),
                Targets = [new IndexRunTargetDto { DeviceId = "ABC123", DeviceName = "TR-LEFT", StorageTypes = [TeensyStorageType.SD, TeensyStorageType.USB] }]
            };
            var finished = new IndexFinishedDto
            {
                RunId = runId,
                ClientRunId = null,
                Scope = IndexRunScope.All,
                FinishedUtc = new DateTime(2026, 12, 5, 11, 44, 29, 500, DateTimeKind.Utc),
                Storages =
                [
                    new IndexStorageResult
                    {
                        DeviceId = "ABC123",
                        DeviceName = "TR-LEFT",
                        StorageType = TeensyStorageType.SD,
                        Outcome = IndexOutcome.IndexedWithSkips,
                        Cause = null,
                        Skipped = [new IndexSkippedItem { Path = "/C64Music/Bad/", Kind = IndexSkipKind.Folder, Reason = "Directory not found (Error 5)" }]
                    },
                    new IndexStorageResult { DeviceId = "ABC123", DeviceName = "TR-LEFT", StorageType = TeensyStorageType.USB, Outcome = IndexOutcome.NotStarted, Cause = "x" }
                ],
                LogFilePath = "C:\\Users\\name\\.teensyrom\\api\\Assets\\System\\Logs\\Logs-2026-12-05_00-45-01.txt"
            };

            var startedWire = JsonSerializer.SerializeToElement(started, options);
            var finishedWire = JsonSerializer.SerializeToElement(finished, options);

            startedWire.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("runId", "clientRunId", "scope", "startedUtc", "targets");
            startedWire.GetProperty("runId").GetString().Should().Be(runId);
            startedWire.GetProperty("clientRunId").ValueKind.Should().Be(JsonValueKind.Null);
            startedWire.GetProperty("scope").GetString().Should().Be("All");
            startedWire.GetProperty("startedUtc").GetString().Should().StartWith("2026-12-05T11:40:02.123");
            var target = startedWire.GetProperty("targets")[0];
            target.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("deviceId", "deviceName", "storageTypes");
            target.GetProperty("storageTypes").EnumerateArray().Select(e => e.GetString()).Should().Equal("SD", "USB");
            finishedWire.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("runId", "clientRunId", "scope", "finishedUtc", "storages", "logFilePath");
            finishedWire.GetProperty("clientRunId").ValueKind.Should().Be(JsonValueKind.Null);
            finishedWire.GetProperty("scope").GetString().Should().Be("All");
            var storages = finishedWire.GetProperty("storages");
            var row = storages[0];
            row.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("deviceId", "deviceName", "storageType", "outcome", "cause", "skipped");
            row.GetProperty("storageType").GetString().Should().Be("SD");
            row.GetProperty("outcome").GetString().Should().Be("IndexedWithSkips");
            row.GetProperty("cause").ValueKind.Should().Be(JsonValueKind.Null);
            var skipped = row.GetProperty("skipped")[0];
            skipped.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("path", "kind", "reason");
            skipped.GetProperty("path").GetString().Should().Be("/C64Music/Bad/");
            skipped.GetProperty("kind").GetString().Should().Be("Folder");
            skipped.GetProperty("reason").GetString().Should().Be("Directory not found (Error 5)");
            storages[1].GetProperty("storageType").GetString().Should().Be("USB");
            storages[1].GetProperty("outcome").GetString().Should().Be("NotStarted");
        }

        private async Task<ConcurrentQueue<IndexStatusChangedDto>> ConnectAsync()
        {
            var messages = new ConcurrentQueue<IndexStatusChangedDto>();
            await ConnectAsync(
                builder => builder.AddJsonProtocol(o => o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter())),
                connection => connection.On<IndexStatusChangedDto>("IndexStatusChanged", messages.Enqueue));
            return messages;
        }

        private async Task<HubConnection> ConnectAsync(Action<IHubConnectionBuilder> configure, Action<HubConnection> subscribe)
        {
            var builder = new HubConnectionBuilder()
                .WithUrl("http://localhost/api/indexHub", options =>
                {
                    options.HttpMessageHandlerFactory = _ => f.Server.CreateHandler();
                    options.Transports = HttpTransportType.LongPolling;
                });
            configure(builder);

            var connection = builder.Build();
            subscribe(connection);
            _connections.Add(connection);

            await connection.StartAsync();
            return connection;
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
