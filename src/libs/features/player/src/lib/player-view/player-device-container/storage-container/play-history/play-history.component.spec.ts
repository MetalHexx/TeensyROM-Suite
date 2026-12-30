import { signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { vi } from 'vitest';
import {
  StorageKeyUtil,
  StorageStore,
  type HistoryEntry,
  type IPlayerContext,
  type LaunchedFile,
  type PlayHistory,
} from '@teensyrom-nx/application';
import { createMockStorageService, createTestFileItem } from '@teensyrom-nx/testing/fixtures';
import { STORAGE_SERVICE, StorageType } from '@teensyrom-nx/domain';
import { FileItemComponent } from '@teensyrom-nx/ui/components';
import { renderPlayerComponent } from '../../../../../testing/render-player-component';
import { PlayHistoryComponent } from './play-history.component';

const deviceId = 'device-1';

function createTestHistoryEntry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    file: createTestFileItem(),
    storageKey: StorageKeyUtil.create(deviceId, StorageType.Usb),
    parentPath: '/test',
    timestamp: Date.now(),
    isCompatible: true,
    ...overrides,
  };
}

describe('PlayHistoryComponent', () => {
  beforeEach(() => {
    // The auto-scroll effect calls Element.scrollIntoView, which jsdom doesn't implement.
    Element.prototype.scrollIntoView = vi.fn();
    // A real row's deferred folder button watches for the row to be in view, which jsdom cannot do.
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function render(playerContext: Partial<IPlayerContext> = {}, realChildren: Type<unknown>[] = []) {
    const result = renderPlayerComponent(PlayHistoryComponent, {
      inputs: { deviceId },
      playerContext,
      realChildren,
      providers: [{ provide: STORAGE_SERVICE, useValue: createMockStorageService() }],
    });
    return { ...result, storageStore: TestBed.inject(StorageStore) };
  }

  /** Renders `entries` with the real row, and returns the rows as drawn: newest first. */
  function renderRows(entries: HistoryEntry[], playerContext: Partial<IPlayerContext> = {}) {
    const history = signal<PlayHistory>({ entries, currentPosition: -1 }).asReadonly();
    const rendered = render(
      { getPlayHistory: vi.fn().mockReturnValue(history), ...playerContext },
      [FileItemComponent]
    );
    const rows = rendered.fixture.debugElement
      .queryAll(By.directive(FileItemComponent))
      .map((row) => row.componentInstance as FileItemComponent);
    return { ...rendered, rows };
  }

  it('creates the component', () => {
    const { component } = render();
    expect(component).toBeTruthy();
  });

  it('shows the empty state when there is no history', () => {
    const { fixture } = render();
    expect(fixture.nativeElement.querySelector('lib-empty-state-message')).toBeTruthy();
  });

  it('renders history entries as a list when history exists', () => {
    const entries = [
      createTestHistoryEntry({ timestamp: 1000 }),
      createTestHistoryEntry({ timestamp: 2000 }),
      createTestHistoryEntry({ timestamp: 3000 }),
    ];
    const { fixture } = render({
      getPlayHistory: vi.fn().mockReturnValue(signal<PlayHistory>({ entries, currentPosition: -1 }).asReadonly()),
    });

    expect(fixture.nativeElement.querySelector('.history-list')).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('lib-file-item')).toHaveLength(3);
  });

  it('displays entries newest-first', () => {
    const entries = [
      createTestHistoryEntry({ timestamp: 1000 }),
      createTestHistoryEntry({ timestamp: 2000 }),
      createTestHistoryEntry({ timestamp: 3000 }),
    ];
    const { fixture } = render({
      getPlayHistory: vi.fn().mockReturnValue(signal<PlayHistory>({ entries, currentPosition: -1 }).asReadonly()),
    });

    const items = fixture.nativeElement.querySelectorAll('.history-list-item');
    expect(items).toHaveLength(3);
    expect(items[0].getAttribute('data-index')).toBe('0');
    expect(items[2].getAttribute('data-index')).toBe('2');
  });

  it('highlights the currently playing entry in the reversed display', () => {
    const entries = [
      createTestHistoryEntry({ timestamp: 1000 }),
      createTestHistoryEntry({ timestamp: 2000 }),
    ];
    const { fixture } = render({
      getPlayHistory: vi.fn().mockReturnValue(signal<PlayHistory>({ entries, currentPosition: 1 }).asReadonly()),
      getCurrentFile: vi.fn().mockReturnValue(
        signal<LaunchedFile>({
          storageKey: entries[1].storageKey,
          file: entries[1].file,
          parentPath: entries[1].parentPath,
          launchedAt: entries[1].timestamp,
          isCompatible: true,
        }).asReadonly()
      ),
    });

    const items = fixture.nativeElement.querySelectorAll('.history-list-item');
    expect(items[0].getAttribute('data-is-playing')).toBe('true');
  });

  it('shows both playing and error highlights when the current file has an error', () => {
    const entry = createTestHistoryEntry({ timestamp: 1000 });
    const { fixture } = render({
      getPlayHistory: vi.fn().mockReturnValue(signal<PlayHistory>({ entries: [entry], currentPosition: 0 }).asReadonly()),
      getCurrentFile: vi.fn().mockReturnValue(
        signal<LaunchedFile>({
          storageKey: entry.storageKey,
          file: entry.file,
          parentPath: entry.parentPath,
          launchedAt: entry.timestamp,
          isCompatible: true,
        }).asReadonly()
      ),
      getError: vi.fn().mockReturnValue(signal('Failed to launch file').asReadonly()),
    });

    const item = fixture.nativeElement.querySelector('.history-list-item');
    expect(item.getAttribute('data-is-playing')).toBe('true');
    expect(item.getAttribute('data-has-error')).toBe('true');
  });

  it('scrolls the playing row into view once it is drawn', async () => {
    const entries = [
      createTestHistoryEntry({ timestamp: 1000 }),
      createTestHistoryEntry({ timestamp: 2000 }),
    ];
    const { fixture } = render({
      getPlayHistory: vi
        .fn()
        .mockReturnValue(signal<PlayHistory>({ entries, currentPosition: 0 }).asReadonly()),
      getCurrentFile: vi.fn().mockReturnValue(
        signal<LaunchedFile>({
          storageKey: entries[0].storageKey,
          file: entries[0].file,
          parentPath: entries[0].parentPath,
          launchedAt: entries[0].timestamp,
          isCompatible: true,
        }).asReadonly()
      ),
    });
    await fixture.whenStable();

    // Newest is drawn first, so the older entry is the second row.
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toEqual([
      fixture.nativeElement.querySelector('.history-list-item[data-index="1"]'),
    ]);
  });

  it("gives each row the entry's file and compatibility, its folder and a deferred button", () => {
    const entries = [
      createTestHistoryEntry({ timestamp: 1000 }),
      createTestHistoryEntry({ timestamp: 2000, isCompatible: false }),
    ];
    const { rows } = renderRows(entries);

    expect(rows.map((row) => row.file())).toEqual([entries[1].file, entries[0].file]);
    expect(rows.map((row) => row.compatible())).toEqual([false, true]);
    expect(rows.every((row) => row.showFolder() && row.deferFolderButton())).toBe(true);
  });

  it('gives each row the time its file was launched', () => {
    const timestamp = new Date(2025, 9, 9, 15, 45, 0).getTime();
    const { rows } = renderRows([createTestHistoryEntry({ timestamp })]);

    expect(rows[0].time()).toMatch(/^3:45\s*PM$/);
  });

  it('selects an entry when its row is clicked, and plays it from history on a double-click', () => {
    const entries = [
      createTestHistoryEntry({ timestamp: 1000 }),
      createTestHistoryEntry({ timestamp: 2000 }),
      createTestHistoryEntry({ timestamp: 3000 }),
    ];
    const navigateToHistoryPosition = vi.fn().mockResolvedValue(undefined);
    const { component, fixture } = renderRows(entries, { navigateToHistoryPosition });
    // The newest entry is drawn first.
    const row: HTMLElement = fixture.nativeElement.querySelector('lib-storage-item');

    row.click();
    fixture.detectChanges();

    expect(component.selectedEntry()).toBe(entries[2]);
    expect(row.classList).toContain('selected');
    expect(navigateToHistoryPosition).not.toHaveBeenCalled();

    row.dispatchEvent(new MouseEvent('dblclick'));

    expect(navigateToHistoryPosition).toHaveBeenCalledWith(deviceId, 2);
  });

  // Each was launched from USB: a file that names a storage of its own is believed over that.
  it.each([
    { kind: 'a file that names its storage', own: StorageType.Sd, expected: StorageType.Sd },
    { kind: 'a file that does not', own: undefined, expected: StorageType.Usb },
  ])(
    'puts $kind on $expected, and goes to its folder there without launching it',
    ({ own, expected }) => {
      const entry = createTestHistoryEntry({
        file: createTestFileItem({ parentPath: '/music/', storageType: own }),
      });
      const launchFileWithContext = vi.fn();
      const navigateToHistoryPosition = vi.fn();
      const { component, rows, storageStore } = renderRows([entry], {
        launchFileWithContext,
        navigateToHistoryPosition,
      });
      const navigateToDirectory = vi
        .spyOn(storageStore, 'navigateToDirectory')
        .mockImplementation(async () => undefined);
      const folderOpened = vi.fn();
      component.folderOpened.subscribe(folderOpened);

      expect(rows[0].storageType()).toBe(expected);
      rows[0].folderRequested.emit();

      expect(navigateToDirectory).toHaveBeenCalledWith({
        deviceId,
        storageType: expected,
        path: '/music/',
      });
      expect(folderOpened).toHaveBeenCalledTimes(1);
      expect(launchFileWithContext).not.toHaveBeenCalled();
      expect(navigateToHistoryPosition).not.toHaveBeenCalled();
      expect(component.selectedEntry()).toBeNull();
    }
  );

  it('selects an entry on single-click', () => {
    const entries = [createTestHistoryEntry({ timestamp: 1000 }), createTestHistoryEntry({ timestamp: 2000 })];
    const { component } = render();

    component.onEntrySelected(entries[1]);

    expect(component.selectedEntry()).toEqual(entries[1]);
  });

  it('navigates to the mapped history position on double-click', async () => {
    const entries = [
      createTestHistoryEntry({ timestamp: 1000 }),
      createTestHistoryEntry({ timestamp: 2000 }),
      createTestHistoryEntry({ timestamp: 3000 }),
    ];
    const navigateToHistoryPosition = vi.fn().mockResolvedValue(undefined);
    const { component } = render({
      getPlayHistory: vi.fn().mockReturnValue(signal<PlayHistory>({ entries, currentPosition: -1 }).asReadonly()),
      navigateToHistoryPosition,
    });

    // Double-click the first displayed item (newest, which is index 2 in the original array).
    await component.onEntryDoubleClick(entries[2], 0);

    expect(navigateToHistoryPosition).toHaveBeenCalledWith(deviceId, 2);
  });

  it('is a no-op on double-click with an empty history', async () => {
    const navigateToHistoryPosition = vi.fn().mockResolvedValue(undefined);
    const { component } = render({
      getPlayHistory: vi.fn().mockReturnValue(signal<PlayHistory>({ entries: [], currentPosition: -1 }).asReadonly()),
      navigateToHistoryPosition,
    });

    await component.onEntryDoubleClick(createTestHistoryEntry(), 0);

    expect(navigateToHistoryPosition).not.toHaveBeenCalled();
  });

  it('reports selection state per entry', () => {
    const entry1 = createTestHistoryEntry({ timestamp: 1000 });
    const entry2 = createTestHistoryEntry({ timestamp: 2000 });
    const { component } = render();

    component.selectedEntry.set(entry1);

    expect(component.isSelected(entry1)).toBe(true);
    expect(component.isSelected(entry2)).toBe(false);
  });

  it('reports currently-playing state per entry', () => {
    const entry1 = createTestHistoryEntry({ timestamp: 1000 });
    const entry2 = createTestHistoryEntry({ timestamp: 2000 });
    const { component } = render({
      getCurrentFile: vi.fn().mockReturnValue(
        signal<LaunchedFile>({
          storageKey: entry1.storageKey,
          file: entry1.file,
          parentPath: entry1.parentPath,
          launchedAt: entry1.timestamp,
          isCompatible: true,
        }).asReadonly()
      ),
    });

    expect(component.isCurrentlyPlaying(entry1)).toBe(true);
    expect(component.isCurrentlyPlaying(entry2)).toBe(false);
  });
});
