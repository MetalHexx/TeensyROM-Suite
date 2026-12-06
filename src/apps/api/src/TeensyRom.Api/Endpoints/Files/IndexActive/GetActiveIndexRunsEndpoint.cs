using RadEndpoints;
using TeensyRom.Api.Indexing;
using TeensyRom.Api.Models;

namespace TeensyRom.Api.Endpoints.Files.IndexActive
{
    public class GetActiveIndexRunsEndpoint(IIndexRunCoordinator indexRuns) : RadEndpointWithoutRequest<ActiveIndexRunsResponse>
    {
        public override void Configure()
        {
            Get("/api/files/index/active")
                .Produces<ActiveIndexRunsResponse>(StatusCodes.Status200OK)
                .WithName("GetActiveIndexRuns")
                .WithSummary("Get Active Index Runs")
                .WithTags("Files")
                .WithDescription(
                    "Gets the whole-storage and Index All runs that are in flight, in start order.\n\n" +
                    "- Answers 200 with an empty list when nothing is indexing - an idle engine is a normal answer.\n" +
                    "- A run leaves the list before its IndexFinished is pushed.\n" +
                    "- The same list is available from the index hub's GetActiveRuns method."
                );
        }

        public override Task Handle(CancellationToken ct)
        {
            Response = new ActiveIndexRunsResponse { Runs = [.. indexRuns.ActiveRuns()] };
            Send();

            return Task.CompletedTask;
        }
    }
}
