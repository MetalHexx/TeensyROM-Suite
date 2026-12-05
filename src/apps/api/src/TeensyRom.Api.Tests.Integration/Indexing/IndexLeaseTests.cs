using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using TeensyRom.Api.Endpoints.Common;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Tests.Integration.Indexing
{
    /// <summary>
    /// An index holds its device's lease for the whole run, over the real command pipeline and the fake device: while
    /// a listing is in flight every other request for the device is refused as busy indexing, and the run goes on to
    /// its end and saves even when the caller that asked for it has gone.
    /// </summary>
    [Collection("Transfer")]
    public class IndexLeaseTests(TransferFixture f) : IAsyncLifetime
    {
        private static readonly TimeSpan Patience = TimeSpan.FromSeconds(10);

        private TeensyRomDevice Device => f.DeviceManager.Devices[0];

        private FakeCommunicationPort Port => f.DeviceManager.PortFor(Device.DeviceId);

        private IStorageService Storage => Device.GetStorage(TeensyStorageType.SD)!;

        private IDeviceSettingsProvider Settings => f.Services.GetRequiredService<IDeviceSettingsProvider>();

        private IDeviceLease Leases => f.Services.GetRequiredService<IDeviceLease>();

        private string IndexUrl => $"/api/devices/{Device.DeviceId}/storage/SD/index";

        public Task InitializeAsync() => Task.CompletedTask;

        public Task DisposeAsync()
        {
            Port.ClearListingScript();
            Storage.ClearCache();
            Settings.SaveDeviceSettings(Settings.GetOrCreateDeviceSettings(Device.DeviceId) with { IndexingStatus = new IndexingStatus() });
            return f.WaitForQuiescenceAsync();
        }

        private async Task WaitUntilFreeAsync()
        {
            var deadline = DateTime.UtcNow + Patience;

            while (Leases.GetLease(Device.DeviceId) is not null)
            {
                if (DateTime.UtcNow > deadline) throw new TimeoutException("The index never released the device's lease.");

                await Task.Delay(20);
            }
        }

        private static async Task AssertBusyIndexingAsync(HttpResponseMessage response, string deviceId, string indexRunId)
        {
            response.StatusCode.Should().Be(HttpStatusCode.Conflict);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            body.GetProperty("type").GetString().Should().Be(DeviceBusyProblem.IndexType);
            body.GetProperty("code").GetString().Should().Be(DeviceBusyProblem.IndexCode);
            body.GetProperty("deviceId").GetString().Should().Be(deviceId);
            body.GetProperty("indexRunId").GetString().Should().Be(indexRunId);
        }

        [Fact]
        public async Task PingAndASecondIndexDuringARunningIndex_AnswerBusyIndexingWithoutTouchingTheCache_AndTheRunStillIndexes()
        {
            Port.SeedListing("/", [], ("game.prg", 100));
            var gate = Port.GateListing("/");
            var running = f.RawClient.PostAsync(IndexUrl, null);
            await gate.Reached.WaitAsync(Patience);
            var readsOfTheRoot = Port.DirectoryReads.Count(path => path == "/");
            var runId = Leases.GetLease(Device.DeviceId)!.HolderId;

            var ping = await f.RawClient.GetAsync($"/api/devices/{Device.DeviceId}/ping");
            var second = await f.RawClient.PostAsync(IndexUrl, null);

            await AssertBusyIndexingAsync(ping, Device.DeviceId, runId);
            await AssertBusyIndexingAsync(second, Device.DeviceId, runId);
            Port.DirectoryReads.Count(path => path == "/").Should().Be(readsOfTheRoot, "the refused index never reached the device");
            Leases.GetLease(Device.DeviceId)!.Kind.Should().Be(DeviceLeaseKind.Index);

            gate.Release();
            var response = await running.WaitAsync(Patience);

            response.StatusCode.Should().Be(HttpStatusCode.OK);
            (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("outcome").GetString().Should().Be("Indexed");
            Leases.GetLease(Device.DeviceId).Should().BeNull("the run released its lease before it answered");
        }

        [Fact]
        public async Task IndexWhoseCallerDisconnectsMidRead_RunsToItsEndSavesAndReleasesTheLease()
        {
            Port.SeedListing("/", [], ("game.prg", 100));
            var gate = Port.GateListing("/");
            using var callerGone = new CancellationTokenSource();
            var running = f.RawClient.PostAsync(IndexUrl, null, callerGone.Token);
            await gate.Reached.WaitAsync(Patience);

            await callerGone.CancelAsync();
            gate.Release();
            await WaitUntilFreeAsync();
            await Task.WhenAny(running);

            var root = await Storage.GetDirectory(new DirectoryPath("/"));
            root!.Files.Select(file => file.Name).Should().Contain("game.prg");
            Settings.GetOrCreateDeviceSettings(Device.DeviceId).IndexingStatus.SdLastIndexed.Should().NotBeNull();
        }
    }
}
