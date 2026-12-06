using RadEndpoints.Testing;
using System.Net;
using TeensyRom.Api.Endpoints.Files.Index.Hub;
using TeensyRom.Api.Endpoints.Files.IndexActive;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class GetActiveIndexRunsEndpointTests
{
    private readonly IIndexRunCoordinator _runs = Substitute.For<IIndexRunCoordinator>();

    [Fact]
    public async Task Handle_AnswersTheCoordinatorsActiveRunsInOrder_SameAsTheHubMethod()
    {
        IndexRunDto[] active = [new() { RunId = "a", ClientRunId = "mine" }, new() { RunId = "b" }];
        _runs.ActiveRuns().Returns(active);
        var endpoint = EndpointFactory.CreateEndpoint<GetActiveIndexRunsEndpoint>(_runs);

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Runs.Should().Equal(active);
        new IndexHub(_runs).GetActiveRuns().Should().Equal(endpoint.Response.Runs);
    }

    [Fact]
    public async Task Handle_NothingIndexing_AnswersAnEmptyList()
    {
        _runs.ActiveRuns().Returns([]);
        var endpoint = EndpointFactory.CreateEndpoint<GetActiveIndexRunsEndpoint>(_runs);

        await endpoint.Handle(CancellationToken.None);

        endpoint.GetStatusCode().Should().Be(HttpStatusCode.OK);
        endpoint.Response.Runs.Should().BeEmpty();
    }
}
