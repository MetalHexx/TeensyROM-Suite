using TeensyRom.Core.Common;
using TeensyRom.Core.Entities.Storage;

namespace TeensyRom.Core.Storage.Tests
{
    /// <summary>
    /// Guards the cache-path contract: the index record reconciler clears a record when the file at this
    /// path is missing, so the path must be the one the storage cache really writes.
    /// </summary>
    public class CacheFilePathTests
    {
        private const string DeviceId = "CACHEPATH-TEST-1";

        [Theory]
        [InlineData(TeensyStorageType.SD, "Sd-")]
        [InlineData(TeensyStorageType.USB, "Usb-")]
        public void GetCacheFilePath_IsTheFileTheStorageCacheWrites(TeensyStorageType type, string prefix)
        {
            var expected = Path.Combine(TeensyRomHome.ApiPath, "Assets/System/Cache/", $"{prefix}{DeviceId}.json");
            Directory.CreateDirectory(Path.GetDirectoryName(expected)!);
            File.Delete(expected);

            try
            {
                var cartStorage = new CartStorage(type, available: true) { DeviceId = DeviceId };
                var cache = new SimpleStorageCache(cartStorage, new StorageSettings { CartStorage = cartStorage });

                cache.WriteToDisk();

                StorageHelper.GetCacheFilePath(type, DeviceId).Should().Be(expected);
                File.Exists(StorageHelper.GetCacheFilePath(type, DeviceId)).Should().BeTrue();
            }
            finally
            {
                File.Delete(expected);
            }
        }

        [Theory]
        [InlineData(TeensyStorageType.SD)]
        [InlineData(TeensyStorageType.USB)]
        public void CacheFileExists_FollowsTheFileAtTheCachePath(TeensyStorageType type)
        {
            var path = StorageHelper.GetCacheFilePath(type, DeviceId);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.Delete(path);

            try
            {
                StorageHelper.CacheFileExists(type, DeviceId).Should().BeFalse();

                File.WriteAllText(path, "{}");

                StorageHelper.CacheFileExists(type, DeviceId).Should().BeTrue();
            }
            finally
            {
                File.Delete(path);
            }
        }
    }
}
