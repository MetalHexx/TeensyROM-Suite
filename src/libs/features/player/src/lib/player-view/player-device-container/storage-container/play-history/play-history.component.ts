import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  inject,
  computed,
  signal,
  effect,
  Injector,
  afterNextRender,
} from '@angular/core';

import {
  StorageStore,
  StorageKeyUtil,
  PLAYER_CONTEXT,
  IPlayerContext,
  HistoryEntry,
} from '@teensyrom-nx/application';
import { StorageType } from '@teensyrom-nx/domain';
import {
  ScalingCardComponent,
  EmptyStateMessageComponent,
  FileItemComponent,
} from '@teensyrom-nx/ui/components';
import { SearchToolbarComponent } from '../search-toolbar/search-toolbar.component';

/** A launch time as its row shows it, such as "3:45 PM". */
const LAUNCH_TIME_FORMAT = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

@Component({
  selector: 'lib-play-history',
  imports: [
    FileItemComponent,
    ScalingCardComponent,
    EmptyStateMessageComponent,
    SearchToolbarComponent,
  ],
  templateUrl: './play-history.component.html',
  styleUrls: ['./play-history.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayHistoryComponent {
  deviceId = input.required<string>();
  animationTrigger = input<boolean>(true);

  /** Emitted once the view has been sent to a played file's folder. */
  folderOpened = output<void>();

  private readonly injector = inject(Injector);
  private readonly storageStore = inject(StorageStore);
  private readonly playerContext: IPlayerContext = inject(PLAYER_CONTEXT);

  // Computed signal for play history
  readonly playHistory = computed(() => this.playerContext.getPlayHistory(this.deviceId())());

  // Computed signal for history entries (reverse chronological - newest first)
  readonly historyEntries = computed(() => this.playHistory()?.entries.slice().reverse() ?? []);

  // Computed signal for current playing file
  readonly currentPlayingFile = computed(() =>
    this.playerContext.getCurrentFile(this.deviceId())()
  );

  // Computed signal for current history position
  readonly currentHistoryPosition = computed(() => this.playHistory()?.currentPosition ?? -1);

  // Computed signal for player error state
  readonly hasPlayerError = computed(() => this.playerContext.getError(this.deviceId())() !== null);

  // Local signal for selected entry (user clicks only)
  readonly selectedEntry = signal<HistoryEntry | null>(null);

  // Effect to automatically scroll to currently playing file
  constructor() {
    effect(() => {
      const playingFile = this.currentPlayingFile();
      const entries = this.historyEntries();

      // Only scroll if we have a playing file
      if (!playingFile || entries.length === 0) {
        return;
      }

      // Find the matching entry by path and timestamp
      const matchingEntry = entries.find(
        (entry) =>
          entry.file.path === playingFile.file.path && entry.timestamp === playingFile.launchedAt
      );

      if (matchingEntry) {
        // Scroll to the currently playing entry
        const displayIndex = entries.indexOf(matchingEntry);
        this.scrollToSelectedEntry(displayIndex);
      }
    });
  }

  onEntrySelected(entry: HistoryEntry): void {
    this.selectedEntry.set(entry);
  }

  async onEntryDoubleClick(entry: HistoryEntry, index: number): Promise<void> {
    const deviceId = this.deviceId();
    const entries = this.playHistory()?.entries ?? [];

    // Validate history exists
    if (entries.length === 0) {
      return;
    }

    // Calculate the actual index in the original array (reverse the index since display is reversed)
    const actualIndex = entries.length - 1 - index;

    // Navigate to this position in history
    await this.playerContext.navigateToHistoryPosition(deviceId, actualIndex);
  }

  /** Shows a played file's folder on the storage it was played from. */
  onJumpToFolder(entry: HistoryEntry): void {
    void this.storageStore.navigateToDirectory({
      deviceId: this.deviceId(),
      storageType: this.storageTypeOf(entry),
      path: entry.file.parentPath,
    });
    this.folderOpened.emit();
  }

  /** The file's own storage, or for a file that does not say, the one it was launched from. */
  storageTypeOf(entry: HistoryEntry): StorageType {
    return entry.file.storageType ?? StorageKeyUtil.parse(entry.storageKey).storageType;
  }

  launchTimeOf(entry: HistoryEntry): string {
    return LAUNCH_TIME_FORMAT.format(entry.timestamp);
  }

  isSelected(entry: HistoryEntry): boolean {
    return (
      this.selectedEntry()?.file.path === entry.file.path &&
      this.selectedEntry()?.timestamp === entry.timestamp
    );
  }

  isCurrentlyPlaying(entry: HistoryEntry): boolean {
    const playingFile = this.currentPlayingFile();

    // Check if this entry matches the currently playing file by path and timestamp
    return (
      playingFile?.file.path === entry.file.path && playingFile?.launchedAt === entry.timestamp
    );
  }

  private scrollToSelectedEntry(index: number): void {
    // Skip scroll-into-view at phone breakpoint to prevent the page from
    // jumping away from the player/file-image area to the file list.
    if (window.matchMedia?.('(max-width: 639px)')?.matches) {
      return;
    }

    afterNextRender(
      () => {
        // Find the DOM element for the selected entry using the data-index attribute
        const targetElement = document.querySelector(`.history-list-item[data-index="${index}"]`);

        if (targetElement) {
          targetElement.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });
        }
      },
      { injector: this.injector }
    );
  }
}
