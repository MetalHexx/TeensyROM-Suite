using TeensyRom.Core.Entities.Storage;
using System.Reactive;

namespace TeensyRom.Core.Storage
{
    public class SimpleStorageCache : BaseStorageCache
    {
        private string _cacheFilePath = string.Empty;
        private readonly StorageSettings _settings;
        
        protected override string CacheFilePath => _cacheFilePath;
        protected override BanLists Bans => _settings.GetBans();

        public SimpleStorageCache(CartStorage cartStorage, StorageSettings settings) 
        {
            _settings = settings;
            _cacheFilePath = StorageHelper.GetCacheFilePath(cartStorage.Type, cartStorage.DeviceId);
            ReadFromDisk();
            _storageReady.OnNext(Unit.Default);
        }
    }
}
