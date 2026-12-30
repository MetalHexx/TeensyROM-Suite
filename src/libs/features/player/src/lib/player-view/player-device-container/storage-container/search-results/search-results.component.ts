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

import { StorageStore, PLAYER_CONTEXT, IPlayerContext } from '@teensyrom-nx/application';
import { FileItem, LaunchMode, PlayerFilterType } from '@teensyrom-nx/domain';
import { SearchToolbarComponent } from '../search-toolbar/search-toolbar.component';
import {
  ScalingCardComponent,
  EmptyStateMessageComponent,
  FileItemComponent,
} from '@teensyrom-nx/ui/components';

@Component({
  selector: 'lib-search-results',
  imports: [
    FileItemComponent,
    SearchToolbarComponent,
    ScalingCardComponent,
    EmptyStateMessageComponent,
  ],
  templateUrl: './search-results.component.html',
  styleUrls: ['./search-results.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchResultsComponent {
  deviceId = input.required<string>();
  animationTrigger = input<boolean>(true);

  /** Emitted once the view has been sent to a result's folder. */
  folderOpened = output<void>();

  private readonly injector = inject(Injector);
  private readonly storageStore = inject(StorageStore);
  private readonly playerContext: IPlayerContext = inject(PLAYER_CONTEXT);

  // Computed signal for selected directory state to get storage type
  readonly selectedDirectoryState = computed(() =>
    this.storageStore.getSelectedDirectoryState(this.deviceId())()
  );

  // Computed signal for current storage type
  readonly currentStorageType = computed(() => this.selectedDirectoryState()?.storageType ?? null);

  // Computed signal for search state
  readonly searchState = computed(() => {
    return this.storageStore.getSearchState(this.deviceId())();
  });

  // Computed signal for search results
  readonly searchResults = computed(() => this.searchState()?.results ?? []);

  // Computed signal for loading state (used to prevent "No files found" flash)
  readonly isSearching = computed(() => this.searchState()?.isSearching ?? false);

  // Computed signal for search status
  readonly hasSearched = computed(() => this.searchState()?.hasSearched ?? false);

  // Computed signal for error state
  readonly searchError = computed(() => this.searchState()?.error ?? null);

  // Computed signal for current playing file
  readonly currentPlayingFile = computed(() =>
    this.playerContext.getCurrentFile(this.deviceId())()
  );

  // Computed signal for launch mode
  readonly currentLaunchMode = computed(() => this.playerContext.getLaunchMode(this.deviceId())());

  // Computed signal for player error state
  readonly hasPlayerError = computed(() => this.playerContext.getError(this.deviceId())() !== null);

  // Computed signal for current filter
  readonly currentFilter = computed(
    () => this.playerContext.getShuffleSettings(this.deviceId())()?.filter ?? PlayerFilterType.All
  );

  // Computed signal to check if a specific filter is applied (not "All")
  readonly hasActiveFilter = computed(() => this.currentFilter() !== PlayerFilterType.All);

  // Computed signal for filter display name
  readonly filterDisplayName = computed(() => {
    const filter = this.currentFilter();
    switch (filter) {
      case PlayerFilterType.Games:
        return 'Games';
      case PlayerFilterType.Music:
        return 'Music';
      case PlayerFilterType.Images:
        return 'Images';
      case PlayerFilterType.Hex:
        return 'Hex';
      default:
        return 'All';
    }
  });

  // Computed signal for smart empty state message
  readonly emptyStateSecondaryMessage = computed(() => {
    if (this.hasActiveFilter()) {
      return `You have a <strong>${this.filterDisplayName()}</strong> filter applied. Try changing the filter to see more results.`;
    }
    return undefined; // No secondary message when filter is "All"
  });

  // Local signal for selected item
  readonly selectedItem = signal<FileItem | null>(null);

  // Effect to automatically select and scroll to currently playing file
  constructor() {
    effect(() => {
      const playingFile = this.currentPlayingFile();
      const results = this.searchResults();
      const launchMode = this.currentLaunchMode();

      // Only proceed if we have a playing file, search results, and we're in Search mode
      if (!playingFile || results.length === 0 || launchMode !== LaunchMode.Search) {
        return;
      }

      // Find the playing file in the search results
      const playingIndex = results.findIndex((item) => this.isSameFile(item, playingFile.file));

      if (playingIndex !== -1) {
        // Select the playing file
        this.selectedItem.set(results[playingIndex]);

        // Scroll to the selected file
        this.scrollToRow(playingIndex);
      }
    });
  }

  onFileSelected(file: FileItem): void {
    this.selectedItem.set(file);
  }

  async onFileDoubleClick(file: FileItem): Promise<void> {
    const searchState = this.searchState();
    const deviceId = this.deviceId();

    if (!searchState) {
      return;
    }

    void this.playerContext.launchFileWithContext({
      deviceId: deviceId,
      file: file,
      storageType: file.storageType,
      directoryPath: file.parentPath,
      files: searchState.results,
      launchMode: LaunchMode.Search,
    });
  }

  /** Shows a result's folder on the storage it was found on; navigating also clears the search. */
  onJumpToFolder(file: FileItem): void {
    const storageType = file.storageType ?? this.currentStorageType();
    if (!storageType) return;

    void this.storageStore.navigateToDirectory({
      deviceId: this.deviceId(),
      storageType,
      path: file.parentPath,
    });
    this.folderOpened.emit();
  }

  /** A search spans both storages, so the same path can appear twice; the storage keeps them apart. */
  resultKey(file: FileItem): string {
    return `${file.storageType ?? ''}:${file.path}`;
  }

  isSelected(file: FileItem): boolean {
    const selected = this.selectedItem();
    return selected !== null && this.isSameFile(selected, file);
  }

  isCurrentlyPlaying(file: FileItem): boolean {
    const playingFile = this.currentPlayingFile();
    const launchMode = this.currentLaunchMode();

    // Only highlight if file is playing AND we're in Search mode
    return (
      !!playingFile && this.isSameFile(file, playingFile.file) && launchMode === LaunchMode.Search
    );
  }

  /** A file that does not say its storage is taken to be on either. */
  private isSameFile(a: FileItem, b: FileItem): boolean {
    if (a.path !== b.path) return false;
    return !a.storageType || !b.storageType || a.storageType === b.storageType;
  }

  private scrollToRow(index: number): void {
    // Skip scroll-into-view at phone breakpoint to prevent the page from
    // jumping away from the player/file-image area to the file list.
    if (window.matchMedia?.('(max-width: 639px)')?.matches) {
      return;
    }

    afterNextRender(
      () => {
        // By position: two rows can have the same path.
        const targetElement = document.querySelectorAll('.search-results-list .file-list-item')[
          index
        ];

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
