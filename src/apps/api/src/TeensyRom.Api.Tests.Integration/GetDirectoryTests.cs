using TeensyRom.Api.Endpoints.Files.GetDirectory;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Api.Tests.Integration;

[Collection("Endpoint")]
public class GetDirectoryTests(EndpointFixture f)
{
    [Fact]
    public async Task When_DeviceIdInvalid_ReturnsBadRequest()
    {
        // Act - TrClient automatically handles enum serialization
        var r = await f.Client.GetAsync<GetDirectoryEndpoint, GetDirectoryRequest, ValidationProblemDetails>(new GetDirectoryRequest
        {
            DeviceId = "!!invalid",
            Path = "/music",
            StorageType = TeensyStorageType.SD
        });

        // Assert
        r.Should().BeValidationProblem()
            .WithKeyAndValue("DeviceId", "Device ID must be 1–32 letters, digits, hyphens, or underscores.");
    }

    [Fact]
    public async Task When_PathInvalid_ReturnsBadRequest()
    {
        var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

        // TrClient automatically handles enum serialization
        var r = await f.Client.GetAsync<GetDirectoryEndpoint, GetDirectoryRequest, ValidationProblemDetails>(new GetDirectoryRequest            
        {
            DeviceId = validDeviceId,
            Path = "@!bad-path!!",
            StorageType = TeensyStorageType.SD
        });

        r.Should().BeValidationProblem()
            .WithKeyAndValue("Path", "Path must be a valid Unix-style directory path.");
    }

    [Fact]
    public async Task When_MissingPath_ReturnsBadRequest()
    {
        var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

        // TrClient automatically handles enum serialization
        var r = await f.Client.GetAsync<GetDirectoryEndpoint, GetDirectoryRequest, ValidationProblemDetails>(new GetDirectoryRequest            
        {
            DeviceId = validDeviceId,
            Path = "",
            StorageType = TeensyStorageType.SD
        });

        r.Should().BeValidationProblem()
            .WithKeyAndValue("Path", "Path is required.");
    }

    [Fact]
    public async Task When_InvalidStorageType_ReturnsBadRequest()
    {
        // Arrange
        var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

        // Act - TrClient automatically handles enum serialization
        var r = await f.Client.GetAsync<GetDirectoryEndpoint, GetDirectoryRequest, ValidationProblemDetails>(new GetDirectoryRequest            
        {
            DeviceId = validDeviceId,
            Path = "/music",
            StorageType = (TeensyStorageType)999
        });

        // Assert
        r.Should().BeValidationProblem()
            .WithKeyAndValue("StorageType", "Storage type must be a valid enum value.");
    }
}
