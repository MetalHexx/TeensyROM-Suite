using Newtonsoft.Json;
using System.Reactive.Linq;
using System.Reactive.Subjects;
using TeensyRom.Cli.Logging;
using Formatting = Newtonsoft.Json.Formatting;

namespace TeensyRom.Cli.Settings
{
    /// <summary>
    /// Keeps the CLI's <c>Settings.json</c>, which every <c>trom</c> process reads at startup. Reads share the file and
    /// writes go to a temp file that is then moved over it, so concurrent processes never fail on or see a partial file.
    /// </summary>
    public class SettingsService : ISettingsService
    {
        public IObservable<TeensySettings> Settings => _settings.AsObservable();

        private const int CollisionAttempts = 5;
        private static readonly TimeSpan CollisionRetryDelay = TimeSpan.FromMilliseconds(20);

        /// <summary>
        /// Every <see cref="TeensySettings"/> member has a concrete type, so the file never needs a <c>$type</c>.
        /// <see cref="TypeNameHandling.None"/> ignores one if it's there: a type named in the file is never instantiated.
        /// </summary>
        private static readonly JsonSerializerSettings JsonSettings = new()
        {
            TypeNameHandling = TypeNameHandling.None,
            Formatting = Formatting.Indented
        };

        private BehaviorSubject<TeensySettings> _settings;
        private readonly ILoggingService _logger;

        /// <summary>
        /// Set when the settings file couldn't be used at startup and defaults are in use: a sentence for the user,
        /// already in the log. Null when the file loaded (or was created) normally.
        /// </summary>
        public string? StartupNotice { get; private set; }

        /// <summary>
        /// The file couldn't be read, couldn't be copied, or couldn't be replaced with defaults, so it was left as it is. A save
        /// in this process would put the defaults over it with no copy, so saves are refused until the next run.
        /// </summary>
        private bool _fileLeftInPlace;

        private string _settingsFilePath => SettingsConstants.SettingsPath;

        public SettingsService(ILoggingService logger)
        {
            _logger = logger;
            _settings = new BehaviorSubject<TeensySettings>(GetSettings());
        }

        public TeensySettings GetSettings()
        {
            var settings = _settings?.Value;

            if (settings is not null)
            {
                return settings.GetClone();
            }

            var path = _settingsFilePath;

            var replaceFile = true;

            var hadFile = File.Exists(path);

            if (hadFile)
            {
                string? content = null;
                try
                {
                    content = ReadWithRetry(path);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    Notify($"The CLI's settings file {path} couldn't be read ({ex.Message}), so default settings are in use. The file was left as it is.");
                    replaceFile = false;
                }
                if (content is not null)
                {
                    try
                    {
                        // An empty file, or one holding only `null`, parses to nothing: as unusable as broken JSON.
                        settings = Deserialize(content) ?? throw new JsonSerializationException("The file holds no settings.");
                    }
                    catch (JsonException ex)
                    {
                        settings = ReadIfRepaired(path, content);
                        if (settings is null) replaceFile = KeepCorruptCopy(path, content, ex);
                    }
                }
            }
            if(settings is null)
            {
                settings = InitDefaultSettings();
                // A file that wasn't replaced is still the user's: run on the defaults without overwriting it.
                var replaced = replaceFile && TryWriteDefaults(settings);
                if (hadFile && !replaced)
                {
                    _fileLeftInPlace = true;
                    // The file this run couldn't use may say no to the release check: don't look one up on a guess.
                    settings.UpdateCheck = false;
                }
            }
            ValidateAndLogSettings(settings);

            return settings;
        }

        /// <summary>
        /// Parses a settings file's content. Members the file carries that <see cref="TeensySettings"/> doesn't
        /// define (for example a COM port or banned lists) are ignored.
        /// </summary>
        public static TeensySettings? Deserialize(string json) =>
            JsonConvert.DeserializeObject<TeensySettings>(json, JsonSettings);

