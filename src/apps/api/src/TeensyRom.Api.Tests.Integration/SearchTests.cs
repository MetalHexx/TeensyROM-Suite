using TeensyRom.Api.Endpoints.Files.Search;
using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Tests.Integration
{
    [Collection("Endpoint")]
    public class SearchTests(EndpointFixture f)
    {
        [Fact]
        public async Task When_SkipIsNegative_ReturnsBadRequest()
        {
            var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act
            var r = await f.Client.GetAsync<SearchEndpoint, SearchRequest, ValidationProblemDetails>(new SearchRequest            
            {
                DeviceId = validDeviceId,
                SearchText = "test",
                Skip = -1
            });

            // Assert
            r.Should().BeValidationProblem()
                .WithKeyAndValue("Skip", "Skip must be greater than or equal to 0.");
        }

        [Fact]
        public async Task When_TakeIsZero_ReturnsBadRequest()
        {
            var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act
            var r = await f.Client.GetAsync<SearchEndpoint, SearchRequest, ValidationProblemDetails>(new SearchRequest            
            {
                DeviceId = validDeviceId,
                SearchText = "test",
                Take = 0
            });

            // Assert
            r.Should().BeValidationProblem()
                .WithKeyAndValue("Take", "Take must be greater than 0.");
        }

        [Fact]
        public async Task When_TakeExceedsMaximum_ReturnsBadRequest()
        {
            var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act
            var r = await f.Client.GetAsync<SearchEndpoint, SearchRequest, ValidationProblemDetails>(new SearchRequest            
            {
                DeviceId = validDeviceId,
                SearchText = "test",
                Take = 1001
            });

            // Assert
            r.Should().BeValidationProblem()
                .WithKeyAndValue("Take", "Take must be no more than 200.");
        }

        [Fact]
        public async Task When_DeviceIdInvalid_ReturnsBadRequest()
        {
            // Act - TrClient automatically handles enum serialization
            var r = await f.Client.GetAsync<SearchEndpoint, SearchRequest, ValidationProblemDetails>(new SearchRequest
            {
                DeviceId = "!!invalid",
                SearchText = "test"
            });

            // Assert
            r.Should().BeValidationProblem()
                .WithKeyAndValue("DeviceId", "Device ID must be 1–32 letters, digits, hyphens, or underscores.");
        }

        [Fact]
        public async Task When_SearchTextEmpty_ReturnsBadRequest()
        {
            var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // TrClient automatically handles enum serialization
            var r = await f.Client.GetAsync<SearchEndpoint, SearchRequest, ValidationProblemDetails>(new SearchRequest            
            {
                DeviceId = validDeviceId,
                SearchText = ""
            });

            r.Should().BeValidationProblem()
                .WithKeyAndValue("SearchText", "Search text is required.");
        }

        [Fact]
        public async Task When_SearchTextTooLong_ReturnsBadRequest()
        {
            var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();
            var longSearchText = new string('a', 101); // 101 characters

            // TrClient automatically handles enum serialization
            var r = await f.Client.GetAsync<SearchEndpoint, SearchRequest, ValidationProblemDetails>(new SearchRequest            
            {
                DeviceId = validDeviceId,
                SearchText = longSearchText
            });

            r.Should().BeValidationProblem()
                .WithKeyAndValue("SearchText", "Search text must be no more than 100 characters long.");
        }

        [Fact]
        public async Task When_InvalidFilterType_ReturnsBadRequest()
        {
            // Arrange
            var validDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act - TrClient automatically handles enum serialization
            var r = await f.Client.GetAsync<SearchEndpoint, SearchRequest, ValidationProblemDetails>(new SearchRequest            
            {
                DeviceId = validDeviceId,
                SearchText = "test",
                FilterType = (TeensyFilterType)999
            });

            // Assert
            r.Should().BeValidationProblem()
                .WithKeyAndValue("FilterType", "Filter type must be a valid enum value.");
        }

        [Fact]
        public async Task When_DeviceNotConnected_ReturnsNotFound()
        {
            // Arrange
            var nonExistentDeviceId = Guid.NewGuid().ToString().GenerateFilenameSafeHash();

            // Act - TrClient automatically handles enum serialization
            var r = await f.Client.GetAsync<SearchEndpoint, SearchRequest, string>(new SearchRequest
            {
                DeviceId = nonExistentDeviceId,
                SearchText = "test"
            });

            // Assert
            r.Http.StatusCode.Should().Be(HttpStatusCode.NotFound);
            r.Content.Should().Be($"The device {nonExistentDeviceId} was not found.");
        }
    }
}
