import { vi } from 'vitest';
import { of, Subject, type Observable } from 'rxjs';
import { signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CdkFixedSizeVirtualScroll, ScrollingModule } from '@angular/cdk/scrolling';
import { By } from '@angular/platform-browser';
import { DeviceStore, StorageStore } from '@teensyrom-nx/application';
import type { IPlayerContext, LaunchedFile, PlayerFileContext } from '@teensyrom-nx/application';
import {
  STORAGE_SERVICE,
  StorageType,
  LaunchMode,
  type DirectoryItem,
  type FileItem,
  FileItemType,
  type StorageDirectory,
} from '@teensyrom-nx/domain';
import {
  FileItemComponent,
  KeepDrawnDirective,
  STORAGE_ITEM_HEIGHT_PX,
} from '@teensyrom-nx/ui/components';
import { renderPlayerComponent } from '../../../../../testing/render-player-component';
import { createMockStorageService, createTestFileItem, createTestStorageDirectory } from '@teensyrom-nx/testing/fixtures';
import { DirectoryFilesComponent } from './directory-files.component';

describe('DirectoryFilesComponent', () => {
  const deviceId = 'device-1';
  const directoryItem: DirectoryItem = { name: 'Games', path: '/games' };
  const fileItem: FileItem = createTestFileItem({
    name: 'test-file.sid',
    path: '/test-file.sid',
    storageType: StorageType.Sd,
  });

  beforeEach(() => {
    // The virtual scroll viewport calls Element.scrollTo internally; jsdom doesn't implement it.
    Element.prototype.scrollTo = vi.fn();
  });

  interface RenderOverrides {
    realChildren?: Type<unknown>[];
    files?: FileItem[];
  }

  function render(playerContext: Partial<IPlayerContext> = {}, overrides: RenderOverrides = {}) {
    const result = renderPlayerComponent(DirectoryFilesComponent, {
      inputs: { deviceId },
      playerContext,
      realChildren: overrides.realChildren,
      providers: [
        { provide: DeviceStore, useValue: { indexStorage: vi.fn() } },
        {
          provide: STORAGE_SERVICE,
          useValue: createMockStorageService({
            getDirectory: vi.fn().mockReturnValue(
              of(
                createTestStorageDirectory({
                  directories: [directoryItem],
                  files: overrides.files ?? [fileItem],
                })
              )
            ),
          }),
        },
      ],
    });
    const storageStore = TestBed.inject(StorageStore);
    return { ...result, storageStore };
  }

  async function renderWithStorageLevelContent(
    playerContext: Partial<IPlayerContext> = {},
    overrides: RenderOverrides = {}
  ) {
    const rendered = render(playerContext, overrides);
    await rendered.storageStore.initializeStorage({ deviceId, storageType: StorageType.Sd });
    rendered.fixture.detectChanges();
    return rendered;
  }

  async function renderAtDeviceLevel() {
    const rendered = render();
    await rendered.storageStore.initializeStorage({ deviceId, storageType: StorageType.Sd });
    await rendered.storageStore.initializeStorage({ deviceId, storageType: StorageType.Usb });
    rendered.storageStore.navigateToDeviceLevel({ deviceId });
    rendered.fixture.detectChanges();
    return rendered;
  }

  it('creates the component', () => {
    const { component } = render();
    expect(component).toBeTruthy();
  });

  it('combines directories and files into one tagged data source', async () => {
    const { component } = await renderWithStorageLevelContent();
    const combined = component.directoriesAndFiles();

    expect(combined).toHaveLength(2);
    expect(combined[0]).toHaveProperty('itemType', 'directory');
    expect(combined[1]).toHaveProperty('itemType', 'file');
  });

  it('discriminates directories from files with the type guard', async () => {
    const { component } = await renderWithStorageLevelContent();
    const [directory, file] = component.directoriesAndFiles();

    expect(component.isDirectory(directory)).toBe(true);
    expect(component.isDirectory(file)).toBe(false);
  });

  it('updates the selection when an item is clicked', async () => {
    const { component } = await renderWithStorageLevelContent();
    const [directory] = component.directoriesAndFiles();

    component.onItemSelected(directory);

    expect(component.selectedItem()).toEqual(directory);
  });

  it('navigates into a directory on double-click', async () => {
    const { component, storageStore } = await renderWithStorageLevelContent();
    const [directory] = component.directoriesAndFiles();
    const navigateToDirectory = vi
      .spyOn(storageStore, 'navigateToDirectory')
      .mockImplementation(async () => undefined);

    component.onDirectoryDoubleClick(directory as DirectoryItem);

    expect(navigateToDirectory).toHaveBeenCalledWith({
      deviceId,
      storageType: StorageType.Sd,
      path: directory.path,
    });
  });

  it('clears the selection when navigating into a directory', async () => {
    const { component, storageStore } = await renderWithStorageLevelContent();
    vi.spyOn(storageStore, 'navigateToDirectory').mockImplementation(async () => undefined);
    const [directory] = component.directoriesAndFiles();
    component.onItemSelected(directory);
    expect(component.selectedItem()).toBeTruthy();

    component.onDirectoryDoubleClick(directory as DirectoryItem);

    expect(component.selectedItem()).toBeNull();
  });

  it('launches a file via the player context on double-click', async () => {
    const launchFileWithContext = vi.fn().mockResolvedValue(undefined);
    const { component } = await renderWithStorageLevelContent({ launchFileWithContext });
    const [, file] = component.directoriesAndFiles();

    component.onFileDoubleClick(file as FileItem);

    expect(launchFileWithContext).toHaveBeenCalledWith({
      deviceId,
      storageType: StorageType.Sd,
      file,
      directoryPath: '/',
      files: expect.arrayContaining([fileItem]),
      launchMode: LaunchMode.Directory,
    });
  });

  it('does not launch or select an unknown file on double-click', async () => {
    const launchFileWithContext = vi.fn().mockResolvedValue(undefined);
    const { component } = await renderWithStorageLevelContent({ launchFileWithContext });
    const unknownFile = createTestFileItem({
      name: 'b.bin',
      path: '/b.bin',
      type: FileItemType.Unknown,
      storageType: StorageType.Sd,
    });

    component.onFileDoubleClick(unknownFile);

    expect(launchFileWithContext).not.toHaveBeenCalled();
    expect(component.selectedItem()).toBeNull();
  });

  describe('file rows', () => {
    async function renderFileRow(playerContext: Partial<IPlayerContext> = {}, files?: FileItem[]) {
      // Files are only rendered via the real `*cdkVirtualFor` directive.
      const rendered = await renderWithStorageLevelContent(playerContext, {
        realChildren: [ScrollingModule, FileItemComponent],
        files,
      });
      rendered.fixture.detectChanges();
      await rendered.fixture.whenStable();
      rendered.fixture.detectChanges();

      const row = rendered.fixture.debugElement.query(By.directive(FileItemComponent));
      return {
        ...rendered,
        row: row.componentInstance as FileItemComponent,
        element: row.nativeElement.querySelector('lib-storage-item') as HTMLElement,
      };
    }

    it('gives a row its file and the shown storage, with no folder path or button', async () => {
      const unlabelled = createTestFileItem({ name: 'a.sid', path: '/a.sid' });
      const { row } = await renderFileRow({}, [unlabelled]);

      expect(row.file()).toEqual(expect.objectContaining(unlabelled));
      expect(row.storageType()).toBe(StorageType.Sd);
      expect(row.showFolder()).toBe(false);
    });

    it('selects a file, without launching it, when its row is clicked', async () => {
      const launchFileWithContext = vi.fn();
      const { component, fixture, element } = await renderFileRow({ launchFileWithContext });

      element.click();
      fixture.detectChanges();

      expect(component.selectedItem()?.path).toBe(fileItem.path);
      expect(element.classList).toContain('selected');
      expect(launchFileWithContext).not.toHaveBeenCalled();
    });

    it('launches a file when its row is double-clicked', async () => {
      const launchFileWithContext = vi.fn().mockResolvedValue(undefined);
      const { element } = await renderFileRow({ launchFileWithContext });

      element.dispatchEvent(new MouseEvent('dblclick'));

      expect(launchFileWithContext).toHaveBeenCalledWith(
        expect.objectContaining({
          deviceId,
          file: expect.objectContaining({ path: fileItem.path }),
        })
      );
    });
  });

  it('reports selection state per item', async () => {
    const { component } = await renderWithStorageLevelContent();
    const [directory, file] = component.directoriesAndFiles();
    component.onItemSelected(directory);

    expect(component.isSelected(directory)).toBe(true);
    expect(component.isSelected(file)).toBe(false);
  });

  it('reflects the currently playing file from the player context', async () => {
    const currentFile = signal<LaunchedFile | null>(null);
    const { component, fixture } = await renderWithStorageLevelContent({
      getCurrentFile: vi.fn(() => currentFile.asReadonly()),
    });
    const [, file] = component.directoriesAndFiles() as [unknown, FileItem];

    expect(component.isCurrentlyPlaying(file)).toBe(false);

    currentFile.set({
      storageKey: 'device-1-SD',
      file,
      parentPath: '/',
      launchedAt: Date.now(),
      isCompatible: true,
    });
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.isCurrentlyPlaying(file)).toBe(true);
  });

  describe('current-file error state', () => {
    it('reports no error by default', async () => {
      const { component } = await renderWithStorageLevelContent();
      expect(component.hasCurrentFileError()).toBe(false);
    });

    it('reports true when the player context has an error', async () => {
      const error = signal<string | null>('Launch failed: incompatible file');
      const { component } = await renderWithStorageLevelContent({
        getError: vi.fn(() => error.asReadonly()),
      });

      expect(component.hasCurrentFileError()).toBe(true);
    });
  });

  it('tells the virtual scroll viewport the height of a storage row', async () => {
    const { fixture } = await renderWithStorageLevelContent(
      {},
      { realChildren: [ScrollingModule] }
    );
    const strategy = fixture.debugElement
      .query(By.directive(CdkFixedSizeVirtualScroll))
      .injector.get(CdkFixedSizeVirtualScroll);

    expect(strategy.itemSize).toBe(STORAGE_ITEM_HEIGHT_PX);
  });

  describe('header slot', () => {
    it('renders the directory trail in the header slot at storage level', async () => {
      const { fixture } = await renderWithStorageLevelContent();

      const trail = fixture.nativeElement.querySelector('lib-directory-trail-container');
      expect(trail).toBeTruthy();
      expect(trail.closest('.header-toolbar')?.getAttribute('slot')).toBe('header');
    });

    it('omits the directory trail at device level', async () => {
      const { fixture } = await renderAtDeviceLevel();

      expect(fixture.nativeElement.querySelector('lib-directory-trail-container')).toBeNull();
    });

    it('shows a Storage Devices title at device level', async () => {
      const { fixture } = await renderAtDeviceLevel();

      expect(fixture.nativeElement.querySelector('.header-title')).toBeTruthy();
    });

    it('omits the title at storage level, since the trail replaces it', async () => {
      const { fixture } = await renderWithStorageLevelContent();

      expect(fixture.nativeElement.querySelector('.header-title')).toBeNull();
    });

    it('carries slot="header" on the header toolbar wrapper', async () => {
      const { fixture } = await renderWithStorageLevelContent();

      expect(fixture.nativeElement.querySelector('.header-toolbar[slot="header"]')).toBeTruthy();
    });

    it('renders the search toolbar at storage level', async () => {
      const { fixture } = await renderWithStorageLevelContent();

      expect(fixture.nativeElement.querySelector('lib-search-toolbar')).toBeTruthy();
    });

    it('renders the search toolbar at device level too', async () => {
      const { fixture } = await renderAtDeviceLevel();

      expect(fixture.nativeElement.querySelector('lib-search-toolbar')).toBeTruthy();
    });
  });

  describe('jumping to the playing file', () => {
    // A 420px list of 40px rows has (420 - 40) / 2 = 190px above a centred row.
    const centred = (index: number) => index * 40 - 190;

    let scrolls: { top?: number; behavior?: ScrollBehavior; listHeight?: string }[];
    let originalScrollTo: PropertyDescriptor | undefined;
    let originalClientHeight: PropertyDescriptor | undefined;

    function restore(property: string, original: PropertyDescriptor | undefined) {
      if (original) {
        Object.defineProperty(Element.prototype, property, original);
      } else {
        Reflect.deleteProperty(Element.prototype, property);
      }
    }

    beforeEach(() => {
      scrolls = [];
      originalScrollTo = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTo');
      originalClientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');
      Object.defineProperty(Element.prototype, 'clientHeight', {
        configurable: true,
        get: () => 420,
      });
      Object.defineProperty(Element.prototype, 'scrollTo', {
        configurable: true,
        writable: true,
        value(this: Element, { top, behavior }: ScrollToOptions) {
          const spacer = this.querySelector<HTMLElement>('.cdk-virtual-scroll-spacer');
          scrolls.push({ top, behavior, listHeight: spacer?.style.height });
        },
      });
    });

    afterEach(() => {
      restore('scrollTo', originalScrollTo);
      restore('clientHeight', originalClientHeight);
    });

    function createFiles(count: number, folder = ''): FileItem[] {
      return Array.from({ length: count }, (_, index) =>
        createTestFileItem({
          name: `tune-${index}.sid`,
          path: `${folder}/tune-${index}.sid`,
          storageType: StorageType.Sd,
        })
      );
    }

    const folderOf = (files: FileItem[]) => of(createTestStorageDirectory({ files }));

    /** Renders the real list and rows over the real store, serving `folders` by path. */
    function renderList(
      folders: Record<string, Observable<StorageDirectory>>,
      launchMode = LaunchMode.Directory
    ) {
      const currentFile = signal<LaunchedFile | null>(null);
      const fileContext = signal<PlayerFileContext | null>(null);
      const rendered = renderPlayerComponent(DirectoryFilesComponent, {
        inputs: { deviceId },
        stubChildren: false,
        playerContext: {
          getCurrentFile: vi.fn(() => currentFile.asReadonly()),
          getFileContext: vi.fn(() => fileContext.asReadonly()),
          getLaunchMode: vi.fn(() => signal(launchMode).asReadonly()),
        },
        providers: [
          { provide: DeviceStore, useValue: { indexStorage: vi.fn() } },
          {
            provide: STORAGE_SERVICE,
            useValue: createMockStorageService({
              getDirectory: vi.fn((_deviceId, _storageType, path = '/') => folders[path]),
            }),
          },
        ],
      });
      const storageStore = TestBed.inject(StorageStore);

      return {
        ...rendered,
        storageStore,
        fileContext,
        showRoot: () => storageStore.initializeStorage({ deviceId, storageType: StorageType.Sd }),
        open: (path: string) =>
          storageStore.navigateToDirectory({ deviceId, storageType: StorageType.Sd, path }),
        play: (file: FileItem) =>
          currentFile.set({
            storageKey: 'device-1-SD',
            file,
            parentPath: file.parentPath,
            launchedAt: Date.now(),
            isCompatible: true,
          }),
        row: (file: FileItem): HTMLElement | null =>
          rendered.fixture.nativeElement.querySelector(`[data-item-path="${file.path}"]`),
        takeOffThePage: () => rendered.fixture.nativeElement.remove(),
        /** Puts the list back and has it say it was measured, as a browser's resize would. */
        putBack: () => {
          document.body.appendChild(rendered.fixture.nativeElement);
          rendered.fixture.debugElement
            .query(By.directive(KeepDrawnDirective))
            .injector.get(KeepDrawnDirective)
            .measured.emit();
        },
      };
    }

    it('scrolls once to a file that starts playing in a list already shown', async () => {
      const files = createFiles(100);
      const { fixture, showRoot, play, row } = renderList({ '/': folderOf(files) });
      await showRoot();
      await vi.waitFor(() => expect(row(files[10])).not.toBeNull());
      await fixture.whenStable();

      play(files[10]);
      await fixture.whenStable();

      expect(scrolls).toEqual([{ top: centred(10), behavior: 'smooth', listHeight: '4000px' }]);
      expect(row(files[10])?.getAttribute('data-is-playing')).toBe('true');
      expect(row(files[10])?.querySelector('lib-storage-item')?.classList).toContain('selected');
    });

    it('scrolls once, at full height, to a file already playing when the list appears', async () => {
      const files = createFiles(100);
      const { fixture, showRoot, play } = renderList({ '/': folderOf(files) });
      play(files[50]);

      await showRoot();
      await vi.waitFor(() => expect(scrolls).not.toHaveLength(0));
      await fixture.whenStable();

      expect(scrolls).toEqual([{ top: centred(50), behavior: 'smooth', listHeight: '4000px' }]);
    });

    it("leaves the other storage's copy of the playing file unmarked and where it is", async () => {
      const files = createFiles(100);
      const { fixture, showRoot, play, row } = renderList({ '/': folderOf(files) });
      await showRoot();
      await vi.waitFor(() => expect(row(files[10])).not.toBeNull());
      await fixture.whenStable();

      play({ ...files[10], storageType: StorageType.Usb });
      await fixture.whenStable();

      expect(row(files[10])?.getAttribute('data-is-playing')).toBe('false');
      expect(scrolls).toEqual([]);
    });

    it('brings the playing file back into view when asked, in an unchanged folder', async () => {
      const files = createFiles(100);
      const { fixture, showRoot, play, row, setInput } = renderList({ '/': folderOf(files) });
      await showRoot();
      await vi.waitFor(() => expect(row(files[0])).not.toBeNull());
      play(files[10]);
      await fixture.whenStable();
      scrolls = [];

      setInput('revealPlayingRequest', 1);
      await fixture.whenStable();

      expect(scrolls).toEqual([{ top: centred(10), behavior: 'smooth', listHeight: '4000px' }]);
    });

    it('holds a request made while the list is off the page until it is back', async () => {
      const files = createFiles(100);
      const { fixture, showRoot, play, row, setInput, takeOffThePage, putBack } = renderList({
        '/': folderOf(files),
      });
      await showRoot();
      await vi.waitFor(() => expect(row(files[0])).not.toBeNull());
      play(files[10]);
      await fixture.whenStable();
      takeOffThePage();
      scrolls = [];

      setInput('revealPlayingRequest', 1);
      await fixture.whenStable();
      expect(scrolls).toEqual([]);

      putBack();
      await fixture.whenStable();

      expect(scrolls).toEqual([{ top: centred(10), behavior: 'smooth', listHeight: '4000px' }]);
    });

    it('waits in shuffle mode for both a large folder and its file context', async () => {
      const files = createFiles(5000, '/big');
      const big = new Subject<StorageDirectory>();
      const { fixture, showRoot, open, play, row, fileContext } = renderList(
        { '/': folderOf(createFiles(3)), '/big': big },
        LaunchMode.Shuffle
      );
      await showRoot();
      await fixture.whenStable();

      play(files[4000]);
      const opened = open('/big');
      await fixture.whenStable();
      expect(scrolls).toEqual([]);

      big.next(createTestStorageDirectory({ path: '/big', files }));
      big.complete();
      await opened;
      await vi.waitFor(() => expect(row(files[0])).not.toBeNull());
      await fixture.whenStable();
      expect(scrolls).toEqual([]);

      fileContext.set({
        storageKey: 'device-1-SD',
        directoryPath: '/big',
        files,
        currentIndex: 4000,
      });
      await fixture.whenStable();

      expect(scrolls).toEqual([{ top: centred(4000), behavior: 'smooth', listHeight: '200000px' }]);
    });

    it('does not scroll while leaving the playing folder for one that loads slowly', async () => {
      const files = createFiles(100);
      const next = new Subject<StorageDirectory>();
      const { fixture, showRoot, open, play } = renderList({ '/': folderOf(files), '/next': next });
      await showRoot();
      play(files[10]);
      await vi.waitFor(() => expect(scrolls).not.toHaveLength(0));
      await fixture.whenStable();
      scrolls = [];

      const opened = open('/next');
      await fixture.whenStable();
      next.next(createTestStorageDirectory({ path: '/next', files: createFiles(100, '/next') }));
      next.complete();
      await opened;
      await fixture.whenStable();

      expect(scrolls).toEqual([]);
    });

    it('drops a scroll still waiting for a new list when the folder changes', async () => {
      const files = createFiles(100);
      const { fixture, showRoot, open, play, row } = renderList({
        '/': folderOf(files),
        '/next': new Subject<StorageDirectory>(),
      });
      play(files[50]);
      await showRoot();
      // Both redraws run before the new list gets its turn to measure itself.
      fixture.detectChanges();
      void open('/next');
      fixture.detectChanges();

      // Rows on the page mean the list has measured itself, which is what would set off the scroll.
      await vi.waitFor(() => expect(row(files[0])).not.toBeNull());
      await fixture.whenStable();

      expect(scrolls).toEqual([]);
    });

    it('scrolls once, at full height, going from the storage list into a large folder', async () => {
      const files = createFiles(5000);
      const { fixture, component, storageStore, showRoot, play } = renderList({
        '/': folderOf(files),
      });
      await showRoot();
      storageStore.navigateToDeviceLevel({ deviceId });
      await fixture.whenStable();
      play(files[4000]);
      await fixture.whenStable();

      component.onStorageDeviceDoubleClick(component.storageDevices()[0]);
      await vi.waitFor(() => expect(scrolls).not.toHaveLength(0));
      await fixture.whenStable();

      expect(scrolls).toEqual([{ top: centred(4000), behavior: 'smooth', listHeight: '200000px' }]);
    });

    it('waits for a list off the page to come back, then scrolls to the latest file', async () => {
      const files = createFiles(100);
      const { fixture, showRoot, play, row, takeOffThePage, putBack } = renderList({
        '/': folderOf(files),
      });
      await showRoot();
      await vi.waitFor(() => expect(row(files[0])).not.toBeNull());
      await fixture.whenStable();

      takeOffThePage();
      play(files[20]);
      await fixture.whenStable();
      play(files[60]);
      await fixture.whenStable();
      expect(scrolls).toEqual([]);

      putBack();
      await fixture.whenStable();

      expect(scrolls).toEqual([{ top: centred(60), behavior: 'smooth', listHeight: '4000px' }]);
    });

    it('drops a scroll waiting for a list off the page when the folder changes', async () => {
      const files = createFiles(100);
      const { fixture, showRoot, open, play, row, takeOffThePage, putBack } = renderList({
        '/': folderOf(files),
        '/next': folderOf(createFiles(100, '/next')),
      });
      await showRoot();
      await vi.waitFor(() => expect(row(files[0])).not.toBeNull());
      await fixture.whenStable();

      takeOffThePage();
      play(files[50]);
      await fixture.whenStable();
      await open('/next');
      await fixture.whenStable();
      putBack();
      await fixture.whenStable();

      expect(scrolls).toEqual([]);
    });
  });

  describe('device-level view', () => {
    it('detects device-level view', async () => {
      const { component } = await renderAtDeviceLevel();
      expect(component.isDeviceLevelView()).toBe(true);
    });

    it('lists SD and USB storage devices', async () => {
      const { component } = await renderAtDeviceLevel();
      const devices = component.storageDevices();

      expect(devices).toHaveLength(2);
      expect(devices[0]).toMatchObject({
        name: 'SD Storage',
        storageType: StorageType.Sd,
        icon: 'sd_storage',
        deviceId,
        itemType: 'storage-device',
      });
      expect(devices[1]).toMatchObject({
        name: 'USB Storage',
        storageType: StorageType.Usb,
        icon: 'usb',
        deviceId,
        itemType: 'storage-device',
      });
    });

    it('is empty when not at device level', async () => {
      const { component } = await renderWithStorageLevelContent();
      expect(component.storageDevices()).toHaveLength(0);
    });

    it('selects a storage device on click', async () => {
      const { component } = await renderAtDeviceLevel();
      const [device] = component.storageDevices();

      component.onStorageDeviceSelected(device);

      const selected = component.selectedItem() as unknown as { storageType: StorageType };
      expect(selected?.storageType).toBe(StorageType.Sd);
    });

    it('navigates to the storage root and clears the selection on double-click', async () => {
      const { component, storageStore } = await renderAtDeviceLevel();
      const [device] = component.storageDevices();
      const navigateToDirectory = vi
        .spyOn(storageStore, 'navigateToDirectory')
        .mockImplementation(async () => undefined);

      component.onStorageDeviceDoubleClick(device);

      expect(navigateToDirectory).toHaveBeenCalledWith({
        deviceId,
        storageType: StorageType.Sd,
        path: '/',
      });
      expect(component.selectedItem()).toBeNull();
    });

    it('identifies the selected storage device', async () => {
      const { component } = await renderAtDeviceLevel();
      const devices = component.storageDevices();
      component.onStorageDeviceSelected(devices[0]);

      expect(component.isStorageDeviceSelected(devices[0])).toBe(true);
      expect(component.isStorageDeviceSelected(devices[1])).toBe(false);
    });
  });
});
