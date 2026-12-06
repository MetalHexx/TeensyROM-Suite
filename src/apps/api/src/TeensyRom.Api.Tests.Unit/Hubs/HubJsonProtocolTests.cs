using System.Buffers;
using System.Text;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Protocol;
using Microsoft.Extensions.DependencyInjection;
using TeensyRom.Api.Models;
using TeensyRom.Api.Tests.Unit.ApiDocs;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Entities.Transfers;

namespace TeensyRom.Api.Tests.Unit.Hubs;

/// <summary>
/// Pins the wire format of the SignalR JSON hub protocol the way the real API configures it. The
/// frontend (@microsoft/signalr) reads enums as their names; a framework upgrade that dropped the
/// string enum converter would send numbers and silently break every client.
/// Boots the API in-process: no port, no cartridge.
/// </summary>
[Collection(ApiDocs.ApiHostCollection.Name)]
public sealed class HubJsonProtocolTests : IClassFixture<OpenApiDocumentTests.ApiFactory>
{
    private readonly OpenApiDocumentTests.ApiFactory _factory;

    public HubJsonProtocolTests(OpenApiDocumentTests.ApiFactory factory) => _factory = factory;

    [Fact]
    public void HubProtocol_SerializesEnumsAsStrings()
    {
        var protocol = _factory.Services.GetServices<IHubProtocol>().Single(p => p.Name == "json");

        // The payload the transfer hub broadcasts as "JobSnapshot".
        var snapshot = new TransferJobDto
        {
            JobId = "job-1",
            StorageType = TeensyStorageType.USB,
            State = TransferJobState.Receiving,
        };
        var message = new InvocationMessage("JobSnapshot", new object?[] { snapshot });

        var buffer = new ArrayBufferWriter<byte>();
        protocol.WriteMessage(message, buffer);
        var json = Encoding.UTF8.GetString(buffer.WrittenSpan);

        json.Should().Contain("\"state\":\"Receiving\"");
        json.Should().Contain("\"storageType\":\"USB\"");
        json.Should().NotContain("\"state\":1");
        json.Should().NotContain("\"storageType\":1");
    }
}
