import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';

import { ScrollingModule } from '@angular/cdk/scrolling';
import { StorageStore } from '@teensyrom-nx/application';
import { DirectoryItem, FileItem, StorageType } from '@teensyrom-nx/domain';
import {
  DirectoryItemComponent,
  EmptyStateMessageComponent,
  FileItemComponent,
  KeepDrawnDirective,
  STORAGE_ITEM_HEIGHT_PX,
  ScalingCardComponent,
} from '@teensyrom-nx/ui/components';
import { DirectoryTrailContainerComponent } from '../directory-trail-container/directory-trail-container.component';
import { TransferSearchToolbarComponent } from './transfer-search-toolbar/transfer-search-toolbar.component';

type DirectoryRow = DirectoryItem & { itemType: 'directory' };
type FileRow = FileItem & { itemType: 'file' };
type ListingRow = DirectoryRow | FileRow;

/**
 * The destination directory's contents: navigable folders, then the files already
 * there, which can be selected. The only warning a user gets before a silent-overwrite
 * transfer.
 */
@Component({
  selector: 'lib-transfer-directory-listing',
  imports: [
    ScrollingModule,
    ScalingCardComponent,
    DirectoryItemComponent,
    FileItemComponent,
    EmptyStateMessageComponent,
    DirectoryTrailContainerComponent,
    TransferSearchToolbarComponent,
    KeepDrawnDirective,
  ],
  templateUrl: './transfer-directory-listing.component.html',
  styleUrl: './transfer-directory-listing.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransferDirectoryListingComponent {
  deviceId = input.required<string>();

  private readonly storageStore = inject(StorageStore);

  readonly isDeviceLevelView = computed(() =>
    this.storageStore.isDeviceLevelView(this.deviceId())()
  );

  private readonly selectedDirectoryState = computed(() =>
    this.storageStore.getSelectedDirectoryState(this.deviceId())()
  );

  /** Names the folder on screen: its list only goes back to where it was left in the same folder. */
  readonly listing = computed(() => {
    const state = this.selectedDirectoryState();
    return `${this.deviceId()}/${state?.storageType}:${state?.currentPath}`;
  });

  protected readonly rowHeight = STORAGE_ITEM_HEIGHT_PX;

  /** The storage of the folder on screen, for a file that does not say its own. */
  readonly storageType = computed(() => this.selectedDirectoryState()?.storageType);

  readonly directories = computed<DirectoryItem[]>(
    () => this.selectedDirectoryState()?.directory?.directories ?? []
  );

  readonly files = computed<FileItem[]>(
    () => this.selectedDirectoryState()?.directory?.files ?? []
  );

  readonly folderCount = computed(() => this.directories().length);
  readonly fileCount = computed(() => this.files().length);

  readonly hasContent = computed(() => this.folderCount() > 0 || this.fileCount() > 0);

  readonly rows = computed<ListingRow[]>(() => [
    ...this.directories().map((d) => ({ ...d, itemType: 'directory' as const })),
    ...this.files().map((f) => ({ ...f, itemType: 'file' as const })),
  ]);

  private readonly searchState = computed(() =>
    this.storageStore.getSearchState(this.deviceId())()
  );

  readonly hasSearched = computed(() => this.searchState()?.hasSearched ?? false);
  readonly isSearching = computed(() => this.searchState()?.isSearching ?? false);
  readonly searchError = computed(() => this.searchState()?.error ?? null);
  readonly searchResults = computed<FileItem[]>(() => this.searchState()?.results ?? []);

  /** The row selected in the folder on screen. Another folder, storage or device starts with none. */
  private readonly selectedPath = linkedSignal<string, string | null>({
    source: () => this.listing(),
    computation: () => null,
  });
  private readonly selectedResult = signal<{ path: string; storageType?: StorageType } | null>(
    null
  );

  trackByPath = (_index: number, row: ListingRow): string => row.path;

  /** Search spans both storages, so the same path can appear twice; the storage keeps them apart. */
  trackResultByKey = (_index: number, result: FileItem): string =>
    `${result.storageType ?? ''}:${result.path}`;

  isDirectoryRow(row: ListingRow): row is DirectoryRow {
    return row.itemType === 'directory';
  }

  isSelected(row: ListingRow): boolean {
    return this.selectedPath() === row.path;
  }

  isSelectedResult(result: FileItem): boolean {
    const selected = this.selectedResult();
    return selected?.path === result.path && selected.storageType === result.storageType;
  }

  onDirectorySelected(directory: DirectoryItem): void {
    this.selectedPath.set(directory.path);
  }

  onDirectoryActivated(directory: DirectoryItem): void {
    const state = this.selectedDirectoryState();
    if (!state) return;

    void this.storageStore.navigateToDirectory({
      deviceId: this.deviceId(),
      storageType: state.storageType,
      path: directory.path,
    });
    this.selectedPath.set(null);
  }

  onFileSelected(file: FileItem): void {
    this.selectedPath.set(file.path);
  }

  onResultSelected(result: FileItem): void {
    this.selectedResult.set({ path: result.path, storageType: result.storageType });
  }

  /**
   * Jumps to the containing directory of a search result. Navigating also clears the active
   * search, landing the listing on that directory.
   */
  onJumpToDirectory(file: FileItem): void {
    const state = this.selectedDirectoryState();
    if (!state) return;

    void this.storageStore.navigateToDirectory({
      deviceId: this.deviceId(),
      storageType: file.storageType ?? state.storageType,
      path: file.parentPath,
    });
  }
}
