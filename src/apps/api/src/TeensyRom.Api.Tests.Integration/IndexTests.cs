using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Api.Tests.Integration
{

    [Collection("Endpoint")]
    public class IndexTests(EndpointFixture f)
    {
        [Fact]
        public async Task When_Indexing_WithBadPath_BadRequestReturned()
        {
            // Arrange
            var deviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act - TrClient automatically handles enum serialization
            var request = new IndexRequest
            {
                DeviceId = deviceId,
                StorageType = TeensyStorageType.SD,
                StartingPath = "#(*&_#_()*&$"
            };
            var response = await f.Client.PostAsync<IndexEndpoint, IndexRequest, ValidationProblemDetails>(request);

            // Assert
            response.Should()
                .BeValidationProblem()
                .WithKeyAndValue("StartingPath", "Path must be a valid Unix path.");
        }

        [Fact]
        public async Task When_Indexing_WithBadDeviceId_BadRequestReturned()
        {
            // Act - TrClient automatically handles enum serialization
            var request = new IndexRequest
            {
                DeviceId = "12345!!&^#",
                StorageType = TeensyStorageType.SD,
                StartingPath = "/"
            };
            var response = await f.Client.PostAsync<IndexEndpoint, IndexRequest, ValidationProblemDetails>(request);

            // Assert
            response.Should()
                .BeValidationProblem()
                .WithKeyAndValue("DeviceId", "Invalid Device Id.");
        }
    }
}
