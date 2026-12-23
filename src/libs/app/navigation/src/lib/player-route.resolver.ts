import { inject } from '@angular/core';
import { ResolveFn, ActivatedRouteSnapshot } from '@angular/router';
import {
  StorageStore,
  PlayerContextService,
  DeviceStore,
  PLAYER_STORAGE,
  SettingsStore,
  StorageKeyUtil,
  IPlayerStorage,
  PlayerStore,
  StorageDirectoryState,
} from '@teensyrom-nx/application';
import {
  StorageType,
  LaunchMode,
  Settings,
  ALERT_SERVICE,
  IAlertService,
} from '@teensyrom-nx/domain';
import { logInfo, logError, LogType } from '@teensyrom-nx/utils';
import { effect, runInInjectionContext, Injector, untracked } from '@angular/core';

/**
 * Route resolver for player route that kicks off initialization without blocking.
 *
 * Execution flow:
 * 1. Return immediately - component renders instantly
 * 2. Background: initializePlayer() waits for DeviceStore, then settings, then executes startup
 *
 * The component shows loading states as everything initializes in the background.
 *
 * Query Parameters (optional, for deep linking):
 * - `device`: Device ID to navigate to
 * - `storage`: Storage type 'SD' or 'USB'
 * - `path`: Directory path to open
 * - `file`: File name to launch
 *
 * A link applies when `device` names a usable device and both `storage` and `path` are present.
 * Its folder opens even if the device already holds a position, and a folder or file that cannot
 * be opened raises a warning. Random launch at start-up takes precedence over a link.
 *
 * @returns Promise<void> - resolves immediately
 */
export const playerRouteResolver: ResolveFn<void> = async (
  route: ActivatedRouteSnapshot
): Promise<void> => {
  const settingStore = inject(SettingsStore);
  const storageStore = inject(StorageStore);
  const deviceStore = inject(DeviceStore);
  const playerContextService = inject(PlayerContextService);
  const playerStorage = inject(PLAYER_STORAGE);
  const playerStore = inject(PlayerStore);
  const alertService = inject(ALERT_SERVICE);
  const injector = inject(Injector);

  const deviceParam = route.queryParamMap.get('device');
  const storageParam = route.queryParamMap.get('storage');
  const pathParam = route.queryParamMap.get('path');
  const fileParam = route.queryParamMap.get('file');

  logInfo(LogType.Success, 'PlayerResolver: Starting async player initialization');

  // Kick off ALL initialization in background (don't await anything)
  setTimeout(() => {
    initializePlayer(
      injector,
      settingStore,
      storageStore,
      deviceStore,
      playerContextService,
      playerStorage,
      playerStore,
      alertService,
      deviceParam,
      storageParam,
      pathParam,
      fileParam
    ).catch((error) => {
      logError('PlayerResolver: Player initialization failed:', error);
    });
  }, 0);

  // Return immediately - component renders now
  logInfo(LogType.Success, 'PlayerResolver: Returning immediately to render component');
};

/**
 * Complete player initialization - runs entirely in background after component renders
 */
