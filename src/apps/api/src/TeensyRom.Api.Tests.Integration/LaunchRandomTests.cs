using TeensyRom.Api.Endpoints.Player.LaunchRandom;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Integration
{

    [Collection("Endpoint")]
    public class LaunchRandomTests(EndpointFixture f)
    {
        [Fact]
        public async Task When_DeviceIsInvalidFormat_ReturnsBadRequest()
        {
            // Arrange
            var request = new LaunchRandomRequest
            {
                DeviceId = "invalid@@",
                StorageType = TeensyStorageType.SD
            };

            // Act - TrClient automatically handles enum serialization
            var r = await f.Client.PostAsync<LaunchRandomEndpoint, LaunchRandomRequest, ValidationProblemDetails>(request);

            // Assert
            r.Should().BeValidationProblem()
                .WithKeyAndValue("DeviceId", "Device ID must be 1–32 letters, digits, hyphens, or underscores.");
        }

        [Fact]
        public async Task When_PathIsInvalid_ReturnsBadRequest()
        {
            // Arrange
            var request = new LaunchRandomRequest
            {
                DeviceId = "PSM2ZAKI",
                StorageType = TeensyStorageType.SD,
                StartingDirectory = ")(#$*#h"
            };

            // Act - TrClient automatically handles enum serialization
            var r = await f.Client.PostAsync<LaunchRandomEndpoint, LaunchRandomRequest, ValidationProblemDetails>(request);

            // Assert
            r.Should().BeValidationProblem()
                .WithKeyAndValue("StartingDirectory", "Path must be a valid Unix-style file path.");
        }

        [Fact]
        public async Task When_EnumValueIsInvalid_ReturnsBadRequest()
        {
            // Arrange
            var request = new LaunchRandomRequest
            {
                DeviceId = "PSM2ZAKI",
                StorageType = (TeensyStorageType)999,
                FilterType = (TeensyFilterType)999,
                Scope = (StorageScope)999
            };

            // Act - TrClient automatically handles enum serialization
            var r = await f.Client.PostAsync<LaunchRandomEndpoint, LaunchRandomRequest, ValidationProblemDetails>(request);

            // Assert
            r.Should().BeValidationProblem()
                .WithKey("StorageType")
                .WithKey("FilterType")
                .WithKey("Scope");
        }

        [Fact]
        public async Task When_DeviceNotConnected_ReturnsNotFound()
        {
            // Arrange
            var deviceId = "PSM2ZAKI";
            var request = new LaunchRandomRequest
            {
                DeviceId = deviceId,
                StorageType = TeensyStorageType.SD
            };

            // Act - TrClient automatically handles enum serialization
            var r = await f.Client.PostAsync<LaunchRandomEndpoint, LaunchRandomRequest, string>(request);

            // Assert
            r.Http.StatusCode.Should().Be(HttpStatusCode.NotFound);
            r.Content.Should().Be($"The device {deviceId} was not found.");
        }
    }
}
