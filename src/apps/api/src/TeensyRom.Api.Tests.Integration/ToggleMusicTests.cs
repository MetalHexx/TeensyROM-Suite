using TeensyRom.Api.Endpoints.Player.ToggleMusic;
using TeensyRom.Core.Common;

namespace TeensyRom.Api.Tests.Integration
{
    [Collection("Endpoint")]
    public class ToggleMusicTests(EndpointFixture f)
    {
        [Fact]
        public async Task When_ToggleMusicCalled_WithInvalidDeviceId_ReturnsValidationError()
        {
            // Act
            var request = new ToggleMusicRequest
            {
                DeviceId = "invalid@@id"
            };
            var r = await f.Client.PostAsync<ToggleMusicEndpoint, ToggleMusicRequest, ValidationProblemDetails>(request);

            // Assert
            r.Should().BeValidationProblem()
                .WithStatusCode(HttpStatusCode.BadRequest);
        }

        [Fact]
        public async Task When_ToggleMusicCalled_WithDeviceThatDoesntExist_ReturnsNotFound()
        {
            // Act
            var request = new ToggleMusicRequest
            {
                DeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash()
            };
            var r = await f.Client.PostAsync<ToggleMusicEndpoint, ToggleMusicRequest, string>(request);

            // Assert
            r.Http.StatusCode.Should().Be(HttpStatusCode.NotFound);
            r.Content.Should().Be($"The device {request.DeviceId} was not found.");
        }
    }
}
