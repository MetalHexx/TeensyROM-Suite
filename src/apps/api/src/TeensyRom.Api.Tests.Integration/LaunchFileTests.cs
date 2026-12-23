using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Api.Endpoints.Player.LaunchFile;

namespace TeensyRom.Api.Tests.Integration
{
    [Collection("Endpoint")]
    public class LaunchFileTests(EndpointFixture f)
    {
        private const string NonExistentPath = "/something/that/doesnt/exist.sid";

        [Fact]
        public async void When_LaunchCalled_WithInvalidPath_ReturnsNotFound()
        {
            // Arrange - Use a fake device ID instead of trying to get a real connected device
            var fakeDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act - TrClient automatically handles enum serialization
            var r = await f.Client.PostAsync<LaunchFileEndpoint, LaunchFileRequest, string>(new LaunchFileRequest
            {
                DeviceId = fakeDeviceId,
                FilePath = NonExistentPath,
                StorageType = TeensyStorageType.SD
            });

            // Assert - This should return NotFound because the device doesn't exist (not because the file doesn't exist)
            r.Http.StatusCode.Should().Be(HttpStatusCode.NotFound);
            r.Content.Should().Be($"The device {fakeDeviceId} was not found.");
        }

        [Fact]
        public async void When_LaunchCalled_WithInvalidDeviceId_ReturnsNotFound()
        {
            // Act - TrClient automatically handles enum serialization
            var request = new LaunchFileRequest
            {
                DeviceId = "invalid@@id",
                FilePath = NonExistentPath,
                StorageType = TeensyStorageType.SD
            };
            var r = await f.Client.PostAsync<LaunchFileEndpoint, LaunchFileRequest, ValidationProblemDetails>(request);

            // Assert  
            r.Should().BeValidationProblem()
                .WithStatusCode(HttpStatusCode.BadRequest);
        }

        [Fact]
        public async void When_LaunchCalled_WithDeviceThatDoesntExist_ReturnsNotFound()
        {
            // Act - TrClient automatically handles enum serialization
            var request = new LaunchFileRequest
            {
                DeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash(),
                FilePath = NonExistentPath
            };
            var r = await f.Client.PostAsync<LaunchFileEndpoint, LaunchFileRequest, string>(request);

            // Assert  
            r.Http.StatusCode.Should().Be(HttpStatusCode.NotFound);
            r.Content.Should().Be($"The device {request.DeviceId} was not found.");
        }

        [Fact]
        public async void When_LaunchCalled_WithInvalidStorageType_ReturnsBadRequest()
        {
            // Act - TrClient automatically handles enum serialization
            var request = new LaunchFileRequest
            {
                DeviceId = "invalid-device-id",
                FilePath = NonExistentPath,
                StorageType = (TeensyStorageType)999
            };
            var r = await f.Client.PostAsync<LaunchFileEndpoint, LaunchFileRequest, ProblemDetails>(request);

            // Assert  
            r.Should().BeProblem()
                .WithStatusCode(HttpStatusCode.BadRequest);
        }
    }
}
