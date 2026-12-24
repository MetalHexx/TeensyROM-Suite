import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { afterEach, beforeEach, vi } from 'vitest';
import { NEVER, Subject } from 'rxjs';
import { By } from '@angular/platform-browser';
import { StorageStore, type IPlayerContext, type ShuffleSettings } from '@teensyrom-nx/application';
import { createMockStorageService } from '@teensyrom-nx/testing/fixtures';
import {
  STORAGE_SERVICE,
  PlayerFilterType,
  PlayerScope,
  StorageType,
  type FileItem,
  type IStorageService,
} from '@teensyrom-nx/domain';
import { InputFieldComponent } from '@teensyrom-nx/ui/components';
import { renderPlayerComponent } from '../../../../../testing/render-player-component';
import { FilterToolbarComponent } from '../filter-toolbar/filter-toolbar.component';
import { SearchToolbarComponent } from './search-toolbar.component';

const deviceId = 'device-1';

/** The player's two toolbars over one store, both of which can send a search. */
@Component({
  imports: [SearchToolbarComponent, FilterToolbarComponent],
  template: `@if (shown()) {
    <lib-search-toolbar [deviceId]="deviceId()" />
    <lib-filter-toolbar [deviceId]="deviceId()" />
  }`,
  changeDetection: ChangeDetectionStrategy.Eager,
})
class BothToolbarsComponent {
  readonly deviceId = input.required<string>();
  readonly shown = input(true);
}

