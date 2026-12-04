using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Hosting;
using TeensyRom.Api.Endpoints.Files.Index.Hub;
using TeensyRom.Api.Models;
using TeensyRom.Core.Abstractions;
using TeensyRom.Core.Logging;
using TeensyRom.Core.Settings;

namespace TeensyRom.Api.Indexing;

/// <summary>
/// Pushes <c>IndexStatusChanged</c> to every <see cref="IndexHub"/> client whenever a device's SD or USB
/// "last fully indexed" time changes, whichever client or rule changed it. The first settings emission is
/// only the baseline. The settings stream emits synchronously on the saving thread, so each change is
/// diffed inline and sent fire-and-forget; push failures are logged, never thrown into the save.
/// </summary>
public sealed class IndexStatusNotifier(
    IHubContext<IndexHub> hubContext,
    IDeviceSettingsProvider settings,
    ILoggingService log) : IHostedService, IDisposable
{
    private readonly object _gate = new();
    private IDisposable? _subscription;
    private IReadOnlyList<DeviceSettings>? _baseline;

    public Task StartAsync(CancellationToken cancellationToken)
    {
        _subscription = settings.KnownDevices.Subscribe(OnKnownDevices);
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        Dispose();
        return Task.CompletedTask;
    }

    public void Dispose()
    {
        _subscription?.Dispose();
        _subscription = null;
    }

    private void OnKnownDevices(List<DeviceSettings> current)
    {
        IReadOnlyList<IndexStatusChangedDto> changes = [];

        lock (_gate)
        {
            if (_baseline is not null)
            {
                changes = IndexStatusDiff.Between(_baseline, current);
            }
            _baseline = current;
        }

        foreach (var change in changes)
        {
            _ = PushAsync(change);
        }
    }

    private async Task PushAsync(IndexStatusChangedDto dto)
    {
        try
        {
            await hubContext.Clients.All.SendAsync("IndexStatusChanged", dto);
        }
        catch (Exception ex)
        {
            log.InternalWarning($"IndexStatusNotifier: failed to push index status for '{dto.DeviceId}' {dto.StorageType}: {ex.Message}");
        }
    }
}
