using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Entities.Device;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;
using TeensyRom.Core.ValueObjects;

namespace TeensyRom.Api.Tests.Integration.Indexing
{
    /// <summary>
    /// What an index request answers end to end over the fake device: the real command pipeline reads a listing in
    /// which the device refuses some folders, and the endpoint answers with the typed outcome, the skipped items and
    /// the log file. The fixture is shared with the transfer tests, so every assertion holds whatever else they sent
    /// to the device, and each test leaves the device's listing script, index and record as it found them.
    /// </summary>
    [Collection("Transfer")]
    public class IndexOutcomeTests(TransferFixture f) : IAsyncLifetime
    {
        private TeensyRomDevice Device => f.DeviceManager.Devices[0];

        private FakeCommunicationPort Port => f.DeviceManager.PortFor(Device.DeviceId);

        private IStorageService Storage => Device.GetStorage(TeensyStorageType.SD)!;

        private IDeviceSettingsProvider Settings => f.Services.GetRequiredService<IDeviceSettingsProvider>();

        private DateTime? SdLastIndexed => Settings.GetOrCreateDeviceSettings(Device.DeviceId).IndexingStatus.SdLastIndexed;

        public Task InitializeAsync() => Task.CompletedTask;

        public Task DisposeAsync()
        {
            Port.ClearListingScript();
            Storage.ClearCache();
            SetRecord(null);
            return f.WaitForQuiescenceAsync();
        }

        private void SetRecord(DateTime? sdLastIndexed) =>
            Settings.SaveDeviceSettings(Settings.GetOrCreateDeviceSettings(Device.DeviceId) with
            {
                IndexingStatus = new IndexingStatus { SdLastIndexed = sdLastIndexed }
            });

        private async Task<(HttpStatusCode Status, JsonElement Body)> PostIndexAsync(string? startingPath = null)
        {
            var query = startingPath is null ? string.Empty : $"?startingPath={startingPath}";
            var response = await f.RawClient.PostAsync($"/api/devices/{Device.DeviceId}/storage/SD/index{query}", null);

            return (response.StatusCode, await response.Content.ReadFromJsonAsync<JsonElement>());
        }

        [Fact]
        public async Task WholeIndex_WithARefusedFolder_AnswersOkIndexedWithSkipsAndLeavesTheFolderOutOfTheSavedListing()
        {
            Port.SeedListing("/", ["ok", "refused"], ("game.prg", 100));
            Port.SeedListing("/ok/", [], ("a.prg", 10));
            Port.RefuseFolder("/refused/");

            var (status, body) = await PostIndexAsync();

            status.Should().Be(HttpStatusCode.OK);
            body.GetProperty("outcome").GetString().Should().Be("IndexedWithSkips");
            body.GetProperty("cause").ValueKind.Should().Be(JsonValueKind.Null);
            var refused = body.GetProperty("skipped").EnumerateArray().Single(s => s.GetProperty("path").GetString() == "/refused/");
            refused.GetProperty("kind").GetString().Should().Be("Folder");
            refused.GetProperty("reason").GetString().Should().Be("Directory not found (Error 5)");
            Path.IsPathRooted(body.GetProperty("logFilePath").GetString()).Should().BeTrue();

            Port.DirectoryReads.Should().Contain("/refused/");
            var root = await Storage.GetDirectory(new DirectoryPath("/"));
            root!.Directories.Select(d => d.Path.Value).Should().Contain("/ok/").And.NotContain("/refused/");
            SdLastIndexed.Should().NotBeNull();
            f.Log.Lines.Should().Contain(line => line.Message.StartsWith("Indexing completed for SD storage with ") && line.Message.EndsWith(" items skipped."));
        }

        [Fact]
        public async Task WholeIndex_ThatHitsTheSkipLimit_AnswersBadGatewayStoppedAndClearsTheRecord()
        {
            var refused = Enumerable.Range(0, IndexLimits.SkipLimit).Select(i => $"bad{i}").ToArray();
            Port.SeedListing("/", refused);

            foreach (var folder in refused)
            {
                Port.RefuseFolder($"/{folder}/");
            }
            SetRecord(DateTime.UtcNow);

            var (status, body) = await PostIndexAsync();

            status.Should().Be(HttpStatusCode.BadGateway);
            body.GetProperty("outcome").GetString().Should().Be("Stopped");
            body.GetProperty("skipped").GetArrayLength().Should().Be(IndexLimits.SkipLimit);
            Path.IsPathRooted(body.GetProperty("logFilePath").GetString()).Should().BeTrue();
            SdLastIndexed.Should().BeNull();
        }

        [Fact]
        public async Task FolderIndex_OfAFolderTheDeviceRefuses_AnswersBadGatewayFailedWithTheDevicesReasonAndKeepsTheRecord()
        {
            Port.RefuseFolder("/refused/");
            SetRecord(DateTime.UtcNow);

            var (status, body) = await PostIndexAsync("/refused");

            status.Should().Be(HttpStatusCode.BadGateway);
            body.GetProperty("outcome").GetString().Should().Be("Failed");
            body.GetProperty("cause").GetString().Should().Be("Directory not found (Error 5)");
            body.GetProperty("skipped").GetArrayLength().Should().Be(0);
            SdLastIndexed.Should().NotBeNull();
        }
    }
}
