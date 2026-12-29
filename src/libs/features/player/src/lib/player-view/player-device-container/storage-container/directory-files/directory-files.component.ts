import {
  ChangeDetectionStrategy,
  Component,
  input,
  inject,
  computed,
  signal,
  effect,
  viewChild,
  DestroyRef,
  Injector,
  afterNextRender,
} from '@angular/core';

import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { take } from 'rxjs';
import {
  DirectoryItemComponent,
  KeepDrawnDirective,
  STORAGE_ITEM_HEIGHT_PX,
  ScalingCardComponent,
  StorageDeviceItemComponent,
} from '@teensyrom-nx/ui/components';
import { StorageStore, PLAYER_CONTEXT, IPlayerContext } from '@teensyrom-nx/application';
import {
  DirectoryItem,
  FileItem,
  LaunchMode,
  StorageDeviceItem,
  StorageType,
  isLaunchable,
} from '@teensyrom-nx/domain';
import { FileItemComponent } from './file-item/file-item.component';
import { DirectoryTrailContainerComponent } from '../directory-trail-container/directory-trail-container.component';
import { SearchToolbarComponent } from '../search-toolbar/search-toolbar.component';

/**
 * Smart container component for displaying and managing directory contents (folders and files).
 *
 * **Performance Optimization**: Uses Angular CDK Virtual Scrolling to efficiently render large
 * file listings (2000+ items) by only rendering visible items (~30) and recycling DOM nodes.
 * Virtual scroll handles all rendering optimization - no manual batching needed.
 *
 * **Key Features**:
 * - Virtual scrolling for optimal performance with large directories (2000+ files)
 * - Smooth scroll that centres the currently playing file, however large the directory
 * - Selection highlighting with single-click
 * - Directory navigation on double-click
 * - File playback launch on double-click
 * - Real-time playing file indicator
 * - Error state visualization
 *
 * **Virtual Scrolling Configuration**:
 * - itemSize: the height of a storage row, `STORAGE_ITEM_HEIGHT_PX`
 * - minBufferPx: 200px (pre-render buffer above/below viewport)
 * - maxBufferPx: 400px (maximum buffer before recycling)
 *
 * **Performance Metrics** (2000 items):
 * - DOM nodes: ~30 (vs 2000 without virtual scrolling)
 * - Initial render: <50ms (one change detection cycle)
 * - Scroll: 60fps smooth
 *
 * @see {@link https://material.angular.io/cdk/scrolling/overview Angular CDK Virtual Scrolling}
 */