describe('SearchToolbarComponent', () => {
  // The component's `#searchInput` viewChild calls real InputFieldComponent methods
  // (`writeValue`) from a sync effect, and several rows read its own inputs directly.
  function render(
    playerContext: Partial<IPlayerContext> = {},
    searchServiceOverrides: Partial<IStorageService> = {}
  ) {
    const result = renderPlayerComponent(SearchToolbarComponent, {
      inputs: { deviceId },
      playerContext,
      providers: [
        { provide: STORAGE_SERVICE, useValue: createMockStorageService(searchServiceOverrides) },
      ],
      realChildren: [InputFieldComponent],
    });
    return { ...result, storageStore: TestBed.inject(StorageStore) };
  }

  async function renderWithStorageType(playerContext: Partial<IPlayerContext> = {}) {
    const rendered = render(playerContext);
    await rendered.storageStore.initializeStorage({ deviceId, storageType: StorageType.Sd });
    rendered.fixture.detectChanges();
    return rendered;
  }

  it('creates the component', () => {
    const { component } = render();
    expect(component).toBeTruthy();
  });

  it('initializes with empty search text', () => {
    const { component } = render();
    expect(component.searchText()).toBe('');
  });

  it('updates searchText on input change', () => {
    const { component } = render();
    component.onSearchInputChange('test query');
    expect(component.searchText()).toBe('test query');
  });

  describe('executeSearch', () => {
    it('calls searchFiles with the device id, text, and current filter', async () => {
      const { component, storageStore } = await renderWithStorageType();
      const searchFiles = vi.spyOn(storageStore, 'searchFiles').mockResolvedValue(undefined);
      component.onSearchInputChange('iron maiden');

      component.executeSearch();

      expect(searchFiles).toHaveBeenCalledWith({
        deviceId,
        searchText: 'iron maiden',
        filterType: PlayerFilterType.All,
      });
    });

    it('trims the search text before calling searchFiles', async () => {
      const { component, storageStore } = await renderWithStorageType();
      const searchFiles = vi.spyOn(storageStore, 'searchFiles').mockResolvedValue(undefined);
      component.onSearchInputChange('  spaced text  ');

      component.executeSearch();

      expect(searchFiles).toHaveBeenCalledWith(
        expect.objectContaining({ searchText: 'spaced text' })
      );
    });

    it('is a no-op for empty/whitespace text', async () => {
      const { component, storageStore } = await renderWithStorageType();
      const searchFiles = vi.spyOn(storageStore, 'searchFiles').mockResolvedValue(undefined);
      component.onSearchInputChange('   ');

      component.executeSearch();

      expect(searchFiles).not.toHaveBeenCalled();
    });

    it('is a no-op when storageType is null', () => {
      const { component, storageStore } = render();
      const searchFiles = vi.spyOn(storageStore, 'searchFiles').mockResolvedValue(undefined);
      component.onSearchInputChange('test');

      component.executeSearch();

      expect(searchFiles).not.toHaveBeenCalled();
    });

    it('uses the current filter type from the player context', async () => {
      const { component, storageStore } = await renderWithStorageType({
        getShuffleSettings: vi
          .fn()
          .mockReturnValue(
            signal<ShuffleSettings>({
              filter: PlayerFilterType.Games,
              scope: PlayerScope.Storage,
            }).asReadonly()
          ),
      });
      const searchFiles = vi.spyOn(storageStore, 'searchFiles').mockResolvedValue(undefined);
      component.onSearchInputChange('mario');

      component.executeSearch();

      expect(searchFiles).toHaveBeenCalledWith(
        expect.objectContaining({ filterType: PlayerFilterType.Games })
      );
    });

    it('triggers a search on Enter key press', async () => {
      const { component, fixture, storageStore } = await renderWithStorageType();
      const searchFiles = vi.spyOn(storageStore, 'searchFiles').mockResolvedValue(undefined);
      component.onSearchInputChange('test search');
      fixture.detectChanges();

      const inputField = fixture.debugElement.query(By.css('lib-input-field'));
      inputField.nativeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(searchFiles).toHaveBeenCalled();
    });
  });

  describe('debounced auto-search', () => {
    it('does not fire for empty text', fakeAsync(() => {
      const { component, storageStore } = render();
      const searchFiles = vi.spyOn(storageStore, 'searchFiles').mockResolvedValue(undefined);

      component.onSearchInputChange('');
      tick(1000);

      expect(searchFiles).not.toHaveBeenCalled();
    }));
  });

  describe('clearSearch', () => {
    it("calls the store's clearSearch with the deviceId", async () => {
      const { component, storageStore } = await renderWithStorageType();
      const clearSearch = vi.spyOn(storageStore, 'clearSearch');

      component.clearSearch();

      expect(clearSearch).toHaveBeenCalledWith({ deviceId });
    });

    it('is a no-op when storageType is null', () => {
      const { component, storageStore } = render();
      const clearSearch = vi.spyOn(storageStore, 'clearSearch');

      component.clearSearch();

      expect(clearSearch).not.toHaveBeenCalled();
    });
  });

  describe('store sync', () => {
    it('empties the box on screen when the search is cleared', async () => {
      const { fixture, storageStore } = render();
      await storageStore.searchFiles({ deviceId, searchText: 'iron maiden' });
      fixture.detectChanges();
      const box: HTMLInputElement = fixture.nativeElement.querySelector('input');
      expect(box.value).toBe('iron maiden');

      storageStore.clearSearch({ deviceId });
      fixture.detectChanges();

      expect(box.value).toBe('');
    });
  });

  describe('computed signals', () => {
    it('reflects hasSearched from the search state', async () => {
      const { component, storageStore } = render();
      expect(component.hasActiveSearch()).toBe(false);

      await storageStore.searchFiles({ deviceId, searchText: 'test' });

      expect(component.hasActiveSearch()).toBe(true);
    });

    it('reflects isSearching from the search state', () => {
      const { component, storageStore } = render({}, { search: vi.fn().mockReturnValue(NEVER) });
      expect(component.isSearching()).toBe(false);

      void storageStore.searchFiles({ deviceId, searchText: 'test' });

      expect(component.isSearching()).toBe(true);
    });

    it("reflects the player context's shuffle-settings filter", () => {
      const shuffleSettings = signal<ShuffleSettings | null>(null);
      const { component, fixture } = render({
        getShuffleSettings: vi.fn(() => shuffleSettings.asReadonly()),
      });
      expect(component.currentFilter()).toBe(PlayerFilterType.All);

      shuffleSettings.set({ filter: PlayerFilterType.Music, scope: PlayerScope.Storage });
      fixture.detectChanges();

      expect(component.currentFilter()).toBe(PlayerFilterType.Music);
    });
  });

  describe('template rendering', () => {
    it('renders .search-toolbar-content as the root element', () => {
      const { fixture } = render();
      expect(fixture.nativeElement.firstElementChild.classList.contains('search-toolbar-content')).toBe(
        true
      );
    });

    it('renders no card-wrapper component around the toolbar', () => {
      const { fixture } = render();
      expect(fixture.debugElement.query(By.css('lib-scaling-compact-card'))).toBeFalsy();
    });

    it('renders the input field with clearable=true', () => {
      const { fixture } = render();
      const inputField = fixture.debugElement.query(By.css('lib-input-field'));
      expect(inputField.componentInstance.clearable()).toBe(true);
    });

    it('renders no clear button in the DOM when not visible', () => {
      const { fixture } = render();
      const inputField = fixture.debugElement.query(By.css('lib-input-field'));
      expect(inputField.query(By.css('.clear-button'))).toBeFalsy();
    });

    it('renders the field with the correct placeholder and clearable properties', () => {
      const { fixture } = render();
      const inputField = fixture.debugElement.query(By.css('lib-input-field'));
      expect(inputField.componentInstance.placeholder()).toBe('Search');
      expect(inputField.componentInstance.clearable()).toBe(true);
    });
  });

  describe('one request per search', () => {
    // Vitest's clock rather than fakeAsync: the store's native `await`s only settle when the
    // microtask queue is really drained, which advanceTimersByTimeAsync does.
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    // Replies are held until a test releases them, and requests are counted at the service.
    async function renderBoth({ shown = true } = {}) {
      const shuffleSettings = signal<ShuffleSettings>({
        filter: PlayerFilterType.All,
        scope: PlayerScope.Storage,
      });
      const replies: Subject<FileItem[]>[] = [];
      const search = vi.fn<IStorageService['search']>(() => {
        const reply = new Subject<FileItem[]>();
        replies.push(reply);
        return reply;
      });
      const { fixture, setInput } = renderPlayerComponent(BothToolbarsComponent, {
        inputs: { deviceId, shown },
        playerContext: { getShuffleSettings: vi.fn(() => shuffleSettings.asReadonly()) },
        providers: [{ provide: STORAGE_SERVICE, useValue: createMockStorageService({ search }) }],
        stubChildren: false,
      });
      const storageStore = TestBed.inject(StorageStore);

      const wait = async (ms = 0) => {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
      };
      const box = (): HTMLInputElement =>
        fixture.nativeElement.querySelector('lib-search-toolbar input');

      for (const id of [deviceId, 'device-2']) {
        void storageStore.initializeStorage({ deviceId: id, storageType: StorageType.Sd });
      }
      await wait();

      return {
        storageStore,
        setInput,
        wait,
        box,
        async type(text: string) {
          box().value = text;
          box().dispatchEvent(new Event('input'));
          await wait();
        },
        async pressEnter() {
          box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          await wait();
        },
        async pressClear() {
          fixture.nativeElement.querySelector('.clear-button').click();
          await wait();
        },
        async reply(index: number) {
          replies[index].next([]);
          replies[index].complete();
          await wait();
        },
        async setFilter(filter: PlayerFilterType) {
          shuffleSettings.set({ filter, scope: PlayerScope.Storage });
          await wait();
        },
        requests: () => search.mock.calls.map(([id, text, filter]) => [id, text, filter]),
      };
    }

    const request = (text: string, filter = PlayerFilterType.All) => [deviceId, text, filter];

    it('sends one request for Enter, and exactly one more when the filter then changes', async () => {
      const view = await renderBoth();
      await view.type('abc');

      await view.pressEnter();
      await view.reply(0);
      await view.wait(1000);

      expect(view.requests()).toEqual([request('abc')]);

      await view.setFilter(PlayerFilterType.Games);
      await view.reply(1);
      await view.wait(1000);

      expect(view.requests()).toEqual([request('abc'), request('abc', PlayerFilterType.Games)]);
    });

    it('sends one request once typing pauses', async () => {
      const view = await renderBoth();

      await view.type('ab');
      await view.wait(999);
      await view.type('abc');
      await view.wait(999);
      expect(view.requests()).toEqual([]);

      await view.wait(1);
      await view.reply(0);
      await view.wait(1000);

      expect(view.requests()).toEqual([request('abc')]);
    });

    it('shows a restored search without searching it again', async () => {
      const view = await renderBoth({ shown: false });
      void view.storageStore.searchFiles({
        deviceId,
        searchText: 'abc',
        filterType: PlayerFilterType.All,
      });
      await view.reply(0);

      view.setInput('shown', true);
      await view.wait(1000);

      expect(view.box().value).toBe('abc');
      expect(view.requests()).toEqual([request('abc')]);
    });

    it('drops the pending search when destroyed', async () => {
      const view = await renderBoth();
      await view.type('abc');

      view.setInput('shown', false);
      await view.wait(1000);

      expect(view.requests()).toEqual([]);
    });

    it('keeps what was typed when an earlier reply arrives during the pause', async () => {
      const view = await renderBoth();
      await view.type('abc');
      await view.pressEnter();

      await view.type('abcd');
      await view.reply(0);
      expect(view.box().value).toBe('abcd');
      await view.wait(1000);
      await view.reply(1);

      expect(view.requests()).toEqual([request('abc'), request('abcd')]);
      expect(view.box().value).toBe('abcd');
    });

    it('keeps the trailing space typed before the pause when the search runs', async () => {
      const view = await renderBoth();
      await view.type('iron ');
      await view.wait(1000);
      await view.reply(0);

      expect(view.requests()).toEqual([request('iron')]);
      expect(view.box().value).toBe('iron ');
    });

    it('does not put back text cleared before the reply arrives', async () => {
      const view = await renderBoth();
      await view.type('abc');
      await view.pressEnter();
      await view.type('');
      await view.reply(0);

      expect(view.requests()).toEqual([request('abc')]);
      expect(view.box().value).toBe('');
    });

    it('waits for a running search to finish before searching what was typed', async () => {
      const view = await renderBoth();
      await view.type('abc');
      await view.pressEnter();

      await view.type('abcd');
      await view.wait(1000);
      expect(view.requests()).toEqual([request('abc')]);

      await view.reply(0);
      await view.wait(1000);
      await view.reply(1);

      expect(view.requests()).toEqual([request('abc'), request('abcd')]);
      expect(view.box().value).toBe('abcd');
    });

    it('leaves the box empty and sends nothing more when cleared before the reply', async () => {
      const view = await renderBoth();
      await view.setFilter(PlayerFilterType.Games);
      await view.type('abc');
      await view.pressEnter();

      await view.pressClear();
      await view.reply(0);
      await view.wait(1000);

      expect(view.requests()).toEqual([request('abc', PlayerFilterType.Games)]);
      expect(view.box().value).toBe('');
    });

    it('drops the pending search when the search is cleared elsewhere', async () => {
      const view = await renderBoth();
      await view.type('abc');
      await view.pressEnter();
      await view.reply(0);
      await view.type('abcd');

      view.storageStore.clearSearch({ deviceId });
      await view.wait();
      await view.wait(1000);

      expect(view.requests()).toEqual([request('abc')]);
      expect(view.box().value).toBe('');
    });

    it('does not search the new device with text typed for the old one', async () => {
      const view = await renderBoth();
      await view.type('abc');

      view.setInput('deviceId', 'device-2');
      await view.wait(1000);

      expect(view.requests()).toEqual([]);
      expect(view.box().value).toBe('');
    });

    it("shows the new device's search text when the device changes", async () => {
      const view = await renderBoth();
      void view.storageStore.searchFiles({
        deviceId: 'device-2',
        searchText: 'xyz',
        filterType: PlayerFilterType.All,
      });
      await view.reply(0);
      await view.type('abc');

      view.setInput('deviceId', 'device-2');
      await view.wait(1000);

      expect(view.requests()).toEqual([['device-2', 'xyz', PlayerFilterType.All]]);
      expect(view.box().value).toBe('xyz');
    });
  });
});
