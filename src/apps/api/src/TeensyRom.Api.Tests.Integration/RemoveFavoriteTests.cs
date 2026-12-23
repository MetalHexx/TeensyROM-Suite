using TeensyRom.Api.Endpoints.Files.FavoriteFile;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Api.Tests.Integration
{
    [Collection("Endpoint")]
    public class RemoveFavoriteTests(EndpointFixture f)
    {
        private const string _nonExistentPath = "/something/that/doesnt/exist.sid";

        [Fact]
        public async void When_RemoveFavoriteCalled_WithInvalidDeviceId_ReturnsNotFound()
        {
            // Act
            var request = new RemoveFavoriteRequest
            {
                DeviceId = "invalid@@id",
                FilePath = _nonExistentPath,
                StorageType = TeensyStorageType.SD
            };
            var r = await f.Client.DeleteAsync<RemoveFavoriteEndpoint, RemoveFavoriteRequest, ValidationProblemDetails>(request);

            // Assert  
            r.Should().BeValidationProblem()
                .WithStatusCode(HttpStatusCode.BadRequest);
        }

        [Fact]
        public async void When_RemoveFavoriteCalled_WithDeviceThatDoesntExist_ReturnsNotFound()
        {
            // Act
            var request = new RemoveFavoriteRequest
            {
                DeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash(),
                FilePath = _nonExistentPath,
                StorageType = TeensyStorageType.SD
            };
            var r = await f.Client.DeleteAsync<RemoveFavoriteEndpoint, RemoveFavoriteRequest, string>(request);

            // Assert  
            r.Http.StatusCode.Should().Be(HttpStatusCode.NotFound);
            r.Content.Should().Be($"The device {request.DeviceId} was not found.");
        }

        [Fact]
        public async void When_RemoveFavoriteCalled_WithInvalidStorageType_ReturnsBadRequest()
        {
            // Act
            var request = new RemoveFavoriteRequest
            {
                DeviceId = "invalid-device-id",
                FilePath = _nonExistentPath,
                StorageType = (TeensyStorageType)999
            };
            var r = await f.Client.DeleteAsync<RemoveFavoriteEndpoint, RemoveFavoriteRequest, ProblemDetails>(request);

            // Assert  
            r.Should().BeProblem()
                .WithStatusCode(HttpStatusCode.BadRequest);
        }

        [Fact]
        public async void When_RemoveFavoriteCalled_WithEmptyFilePath_ReturnsBadRequest()
        {
            // Arrange
            var deviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act
            var request = new RemoveFavoriteRequest
            {
                DeviceId = deviceId,
                FilePath = string.Empty,
                StorageType = TeensyStorageType.SD
            };
            var r = await f.Client.DeleteAsync<RemoveFavoriteEndpoint, RemoveFavoriteRequest, ValidationProblemDetails>(request);

            // Assert  
            r.Should().BeValidationProblem()
                .WithStatusCode(HttpStatusCode.BadRequest);
        }

        [Fact]
        public async void When_RemoveFavoriteCalled_WithInvalidFilePath_ReturnsBadRequest()
        {
            // Arrange
            var deviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act
            var request = new RemoveFavoriteRequest
            {
                DeviceId = deviceId,
                FilePath = "invalid path with spaces",
                StorageType = TeensyStorageType.SD
            };
            var r = await f.Client.DeleteAsync<RemoveFavoriteEndpoint, RemoveFavoriteRequest, ValidationProblemDetails>(request);

            // Assert  
            r.Should().BeValidationProblem()
                .WithStatusCode(HttpStatusCode.BadRequest);
        }
    }
}