        private TeensySettings InitDefaultSettings()
        {
            var settings = new TeensySettings();
            settings.InitializeDefaults();            
            return settings;
        }
        public bool SaveSettings(TeensySettings settings)
        {
            _logger.Internal($"Start Save Settings.");
            _logger.Internal($"Settings file path: {_settingsFilePath}");

            if (!ValidateAndLogSettings(settings)) 
            {
                _logger.InternalError($"Settings failed validation.  Please correct the errors and try again.");
                _logger.InternalError("Writing Settings value");
                var settingsString = JsonConvert.SerializeObject(settings, JsonSettings);
                _logger.InternalError(settingsString);
                return false;
            }
            if (_fileLeftInPlace)
            {
                _logger.InternalError($"Not saving: {_settingsFilePath} couldn't be used when the CLI started and was left as it is, so it isn't overwritten. Fix or remove it, then try again.");
                return false;
            }
            try
            {
                _logger.Internal($"Writing Settings to disk");
                WriteSettings(settings);
                _logger.Internal($"Successfully saved settings to disk");
                _settings.OnNext(settings with { });
            }
            catch (Exception ex)
            {
                _logger.InternalError("An error ocurred writing settings to disk");
                _logger.InternalError(ex.ToString());
                return false;
            }
            _logger.Internal($"Exiting SaveSettings");
            return true;
        }

        /// <summary>
        /// Writes the content of a settings file that couldn't be parsed next to it, as
        /// <c>Settings.json.corrupt-&lt;UTC time&gt;-&lt;random&gt;</c>, before defaults replace it. The content written is what this
        /// process read, so another process that has already replaced the file can't leave a copy of the defaults instead.
        /// </summary>
        /// <returns>Whether the copy was written. When it wasn't, the file is left as it is.</returns>
        private bool KeepCorruptCopy(string path, string content, JsonException error)
        {
            var copy = $"{path}.corrupt-{DateTime.UtcNow:yyyyMMddTHHmmssfffZ}-{Guid.NewGuid().ToString("N")[..8]}";
            try
            {
                File.WriteAllText(copy, content);
                Notify($"The CLI's settings file {path} isn't valid ({error.Message}), so default settings are in use. The old file was kept as {copy}.");
                return true;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Notify($"The CLI's settings file {path} isn't valid ({error.Message}), so default settings are in use. The file was left as it is: it couldn't be copied ({ex.Message}).");
                return false;
            }
        }

        /// <summary>
        /// Another <c>trom</c> process may have recovered the file, and even saved a change to it, since this one read
        /// it: that file is used rather than overwritten with defaults. Null when the file is unchanged or still bad.
        /// </summary>
        private static TeensySettings? ReadIfRepaired(string path, string content)
        {
            try
            {
                var current = ReadWithRetry(path);
                return current == content ? null : Deserialize(current);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
            {
                return null;
            }
        }

        /// <summary>Saves the defaults the CLI started with. A home it can't write to leaves them in memory for this run.</summary>
        /// <returns>Whether the defaults were saved.</returns>
        private bool TryWriteDefaults(TeensySettings settings)
        {
            try
            {
                WriteSettings(settings);
                return true;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Notify($"The CLI's default settings couldn't be saved to {_settingsFilePath} ({ex.Message}), so they last only for this run.");
                return false;
            }
        }

        private void Notify(string message)
        {
            _logger.InternalError(message);
            StartupNotice = StartupNotice is null ? message : $"{StartupNotice} {message}";
        }

        private void WriteSettings(TeensySettings settings)
        {
            if (!Directory.Exists(Path.GetDirectoryName(_settingsFilePath)))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(_settingsFilePath)!);
            }
            var json = JsonConvert.SerializeObject(settings, JsonSettings);
            var temp = $"{_settingsFilePath}.{Guid.NewGuid():N}.tmp";

            try
            {
                File.WriteAllText(temp, json);
                RetryOnCollision(() => File.Move(temp, _settingsFilePath, overwrite: true));
            }
            catch
            {
                try { File.Delete(temp); } catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
                throw;
            }
        }

        /// <summary>
        /// Reads the file without excluding other <c>trom</c> processes, which read it at startup and may replace it.
        /// </summary>
        private static string ReadWithRetry(string path)
        {
            var content = "";
            RetryOnCollision(() =>
            {
                using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                using var reader = new StreamReader(stream);
                content = reader.ReadToEnd();
            });
            return content;
        }

        /// <summary>A replace of the settings file by another process can briefly collide with this one's open or move: try again shortly.</summary>
        private static void RetryOnCollision(Action action)
        {
            for (var attempt = 1; ; attempt++)
            {
                try
                {
                    action();
                    return;
                }
                catch (Exception ex) when (attempt < CollisionAttempts && ex is IOException or UnauthorizedAccessException)
                {
                    Thread.Sleep(CollisionRetryDelay);
                }
            }
        }

        public bool ValidateAndLogSettings(TeensySettings settings)
        {
            return true;
        }
    }
}