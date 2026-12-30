import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Component, input, signal, ChangeDetectionStrategy, type WritableSignal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { vi } from 'vitest';
import { StorageStore, StorageDirectoryState, SearchState } from '@teensyrom-nx/application';
import { DirectoryItem, FileItem, StorageType } from '@teensyrom-nx/domain';
import { DirectoryItemComponent, FileItemComponent } from '@teensyrom-nx/ui/components';
import { createTestFileItem } from '@teensyrom-nx/testing/fixtures';
import { TransferDirectoryListingComponent } from './transfer-directory-listing.component';
import { DirectoryTrailContainerComponent } from '../directory-trail-container/directory-trail-container.component';
import { TransferSearchToolbarComponent } from './transfer-search-toolbar/transfer-search-toolbar.component';

@Component({
  selector: 'lib-directory-trail-container',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '<div class="mock-directory-trail"></div>',
})
class MockDirectoryTrailContainerComponent {
  deviceId = input.required<string>();
}

@Component({
  selector: 'lib-transfer-search-toolbar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '<div class="mock-search-toolbar"></div>',
})
class MockTransferSearchToolbarComponent {
  deviceId = input.required<string>();
}

const mockDirectory: DirectoryItem = { name: 'Games', path: '/games' };
const mockFile = createTestFileItem({
  name: 'existing.sid',
  path: '/existing.sid',
  parentPath: '/',
});
const otherFile = createTestFileItem({ name: 'other.sid', path: '/other.sid', parentPath: '/' });
const mockResult = createTestFileItem({
  name: 'aces-high.sid',
  path: '/music/iron-maiden/aces-high.sid',
  parentPath: '/music/iron-maiden',
});

function stateWith(overrides: Partial<StorageDirectoryState>): StorageDirectoryState {
  return {
    deviceId: 'device-1',
    storageType: StorageType.Sd,
    currentPath: '/',
    directory: { directories: [], files: [], path: '/' },
    isLoaded: true,
    isLoading: false,
    error: null,
    lastLoadTime: Date.now(),
    ...overrides,
  };
}

function searchStateWith(overrides: Partial<SearchState>): SearchState {
  return {
    searchText: 'aces high',
    filterType: null,
    results: [],
    isSearching: false,
    hasSearched: true,
    error: null,
    ...overrides,
  };
}