async function initializePlayer(
  injector: Injector,
  settingStore: InstanceType<typeof SettingsStore>,
  storageStore: InstanceType<typeof StorageStore>,
  deviceStore: InstanceType<typeof DeviceStore>,
  playerContextService: PlayerContextService,
  playerStorage: IPlayerStorage,
  playerStore: InstanceType<typeof PlayerStore>,
  alertService: IAlertService,
  deviceParam: string | null,
  storageParam: string | null,
  pathParam: string | null,
  fileParam: string | null
): Promise<void> {
  // Step 1: Wait for DeviceStore
  logInfo(LogType.Start, 'PlayerInit: Waiting for DeviceStore to initialize');

  while (!deviceStore.hasInitialised()) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  logInfo(
    LogType.Success,
    `PlayerInit: DeviceStore initialized: ${deviceStore.devices().length} device(s) found`
  );

  // Step 2: Initialize storage for all usable devices (offline units skip storage init and,
  // further below, startup navigation/launch - those calls would 404 against a device that
  // isn't connected).
  const devices = deviceStore.usableDevices();
  logInfo(LogType.Start, `PlayerInit: Initializing storage for ${devices.length} device(s)`);

  for (const currentDevice of devices) {
    try {
      if (currentDevice.sdStorage?.available) {
        await storageStore.initializeStorage({
          deviceId: currentDevice.deviceId,
          storageType: StorageType.Sd,
        });
      }

      if (currentDevice.usbStorage?.available) {
        await storageStore.initializeStorage({
          deviceId: currentDevice.deviceId,
          storageType: StorageType.Usb,
        });
      }
    } catch (error) {
      logError(
        `PlayerInit: Error initializing storage for device ${currentDevice.deviceId}:`,
        error instanceof Error ? error.message : error
      );
    }
  }

  logInfo(LogType.Success, 'PlayerInit: Storage initialization complete');

  // Step 3: Start listening to popstate
  playerContextService.startListeningToPopState();
  logInfo(LogType.Info, 'PlayerInit: Popstate listener started');

  // Step 4: Wait for settings
  logInfo(LogType.Start, 'PlayerInit: Waiting for settings to load');

  const settings = await new Promise<Settings>((resolve) => {
    runInInjectionContext(injector, () => {
      const effectRef = effect(() => {
        const loadedSettings = settingStore.getSettings()();
        if (loadedSettings !== null) {
          untracked(() => {
            logInfo(LogType.Success, 'PlayerInit: Settings loaded');
            resolve(loadedSettings);
          });
          effectRef.destroy();
        }
      });
    });
  });

  if (!settings) {
    logError('PlayerInit: Settings failed to load, skipping startup behaviors');
    return;
  }

  // Step 5: Execute startup behaviors
  logInfo(LogType.Start, 'PlayerInit: Executing startup behaviors');

  try {
    for (const currentDevice of devices) {
      // Check if device already has a file playing - skip if so
      const currentFile = playerStore.getCurrentFile(currentDevice.deviceId)();
      if (currentFile !== null) {
        logInfo(
          LogType.Info,
          `PlayerInit: Device ${currentDevice.deviceId} already has file playing, skipping startup behaviors`
        );
        continue;
      }

      const savedState = playerStorage.load(currentDevice.deviceId);

      let pathToNavigate = '/';
      let filenameToLaunch: string | null = null;
      let storageToNavigate = StorageType.Sd;
      let shouldLaunch = settings.playerSettings.startupLaunchEnabled;

      const isLink = deviceParam === currentDevice.deviceId && !!pathParam && !!storageParam;

      // Check for deep linking parameters
      if (isLink) {
        pathToNavigate = pathParam;
        storageToNavigate = storageParam.toUpperCase() === 'USB' ? StorageType.Usb : StorageType.Sd;
        filenameToLaunch = fileParam;
        shouldLaunch = shouldLaunch && true;
      } else if (savedState?.currentFile?.file) {
        // Use saved state if available
        pathToNavigate = savedState.currentFile.file.parentPath;
        storageToNavigate = StorageKeyUtil.parse(savedState.currentFile.storageKey).storageType;
        filenameToLaunch = savedState.currentFile.file.name;
        shouldLaunch = shouldLaunch && true;
      }

      // Navigate to initial directory, unless the device already has a held position and
      // nothing needs to be launched or browsed from a different path. A link is exempt: storage
      // initialization has already given the device a position at the root.
      const hasPosition =
        storageStore.getSelectedDirectoryForDevice(currentDevice.deviceId)?.storageType != null;
      const navigationNeededForLaunch = shouldLaunch && filenameToLaunch !== null;
      // A saved file or deep link still identifies a folder to browse to even when auto-launch
      // is disabled - only the launch itself is gated on shouldLaunch, not the browsing position.
      const navigationNeededForSavedFolder = filenameToLaunch !== null && !shouldLaunch;

      const randomWins =
        settings.playerSettings.startupLaunchEnabled && settings.playerSettings.startupLaunchRandom;
      const navigate = isLink
        ? !randomWins
        : !settings.playerSettings.startupLaunchRandom &&
          (navigationNeededForLaunch || navigationNeededForSavedFolder || !hasPosition);

      if (navigate) {
        await storageStore.navigateToDirectory({
          deviceId: currentDevice.deviceId,
          storageType: storageToNavigate,
          path: pathToNavigate,
        });
      }

      if (isLink && navigate) {
        warnIfLinkCannotOpen(
          alertService,
          storageStore.getSelectedDirectoryState(currentDevice.deviceId)(),
          pathToNavigate,
          filenameToLaunch
        );
      }

      // Handle auto-launch or random launch
      if (settings.playerSettings.startupLaunchRandom && shouldLaunch) {
        await playerContextService.launchRandomFile(currentDevice.deviceId);
        playerContextService.setFilterMode(
          currentDevice.deviceId,
          settings.playerSettings.startupFilter
        );
      } else if (filenameToLaunch && shouldLaunch) {
        const directoryState = storageStore.getSelectedDirectoryState(currentDevice.deviceId)();
        if (directoryState?.directory?.files) {
          const fileToLaunch = directoryState.directory.files.find(
            (f: { name: string }) => f.name === filenameToLaunch
          );

          if (fileToLaunch) {
            logInfo(LogType.Info, `PlayerInit: Found file: ${filenameToLaunch}, launching...`);

            await playerContextService.launchFileWithContext({
              deviceId: currentDevice.deviceId,
              file: fileToLaunch,
              directoryPath: pathToNavigate,
              files: directoryState.directory.files,
              launchMode: savedState?.launchMode || LaunchMode.Directory,
            });
          }
        }
      }
    }

    logInfo(LogType.Success, 'PlayerInit: All initialization complete');
  } catch (error) {
    logError(
      'PlayerInit: Error during startup behaviors:',
      error instanceof Error ? error.message : error
    );
  }
}

/**
 * Warns when a link's folder failed to load, or when the file it names is not in that folder.
 * A link to a folder alone accepts one without files, since it can hold subfolders.
 */
function warnIfLinkCannotOpen(
  alertService: IAlertService,
  directoryState: StorageDirectoryState | null,
  path: string,
  fileName: string | null
): void {
  const files = directoryState?.directory?.files;

  if (!files || (fileName && files.length === 0)) {
    alertService.warning(`Directory "${path}" could not be loaded or has no files`);
  } else if (fileName && !files.some((file) => file.name === fileName)) {
    alertService.warning(`File "${fileName}" not found in directory "${path}"`);
  }
}
