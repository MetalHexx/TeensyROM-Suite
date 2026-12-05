using TeensyRom.Api.Endpoints.Files.Index;
using TeensyRom.Api.Endpoints.Files.IndexAll;
using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Api.Tests.Unit.Endpoints.Files;

public class IndexClientRunIdValidatorTests
{
    private static IndexRequest Index(string? clientRunId) => new() { DeviceId = "ABCD2345", StorageType = TeensyStorageType.SD, ClientRunId = clientRunId };

    [Theory]
    [InlineData(null)]
    [InlineData("a")]
    public void Index_AbsentOrShortClientRunId_IsValid(string? clientRunId) =>
        new IndexRequestValidator().Validate(Index(clientRunId)).IsValid.Should().BeTrue();

    [Fact]
    public void Index_SixtyFourCharacters_IsValidAndSixtyFiveIsNot()
    {
        new IndexRequestValidator().Validate(Index(new string('a', 64))).IsValid.Should().BeTrue();

        var result = new IndexRequestValidator().Validate(Index(new string('a', 65)));

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(e => e.PropertyName == nameof(IndexRequest.ClientRunId));
    }

    [Fact]
    public void IndexAll_SixtyFourCharacters_IsValidAndSixtyFiveIsNot()
    {
        new IndexAllRequestValidator().Validate(new IndexAllRequest { ClientRunId = new string('a', 64) }).IsValid.Should().BeTrue();
        new IndexAllRequestValidator().Validate(new IndexAllRequest()).IsValid.Should().BeTrue();

        var result = new IndexAllRequestValidator().Validate(new IndexAllRequest { ClientRunId = new string('a', 65) });

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(e => e.PropertyName == nameof(IndexAllRequest.ClientRunId));
    }
}
