import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { signal } from '@angular/core';
import { afterEach, vi } from 'vitest';
import { By } from '@angular/platform-browser';
import { TransferSearchToolbarComponent } from './transfer-search-toolbar.component';
import { StorageStore, StorageDirectoryState, SearchState } from '@teensyrom-nx/application';
import { StorageType } from '@teensyrom-nx/domain';

const directoryState = (overrides: Partial<StorageDirectoryState> = {}): StorageDirectoryState => ({
  deviceId: 'device-1',
  storageType: StorageType.Sd,
  currentPath: '/',
  directory: { directories: [], files: [], path: '/' },
  isLoaded: true,
  isLoading: false,
  error: null,
  lastLoadTime: Date.now(),
  ...overrides,
});

describe('TransferSearchToolbarComponent', () => {
  let fixture: ComponentFixture<TransferSearchToolbarComponent>;
  let component: TransferSearchToolbarComponent;
  let mockStorageStore: {
    getSelectedDirectoryState: ReturnType<typeof vi.fn>;
    getSearchState: ReturnType<typeof vi.fn>;
    searchFiles: ReturnType<typeof vi.fn>;
    clearSearch: ReturnType<typeof vi.fn>;
  };

  const createComponent = () => {
    fixture = TestBed.createComponent(TransferSearchToolbarComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('deviceId', 'device-1');
    fixture.detectChanges();
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    mockStorageStore = {
      getSelectedDirectoryState: vi.fn(() => signal(directoryState()).asReadonly()),
      getSearchState: vi.fn(() => signal(null).asReadonly()),
      searchFiles: vi.fn().mockResolvedValue(undefined),
      clearSearch: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [TransferSearchToolbarComponent],
      providers: [provideNoopAnimations(), { provide: StorageStore, useValue: mockStorageStore }],
    }).compileComponents();

    createComponent();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates', () => {
    expect(component).toBeTruthy();
  });

  describe('debounced search', () => {
    it('triggers searchFiles once after the debounce, not per keystroke', () => {
      component.onSearchInputChange('i');
      component.onSearchInputChange('ir');
      component.onSearchInputChange('iro');
      component.onSearchInputChange('iron');
      vi.advanceTimersByTime(5000);

      expect(mockStorageStore.searchFiles).toHaveBeenCalledTimes(1);
      expect(mockStorageStore.searchFiles).toHaveBeenCalledWith({
        deviceId: 'device-1',
        searchText: 'iron',
      });
    });

    it('does not search before the debounce elapses', () => {
      component.onSearchInputChange('iron');
      vi.advanceTimersByTime(10);

      expect(mockStorageStore.searchFiles).not.toHaveBeenCalled();
      vi.advanceTimersByTime(5000);
    });

    it('does not auto-search empty or whitespace-only text', () => {
      component.onSearchInputChange('   ');
      vi.advanceTimersByTime(5000);

      expect(mockStorageStore.searchFiles).not.toHaveBeenCalled();
    });

    it('omits filterType from the search call', () => {
      component.onSearchInputChange('maiden');
      vi.advanceTimersByTime(5000);

      const call = mockStorageStore.searchFiles.mock.calls[0][0];
      expect('filterType' in call).toBe(false);
    });
  });

  describe('Enter key', () => {
    it('searches immediately, without waiting for the debounce', () => {
      component.onSearchInputChange('iron maiden');
      fixture.detectChanges();

      const inputField = fixture.debugElement.query(By.css('lib-input-field'));
      inputField.nativeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      expect(mockStorageStore.searchFiles).toHaveBeenCalledWith({
        deviceId: 'device-1',
        searchText: 'iron maiden',
      });
    });

    it('does not search when there is no selected storage directory', () => {
      mockStorageStore.getSelectedDirectoryState.mockReturnValue(signal(null).asReadonly());
      createComponent();

      component.onSearchInputChange('iron maiden');
      component.executeSearch();

      expect(mockStorageStore.searchFiles).not.toHaveBeenCalled();
    });
  });

  describe('clear', () => {
    it('calls clearSearch on the cleared output', () => {
      const inputField = fixture.debugElement.query(By.css('lib-input-field'));
      inputField.componentInstance.cleared.emit();

      expect(mockStorageStore.clearSearch).toHaveBeenCalledWith({ deviceId: 'device-1' });
    });
  });

  describe('debounce cleanup', () => {
    it('does not fire a second search when the original debounce elapses after Enter', () => {
      component.onSearchInputChange('iron maiden');
      vi.advanceTimersByTime(10);
      component.executeSearch();

      expect(mockStorageStore.searchFiles).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(5000);

      expect(mockStorageStore.searchFiles).toHaveBeenCalledTimes(1);
    });

    it('does not search when the original debounce elapses after clearing', () => {
      component.onSearchInputChange('iron maiden');
      vi.advanceTimersByTime(10);
      component.clearSearch();

      vi.advanceTimersByTime(5000);

      expect(mockStorageStore.searchFiles).not.toHaveBeenCalled();
    });

    it('clears the pending debounce on destroy without throwing or calling searchFiles after destroy', () => {
      component.onSearchInputChange('iron maiden');
      vi.advanceTimersByTime(10);

      expect(() => fixture.destroy()).not.toThrow();

      vi.advanceTimersByTime(5000);

      expect(mockStorageStore.searchFiles).not.toHaveBeenCalled();
    });
  });

  describe('store-sync effect', () => {
    it('empties the input when the store search state goes null', () => {
      const searchState: SearchState = {
        searchText: 'iron maiden',
        filterType: null,
        results: [],
        isSearching: false,
        hasSearched: true,
        error: null,
      };
      mockStorageStore.getSearchState.mockReturnValue(signal(searchState).asReadonly());
      createComponent();

      expect(component.searchText()).toBe('iron maiden');

      mockStorageStore.getSearchState.mockReturnValue(signal(null).asReadonly());
      createComponent();

      expect(component.searchText()).toBe('');
    });

    it('empties the box on screen when the search is cleared', () => {
      const searchState = signal<SearchState | null>({
        searchText: 'iron maiden',
        filterType: null,
        results: [],
        isSearching: false,
        hasSearched: true,
        error: null,
      });
      mockStorageStore.getSearchState.mockReturnValue(searchState.asReadonly());
      createComponent();
      fixture.detectChanges();
      const box: HTMLInputElement = fixture.nativeElement.querySelector('input');
      expect(box.value).toBe('iron maiden');

      searchState.set(null);
      fixture.detectChanges();

      expect(box.value).toBe('');
    });
  });
});
