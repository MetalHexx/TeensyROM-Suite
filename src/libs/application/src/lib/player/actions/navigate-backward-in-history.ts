import { updateState } from '../../with-devtools';
import { firstValueFrom } from 'rxjs';
import { IPlayerService, PlayerStatus } from '@teensyrom-nx/domain';
import { createAction, logInfo, logError, LogType } from '@teensyrom-nx/utils';
import { PlayerState } from '../player-store';
import { WritableStore, getPlayerState, setPlayerLoading, setPlayerError } from '../player-helpers';
import { StorageKeyUtil } from '../../storage/storage-key.util';
import { IPlayerStorage } from '../player-storage.interface';

export interface NavigateBackwardInHistoryParams {
  deviceId: string;
}

export function navigateBackwardInHistory(
  store: WritableStore<PlayerState>,
  playerService: IPlayerService,
  playerStorage: IPlayerStorage
) {
  return {
    navigateBackwardInHistory: async ({
      deviceId,
    }: NavigateBackwardInHistoryParams): Promise<void> => {
      const actionMessage = createAction('navigate-backward-in-history');

      logInfo(
        LogType.Start,
        `NavigateBackwardInHistory: Starting backward navigation for device ${deviceId}`,
        { deviceId, actionMessage }
      );

      const playerState = getPlayerState(store, deviceId);

      if (!playerState) {
        logError(`NavigateBackwardInHistory: No player state found for device ${deviceId}`);
        return;
      }

      const history = playerState.playHistory;

      if (!history || history.entries.length === 0) {
        logInfo(
          LogType.Info,
          `NavigateBackwardInHistory: No history entries available for device ${deviceId}`
        );
        return;
      }

      const currentPosition = history.currentPosition;
      const lastIndex = history.entries.length - 1;
      const at = currentPosition === -1 ? lastIndex : currentPosition;

      // The entry at `at` is skipped only when it is what's playing. It isn't when the current file
      // was never recorded (an incompatible tune), and then that entry is itself the previous one.
      const entryAt = history.entries[at];
      const currentFile = playerState.currentFile;
      const isPlayingEntryAt =
        currentFile?.storageKey === entryAt?.storageKey &&
        currentFile?.file.path === entryAt?.file.path;

      let targetPosition = isPlayingEntryAt ? at - 1 : at;
      if (targetPosition < 0) {
        targetPosition = lastIndex;
      }

      logInfo(
        LogType.Info,
        `NavigateBackwardInHistory: Moving from position ${currentPosition} to ${targetPosition}`
      );

      const historyEntry = history.entries[targetPosition];

      if (!historyEntry) {
        logError(`NavigateBackwardInHistory: No history entry found at position ${targetPosition}`);
        return;
      }

      logInfo(
        LogType.Info,
        `NavigateBackwardInHistory: Navigating to file ${historyEntry.file.name} from history`
      );

      // Set loading state
      setPlayerLoading(store, deviceId, actionMessage);

      try {
        // Launch the file from history - storageType derived from file object
        const launchedFile = await firstValueFrom(
          playerService.launchFile(deviceId, historyEntry.file)
        );

        logInfo(
          LogType.Success,
          `NavigateBackwardInHistory: File ${launchedFile.name} launched successfully`
        );

        // On success, update state with the launched file and new position
        updateState(store, actionMessage, (state) => {
          const player = state.players[deviceId];
          if (!player || !player.playHistory) {
            return state;
          }

          const timestamp = Date.now();

          return {
            players: {
              ...state.players,
              [deviceId]: {
                ...player,
                currentFile: {
                  storageKey: historyEntry.storageKey,
                  file: launchedFile,
                  parentPath: historyEntry.parentPath,
                  launchedAt: historyEntry.timestamp, // Use original history entry timestamp
                  launchMode: player.launchMode,
                  isCompatible: launchedFile.isCompatible,
                },
                status: PlayerStatus.Playing,
                playHistory: {
                  ...player.playHistory,
                  currentPosition: targetPosition,
                },
                error: null,
                isLoading: false,
                lastUpdated: timestamp,
              },
            },
          };
        });

        // Persist state after successful history navigation
        try {
          playerStorage.save(deviceId, store.players()[deviceId]);
        } catch (error) {
          logError(
            `NavigateBackwardInHistory: Failed to persist player state to localStorage for device ${deviceId}`,
            { error }
          );
        }

        logInfo(
          LogType.Finish,
          `NavigateBackwardInHistory: Backward navigation completed for device ${deviceId}. New position: ${targetPosition}`
        );
      } catch (error) {
        const errorMessage = (error as Error)?.message || 'Failed to navigate backward in history';
        logError(`NavigateBackwardInHistory: Failed for device ${deviceId}:`, error);

        setPlayerError(store, deviceId, errorMessage, actionMessage);
      }
    },
  };
}
