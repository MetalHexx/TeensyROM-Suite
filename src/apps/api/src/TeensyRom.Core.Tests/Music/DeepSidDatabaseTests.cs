using System.Text;
using TeensyRom.Core.Music.DeepSid;

namespace TeensyRom.Core.Tests.Music;

public class DeepSidDatabaseTests : IDisposable
{
    private readonly string _path = Path.Combine(Path.GetTempPath(), $"deepsid-{Guid.NewGuid():N}.json");

    public void Dispose() => File.Delete(_path);

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Load_ReadsRecordsWithAndWithoutByteOrderMark(bool withByteOrderMark)
    {
        const string json = """
            [
              // comments and trailing commas are allowed
              { "id": 1, "file_path": "/MUSICIANS/G/Galway_Martin/Arkanoid.sid", "title": "Arkanoid", "author": "Müller" },
              { "id": 2, "file_path": "", "title": "no path" },
            ]
            """;
        File.WriteAllText(_path, json, new UTF8Encoding(withByteOrderMark));

        var database = new DeepSidDatabase(_path);

        database.SearchByPath("/musicians/g/galway_martin/arkanoid.sid")!.Author.Should().Be("Müller");
        database.SearchByPath("").Should().BeNull();
    }
}
