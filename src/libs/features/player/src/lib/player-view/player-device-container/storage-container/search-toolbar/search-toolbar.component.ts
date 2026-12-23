import {
  Component,
  input,
  inject,
  computed,
  signal,
  effect,
  untracked,
  viewChild,
  ChangeDetectionStrategy,
  OnDestroy,
} from '@angular/core';

import { InputFieldComponent, TooltipConfig, TooltipPosition } from '@teensyrom-nx/ui/components';
import { StorageStore, PLAYER_CONTEXT } from '@teensyrom-nx/application';
import { PlayerFilterType } from '@teensyrom-nx/domain';

/** Pause after the last keystroke before the typed text is searched. */
const SEARCH_DEBOUNCE_MS = 1000;

@Component({
  selector: 'lib-search-toolbar',
  imports: [InputFieldComponent],
  templateUrl: './search-toolbar.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './search-toolbar.component.scss',
})
export class SearchToolbarComponent implements OnDestroy {
  // Required input
  deviceId = input.required<string>();

  // ViewChild reference to search input
  searchInput = viewChild<InputFieldComponent>('searchInput');

  // Injected dependencies
  private readonly storageStore = inject(StorageStore);
  private readonly playerContext = inject(PLAYER_CONTEXT);

  readonly searchTooltip: TooltipConfig = {
    title: 'Search Files',
    body: `Searches for files using the file name, directory name, and file metadata like composer name, song title, HVSC STIL comments etc.\n
    ● Enter one or more terms to find files.
    ● Use quotes to search phrases.
    ● Put a + before a word or phrase to require it.
    ● Use the filters to further narrow results.\n
    Example: +iron +maiden +"Aces High"
    `,
    position: TooltipPosition.Top,
  };

  readonly clearTooltip: TooltipConfig = {
    title: 'Clear Search',
    body: 'Clears the search and returns back to the previous list view you were on (Current Directory or Play History).',
    position: TooltipPosition.Top,
  };

  // Computed signals for state
  readonly selectedDirectoryState = computed(() =>
    this.storageStore.getSelectedDirectoryState(this.deviceId())()
  );

  readonly currentStorageType = computed(() => this.selectedDirectoryState()?.storageType ?? null);

  readonly searchState = computed(() => {
    return this.storageStore.getSearchState(this.deviceId())();
  });

  readonly hasActiveSearch = computed(() => this.searchState()?.hasSearched ?? false);

  readonly isSearching = computed(() => this.searchState()?.isSearching ?? false);

  readonly currentFilter = computed(
    () => this.playerContext.getShuffleSettings(this.deviceId())()?.filter ?? PlayerFilterType.All
  );

  // Local signal for search input text
  readonly searchText = signal<string>('');

  // Pending auto-search; defined only while one is waiting to run
  private searchTimeout?: ReturnType<typeof setTimeout>;

  // The stored search text, or null when there is no search. Unchanged by replies and
  // by the search running, so the effect below runs only when the stored text changes.
  private readonly storedSearchText = computed(() => {
    const searchState = this.searchState();
    return searchState ? searchState.searchText : null;
  });

  constructor() {
    // Keep the input field in step with the stored search text
    effect(() => {
      const storedText = this.storedSearchText();

      untracked(() => {
        // A null text means the search was cleared, by clearSearch() here or by a navigation
        // action (navigateToDirectory, navigateUp, etc.)
        if (storedText === null) {
          this.cancelPendingSearch();
          this.setText('');
          return;
        }

        // A pending search means the user has typed past what the store holds, so the box wins.
        // The text is missing when a search was cleared before its reply arrived.
        if (!this.searchTimeout && storedText && storedText !== this.searchText().trim()) {
          this.setText(storedText);
        }
      });
    });

    // The toolbar outlives a change of device, and the effect above doesn't re-run when neither
    // device has a search, so this one drops the old device's pending search and shows the new
    // device's text (or none).
    effect(() => {
      const deviceId = this.deviceId();

      untracked(() => {
        this.cancelPendingSearch();
        this.setText(this.storageStore.getSearchState(deviceId)()?.searchText ?? '');
      });
    });
  }

  /**
   * Take the text the user typed and restart the pause before it is searched
   */
  onSearchInputChange(value: string): void {
    this.searchText.set(value);
    this.cancelPendingSearch();

    if (value.trim().length > 0) {
      this.scheduleSearch();
    }
  }

  /**
   * Execute search with current text and filter
   */
  executeSearch(): void {
    this.cancelPendingSearch();

    const trimmedText = this.searchText().trim();
    const storageType = this.currentStorageType();

    // Validate search text is not empty
    if (trimmedText.length === 0) {
      return;
    }

    // Validate storage type is available
    if (!storageType) {
      return;
    }

    // Call storage store search action
    void this.storageStore.searchFiles({
      deviceId: this.deviceId(),
      searchText: trimmedText,
      filterType: this.currentFilter(),
    });
  }

  /**
   * Clear search results and return to directory view
   */
  clearSearch(): void {
    this.cancelPendingSearch();

    const storageType = this.currentStorageType();

    // Validate storage type is available
    if (!storageType) {
      return;
    }

    // Clear search state in store
    // Note: The reactive effect will handle clearing the input field
    this.storageStore.clearSearch({
      deviceId: this.deviceId(),
    });
  }

  ngOnDestroy(): void {
    this.cancelPendingSearch();
  }

  /** Searches after the pause, waiting another one while a search is still running. */
  private scheduleSearch(): void {
    this.searchTimeout = setTimeout(() => {
      if (this.isSearching()) {
        this.scheduleSearch();
        return;
      }

      this.executeSearch();
    }, SEARCH_DEBOUNCE_MS);
  }

  private cancelPendingSearch(): void {
    clearTimeout(this.searchTimeout);
    this.searchTimeout = undefined;
  }

  private setText(text: string): void {
    this.searchText.set(text);
    this.searchInput()?.writeValue(text);
  }
}