describe('TransferDirectoryListingComponent', () => {
  let fixture: ComponentFixture<TransferDirectoryListingComponent>;
  let component: TransferDirectoryListingComponent;
  /** The folder on screen; set it to show another. */
  let shown: WritableSignal<StorageDirectoryState | null>;
  let mockStorageStore: {
    isDeviceLevelView: ReturnType<typeof vi.fn>;
    getSelectedDirectoryState: ReturnType<typeof vi.fn>;
    getSearchState: ReturnType<typeof vi.fn>;
    navigateToDirectory: ReturnType<typeof vi.fn>;
  };

  const setup = async (
    state: StorageDirectoryState | null,
    isDeviceLevel = false,
    searchState: SearchState | null = null
  ) => {
    shown = signal(state);
    mockStorageStore = {
      isDeviceLevelView: vi.fn(() => signal(isDeviceLevel).asReadonly()),
      getSelectedDirectoryState: vi.fn(() => shown.asReadonly()),
      getSearchState: vi.fn(() => signal(searchState).asReadonly()),
      navigateToDirectory: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [TransferDirectoryListingComponent],
      providers: [provideNoopAnimations(), { provide: StorageStore, useValue: mockStorageStore }],
    })
      .overrideComponent(TransferDirectoryListingComponent, {
        remove: { imports: [DirectoryTrailContainerComponent, TransferSearchToolbarComponent] },
        add: { imports: [MockDirectoryTrailContainerComponent, MockTransferSearchToolbarComponent] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(TransferDirectoryListingComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('deviceId', 'device-1');
    fixture.detectChanges();
  };

  /** The file rows on screen, in list order. */
  const fileRows = (): FileItemComponent[] =>
    fixture.debugElement
      .queryAll(By.directive(FileItemComponent))
      .map((row) => row.componentInstance as FileItemComponent);

  it('creates', async () => {
    await setup(stateWith({ directory: { directories: [mockDirectory], files: [], path: '/' } }));
    expect(component).toBeTruthy();
  });

  describe('folder rows', () => {
    it('navigates on itemDoubleClicked using the current storageType and the folder path', async () => {
      await setup(stateWith({ directory: { directories: [mockDirectory], files: [], path: '/' } }));

      component.onDirectoryActivated(mockDirectory);

      expect(mockStorageStore.navigateToDirectory).toHaveBeenCalledWith({
        deviceId: 'device-1',
        storageType: StorageType.Sd,
        path: '/games',
      });
    });

    it('only sets local selection on itemSelected, without navigating', async () => {
      await setup(stateWith({ directory: { directories: [mockDirectory], files: [], path: '/' } }));

      component.onDirectorySelected(mockDirectory);

      expect(component.isSelected({ ...mockDirectory, itemType: 'directory' })).toBe(true);
      expect(mockStorageStore.navigateToDirectory).not.toHaveBeenCalled();
    });

    it('clears the local selection after navigating', async () => {
      await setup(stateWith({ directory: { directories: [mockDirectory], files: [], path: '/' } }));

      component.onDirectorySelected(mockDirectory);
      expect(component.isSelected({ ...mockDirectory, itemType: 'directory' })).toBe(true);

      component.onDirectoryActivated(mockDirectory);

      expect(component.isSelected({ ...mockDirectory, itemType: 'directory' })).toBe(false);
    });

    it('binds itemDoubleClicked and itemSelected on the rendered directory item, not single click', async () => {
      await setup(stateWith({ directory: { directories: [mockDirectory], files: [], path: '/' } }));
      fixture.detectChanges();

      const directoryItem = fixture.debugElement.query(By.directive(DirectoryItemComponent));
      expect(directoryItem).toBeTruthy();

      directoryItem.componentInstance.itemDoubleClicked.emit(mockDirectory);
      expect(mockStorageStore.navigateToDirectory).toHaveBeenCalledWith({
        deviceId: 'device-1',
        storageType: StorageType.Sd,
        path: '/games',
      });
    });
  });

  describe('file rows', () => {
    it('lists folders before files', async () => {
      await setup(
        stateWith({ directory: { directories: [mockDirectory], files: [mockFile], path: '/' } })
      );

      expect(component.rows().map((r) => r.itemType)).toEqual(['directory', 'file']);
    });

    it("gives a file row the shown directory's storage, with no folder path or button", async () => {
      await setup(
        stateWith({
          storageType: StorageType.Usb,
          directory: { directories: [], files: [mockFile], path: '/' },
        })
      );
      fixture.detectChanges();

      const [row] = fileRows();
      expect(row.file()).toEqual(expect.objectContaining(mockFile));
      expect(row.storageType()).toBe(StorageType.Usb);
      expect(row.showFolder()).toBe(false);
      expect(row.selected()).toBe(false);
    });

    it('selects one file at a time, and navigates nowhere', async () => {
      await setup(
        stateWith({ directory: { directories: [], files: [mockFile, otherFile], path: '/' } })
      );
      fixture.detectChanges();

      fileRows()[0].selectedChange.emit();
      fileRows()[0].activated.emit();
      fixture.detectChanges();
      expect(fileRows().map((row) => row.selected())).toEqual([true, false]);

      fileRows()[1].selectedChange.emit();
      fixture.detectChanges();
      expect(fileRows().map((row) => row.selected())).toEqual([false, true]);
      expect(mockStorageStore.navigateToDirectory).not.toHaveBeenCalled();
    });

    // SD and USB, and two carts, can hold the same path.
    it.each([
      ['storage', { storageType: StorageType.Usb }],
      ['folder', { currentPath: '/games' }],
    ])('starts another %s with nothing selected', async (_kind, elsewhere) => {
      const directory = { directories: [], files: [mockFile], path: '/' };
      await setup(stateWith({ directory }));
      fixture.detectChanges();
      fileRows()[0].selectedChange.emit();
      fixture.detectChanges();
      expect(fileRows()[0].selected()).toBe(true);

      shown.set(stateWith({ directory, ...elsewhere }));
      fixture.detectChanges();

      expect(fileRows()[0].selected()).toBe(false);
    });

    it('moves the selection between a folder and a file', async () => {
      await setup(
        stateWith({ directory: { directories: [mockDirectory], files: [mockFile], path: '/' } })
      );
      fixture.detectChanges();
      const folder = fixture.debugElement.query(By.directive(DirectoryItemComponent))
        .componentInstance as DirectoryItemComponent;

      folder.itemSelected.emit(mockDirectory);
      fixture.detectChanges();
      expect(folder.selected()).toBe(true);
      expect(fileRows()[0].selected()).toBe(false);

      fileRows()[0].selectedChange.emit();
      fixture.detectChanges();
      expect(folder.selected()).toBe(false);
      expect(fileRows()[0].selected()).toBe(true);
    });
  });

  describe('empty and device-level states', () => {
    it('shows the empty-state treatment when the device is at device level', async () => {
      await setup(null, true);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('lib-empty-state-message')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('.listing-viewport')).toBeFalsy();
    });

    it('shows the empty-state treatment when the directory is empty', async () => {
      await setup(stateWith({ directory: { directories: [], files: [], path: '/' } }));
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('lib-empty-state-message')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('.listing-viewport')).toBeFalsy();
    });

    it('renders the viewport instead of the empty state when content exists', async () => {
      await setup(stateWith({ directory: { directories: [mockDirectory], files: [], path: '/' } }));
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('lib-empty-state-message')).toBeFalsy();
      expect(fixture.nativeElement.querySelector('.listing-viewport')).toBeTruthy();
    });
  });

  describe('search results', () => {
    it('renders result rows instead of directory rows when hasSearched is true', async () => {
      await setup(
        stateWith({ directory: { directories: [mockDirectory], files: [], path: '/' } }),
        false,
        searchStateWith({ results: [mockResult] })
      );
      fixture.detectChanges();

      expect(fixture.debugElement.query(By.directive(DirectoryItemComponent))).toBeFalsy();
      expect(fileRows().map((row) => row.file())).toEqual([mockResult]);
      expect(fileRows()[0].showFolder()).toBe(true);
    });

    it('selects a result without selecting its twin on the other storage', async () => {
      const sdTwin = { ...mockResult, storageType: StorageType.Sd };
      const usbTwin = { ...mockResult, storageType: StorageType.Usb };
      await setup(stateWith({}), false, searchStateWith({ results: [sdTwin, usbTwin] }));
      fixture.detectChanges();

      expect(fileRows().map((row) => row.storage())).toEqual([StorageType.Sd, StorageType.Usb]);
      expect(fileRows().map((row) => row.selected())).toEqual([false, false]);

      fileRows()[1].selectedChange.emit();
      fileRows()[1].activated.emit();
      fixture.detectChanges();
      expect(fileRows().map((row) => row.selected())).toEqual([false, true]);

      fileRows()[0].selectedChange.emit();
      fixture.detectChanges();
      expect(fileRows().map((row) => row.selected())).toEqual([true, false]);
      expect(mockStorageStore.navigateToDirectory).not.toHaveBeenCalled();
    });

    it("gives a result without its own storage the shown directory's", async () => {
      await setup(
        stateWith({ storageType: StorageType.Usb }),
        false,
        searchStateWith({ results: [mockResult] })
      );
      fixture.detectChanges();

      expect(fileRows()[0].storage()).toBe(StorageType.Usb);
    });

    it('the jump-to-directory affordance navigates using the parentPath and current storageType', async () => {
      await setup(
        stateWith({ storageType: StorageType.Usb }),
        false,
        searchStateWith({ results: [mockResult] })
      );
      fixture.detectChanges();

      fileRows()[0].folderRequested.emit();

      expect(mockStorageStore.navigateToDirectory).toHaveBeenCalledWith({
        deviceId: 'device-1',
        storageType: StorageType.Usb,
        path: '/music/iron-maiden',
      });
    });

    it('jump-to-directory uses the result\'s storageType when it differs from the currently-browsed storage', async () => {
      const crossStorageResult: FileItem = {
        name: 'aces-high.sid',
        path: '/music/iron-maiden/aces-high.sid',
        parentPath: '/music/iron-maiden',
        storageType: StorageType.Usb,
      } as FileItem;

      await setup(
        stateWith({ storageType: StorageType.Sd }),
        false,
        searchStateWith({ results: [crossStorageResult] })
      );
      fixture.detectChanges();

      fileRows()[0].folderRequested.emit();

      expect(mockStorageStore.navigateToDirectory).toHaveBeenCalledWith({
        deviceId: 'device-1',
        storageType: StorageType.Usb,
        path: '/music/iron-maiden',
      });
    });

    it('with no search active, directory rows still render and folders still navigate', async () => {
      await setup(
        stateWith({ directory: { directories: [mockDirectory], files: [], path: '/' } }),
        false,
        null
      );
      fixture.detectChanges();

      const directoryItem = fixture.debugElement.query(By.directive(DirectoryItemComponent));
      expect(directoryItem).toBeTruthy();

      directoryItem.componentInstance.itemDoubleClicked.emit(mockDirectory);
      expect(mockStorageStore.navigateToDirectory).toHaveBeenCalledWith({
        deviceId: 'device-1',
        storageType: StorageType.Sd,
        path: '/games',
      });
    });
  });

  describe('search states', () => {
    it('shows an in-flight message while isSearching is true', async () => {
      await setup(stateWith({}), false, searchStateWith({ isSearching: true, results: [] }));
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('lib-empty-state-message')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('.listing-viewport')).toBeFalsy();
    });

    it('shows an error message when the search failed', async () => {
      await setup(stateWith({}), false, searchStateWith({ error: 'Search failed', results: [] }));
      fixture.detectChanges();

      const emptyState = fixture.nativeElement.querySelector('lib-empty-state-message');
      expect(emptyState).toBeTruthy();
      expect(fixture.nativeElement.querySelector('.listing-viewport')).toBeFalsy();
    });

    it('shows an empty-results message when hasSearched is true with zero results', async () => {
      await setup(stateWith({}), false, searchStateWith({ results: [] }));
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('lib-empty-state-message')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('.listing-viewport')).toBeFalsy();
    });
  });
});