@Component({
  selector: 'lib-directory-files',
  imports: [
    ScalingCardComponent,
    DirectoryItemComponent,
    FileItemComponent,
    StorageDeviceItemComponent,
    ScrollingModule,
    DirectoryTrailContainerComponent,
    SearchToolbarComponent,
    KeepDrawnDirective,
  ],
  templateUrl: './directory-files.component.html',
  styleUrls: ['./directory-files.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DirectoryFilesComponent {
  deviceId = input.required<string>();
  animationTrigger = input<boolean>(true);
  /** Changes to bring the playing file into view again, though the folder may be the same. */
  revealPlayingRequest = input<number>(0);

  /** The list currently on screen, used to scroll to the currently playing file. */
  private readonly viewport = viewChild('viewport', { read: CdkVirtualScrollViewport });
  private readonly keepDrawn = viewChild('viewport', { read: KeepDrawnDirective });

  protected readonly rowHeight = STORAGE_ITEM_HEIGHT_PX;

  private readonly injector = inject(Injector);
  private readonly storageStore = inject(StorageStore);
  private readonly playerContext: IPlayerContext = inject(PLAYER_CONTEXT);

  /**
   * Computed signal to detect if we're at device level (showing storage devices)
   * vs storage level (showing directory contents).
   */
  readonly isDeviceLevelView = computed(() =>
    this.storageStore.isDeviceLevelView(this.deviceId())()
  );

  /**
   * Computed signal that builds the list of available storage devices for this device.
   * Only populated when at device level for performance.
   */
  readonly storageDevices = computed<StorageDeviceItem[]>(() => {
    if (!this.isDeviceLevelView()) return [];

    const entries = Object.values(this.storageStore.getDeviceStorageEntries(this.deviceId())());
    return entries.map((entry) => ({
      name: entry.storageType === StorageType.Sd ? 'SD Storage' : 'USB Storage',
      storageType: entry.storageType,
      // Icons match directory-tree-node component for consistency
      icon: entry.storageType === StorageType.Sd ? 'sd_storage' : 'usb',
      deviceId: this.deviceId(),
      itemType: 'storage-device' as const,
    }));
  });

  readonly selectedDirectoryState = computed(() =>
    this.storageStore.getSelectedDirectoryState(this.deviceId())()
  );

  /** Names the folder on screen: its list only goes back to where it was left in the same folder. */
  readonly listing = computed(() => {
    const state = this.selectedDirectoryState();
    return `${this.deviceId()}/${state?.storageType}:${state?.currentPath}`;
  });

  readonly directoryContents = computed(() => {
    const state = this.selectedDirectoryState();
    if (!state?.directory) {
      return { files: [], directories: [], hasContent: false };
    }

    return {
      files: state.directory.files || [],
      directories: state.directory.directories || [],
      hasContent: true,
      currentPath: state.currentPath,
      storageType: state.storageType,
      deviceId: state.deviceId,
      isLoading: state.isLoading,
      error: state.error,
    };
  });

  /**
   * Combined list of directories and files for virtual scroll rendering.
   * Virtual scroll handles rendering only visible items (~30 out of potentially 2000+).
   * No manual batching needed - let CDK do its job.
   */
  readonly directoriesAndFiles = computed(() => {
    const contents = this.directoryContents();
    if (!contents.hasContent) {
      return [];
    }

    return [
      ...contents.directories.map((item) => ({ ...item, itemType: 'directory' as const })),
      ...contents.files.map((item) => ({ ...item, itemType: 'file' as const })),
    ];
  });

  readonly selectedItem = signal<DirectoryItem | FileItem | null>(null);

  // Get current playing file from player context
  readonly currentPlayingFile = computed(() =>
    this.playerContext.getCurrentFile(this.deviceId())()
  );

  // Get file context to know when directory content is available
  readonly playerFileContext = computed(() => this.playerContext.getFileContext(this.deviceId())());

  /** Cancels the scroll to the playing file that is still waiting for the list to be drawn. */
  private cancelPendingScroll: () => void = () => undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancelPendingScroll());

    // Effect to automatically select and position viewport to show the currently playing file
    effect(() => {
      this.revealPlayingRequest();
      const playingFile = this.currentPlayingFile();
      const fileContext = this.playerFileContext();
      const isLoading = this.directoryContents().isLoading;
      const items = this.directoriesAndFiles();
      const viewport = this.viewport();
      const keepDrawn = this.keepDrawn();

      // Ahead of every early return, so a waiting scroll never lands in another folder.
      this.cancelPendingScroll();

      // While the next folder loads, the rows are still the previous folder's.
      if (!playingFile || items.length === 0 || !viewport || !keepDrawn || isLoading) {
        return;
      }

      // In directory mode, the file should already be in the current directory
      // In shuffle mode, we need to wait for the directory context to be loaded after navigation
      const currentLaunchMode = this.playerContext.getLaunchMode(this.deviceId())();

      if (currentLaunchMode === LaunchMode.Shuffle) {
        // For shuffle mode, wait for file context to be populated with directory files
        // This happens after loadDirectoryContextForRandomFile is called
        if (!fileContext || fileContext.files.length === 0) {
          return; // Directory context not loaded yet
        }
      }

      // Find the playing file in the current directory
      const playingFileIndex = items.findIndex((item) => this.isSameFile(item, playingFile.file));

      if (playingFileIndex !== -1) {
        // Select the playing file
        this.selectedItem.set(items[playingFileIndex]);
        this.centreRowWhenDrawn(viewport, keepDrawn, playingFileIndex);
      }
    });
  }

  /**
   * Smoothly scrolls the row at `index` to the middle of the list once the list can be scrolled.
   * A list that is off the page, covered by search results or play history, is waited on until it is
   * back. A list that was only just created has not measured itself and would lose the scroll, so it
   * is first waited on for its rendered range, then for one more render that gives it its full
   * height.
   */
  private centreRowWhenDrawn(
    viewport: CdkVirtualScrollViewport,
    keepDrawn: KeepDrawnDirective,
    index: number
  ): void {
    const render = afterNextRender(
      () => {
        if (!keepDrawn.isOnPage) {
          const back = keepDrawn.measured.subscribe(() => {
            back.unsubscribe();
            this.centreRowWhenDrawn(viewport, keepDrawn, index);
          });
          this.cancelPendingScroll = () => back.unsubscribe();
          return;
        }

        if (viewport.getRenderedRange().end === 0) {
          const measured = viewport.renderedRangeStream
            .pipe(take(1))
            .subscribe(() => this.centreRowWhenDrawn(viewport, keepDrawn, index));
          this.cancelPendingScroll = () => measured.unsubscribe();
          return;
        }

        viewport.checkViewportSize();
        const offset = index * this.rowHeight - (viewport.getViewportSize() - this.rowHeight) / 2;
        viewport.scrollToOffset(Math.max(0, offset), 'smooth');
      },
      { injector: this.injector }
    );
    this.cancelPendingScroll = () => render.destroy();
  }

  isDirectory(item: DirectoryItem | FileItem): item is DirectoryItem {
    return 'itemType' in item && (item as { itemType: string }).itemType === 'directory';
  }

  trackByPath(_index: number, item: DirectoryItem | FileItem): string {
    return item.path;
  }

  /**
   * Track storage devices by storage type for Angular change detection.
   * Used in device-level view with virtual scrolling.
   */
  trackByStorageType = (_index: number, item: StorageDeviceItem): StorageType => item.storageType;

  isSelected(item: DirectoryItem | FileItem): boolean {
    const selected = this.selectedItem();
    return selected !== null && selected.path === item.path;
  }

  isCurrentlyPlaying(item: DirectoryItem | FileItem): boolean {
    const playingFile = this.currentPlayingFile();
    return playingFile !== null && this.isSameFile(item, playingFile.file);
  }

  /** SD and USB can hold the same paths, so the storage shown has to be the file's own too. */
  private isSameFile(item: DirectoryItem | FileItem, file: FileItem): boolean {
    if (item.path !== file.path) return false;
    return !file.storageType || file.storageType === this.selectedDirectoryState()?.storageType;
  }

  hasCurrentFileError = computed(() => this.playerContext.getError(this.deviceId())() !== null);

  onItemSelected(item: DirectoryItem | FileItem): void {
    this.selectedItem.set(item);
  }

  onDirectoryDoubleClick(directory: DirectoryItem): void {
    const contents = this.directoryContents();
    if (contents.storageType && contents.deviceId) {
      this.storageStore.navigateToDirectory({
        deviceId: contents.deviceId,
        storageType: contents.storageType,
        path: directory.path,
      });
      this.selectedItem.set(null);
    }
  }

  onFileDoubleClick(file: FileItem): void {
    const contents = this.directoryContents();
    if (!contents.deviceId || !isLaunchable(file)) {
      return;
    }

    this.selectedItem.set(file);
    // storageType derived from file object
    void this.playerContext.launchFileWithContext({
      deviceId: contents.deviceId,
      file,
      storageType: file.storageType,
      directoryPath: contents.currentPath ?? '/',
      files: contents.files,
      launchMode: LaunchMode.Directory,
    });
  }

  /**
   * Handler for selecting a storage device (single click).
   * Uses type assertion as selectedItem handles multiple item types.
   */
  onStorageDeviceSelected(device: StorageDeviceItem): void {
    this.selectedItem.set(device as unknown as DirectoryItem);
  }

  /**
   * Handler for navigating into a storage device (double click).
   * Navigates to the root directory of the selected storage.
   */
  onStorageDeviceDoubleClick(device: StorageDeviceItem): void {
    this.storageStore.navigateToDirectory({
      deviceId: device.deviceId,
      storageType: device.storageType,
      path: '/',
    });
    this.selectedItem.set(null);
  }

  /**
   * Check if a storage device is currently selected.
   * Uses type guard to safely check storageType property.
   */
  isStorageDeviceSelected(device: StorageDeviceItem): boolean {
    const selected = this.selectedItem();
    if (!selected || !('itemType' in selected)) return false;
    return (selected as { storageType?: StorageType }).storageType === device.storageType;
  }
}
