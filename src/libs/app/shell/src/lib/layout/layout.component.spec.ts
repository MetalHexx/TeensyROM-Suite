import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { LayoutComponent } from './layout.component';
import {
  DEVICE_SERVICE,
  DEVICE_STORAGE_SERVICE,
  VERSION_SERVICE,
  ALERT_SERVICE,
  STORAGE_SERVICE,
  PLAYER_SERVICE,
  CRT_STORAGE,
  DeviceBusyError,
  IndexReport,
  IDeviceService,
  IStorageService,
  IVersionService,
  IAlertService,
  Device,
  StorageDirectory,
  AppVersion,
  PlayerStatus,
  StorageType,
  TransferJobSnapshot,
  TransferJobState,
  TransferLaunchState,
  TransferOriginKind,
} from '@teensyrom-nx/domain';
import {
  DeviceStore,
  PLAYER_CONTEXT,
  TransferStore,
  PlayerStore,
  PLAYER_STORAGE,
} from '@teensyrom-nx/application';
import { createMockPlayerContext } from '@teensyrom-nx/testing/app-mocks';
import { of, Subject } from 'rxjs';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { Component, ChangeDetectionStrategy } from '@angular/core';
import { NAV_ITEMS } from '@teensyrom-nx/app/navigation';
import { NavRailComponent } from '@teensyrom-nx/ui/components';
import { PreferencesService } from '@teensyrom-nx/ui/styles';
import { By } from '@angular/platform-browser';
import { MatDialog } from '@angular/material/dialog';
import { TransferModalComponent } from '@teensyrom-nx/features/file-transfer';
import { IndexingDialogHostComponent } from '../components/indexing-dialog-host/indexing-dialog-host.component';
import { INDEXING_DIALOG_OPEN_DELAY_MS } from '../components/indexing-dialog-host/open-indexing-dialog';
import '../../test-setup';

const createSnapshot = (overrides: Partial<TransferJobSnapshot> = {}): TransferJobSnapshot => ({
  jobId: 'job-1',
  deviceId: 'device-1',
  storageType: StorageType.Sd,
  destinationDirectory: '/music/',
  state: TransferJobState.Receiving,
  filesReceived: 0,
  filesSent: 0,
  filesFailed: 0,
  bytesSent: 0,
  totalFiles: null,
  currentFile: null,
  origin: { kind: TransferOriginKind.Upload, watchFolderId: null, watchFolderPath: null },
  startedUtc: new Date('2026-01-01T00:00:00Z'),
  lastActivityUtc: new Date('2026-01-01T00:00:00Z'),
  error: null,
  failures: [],
  recentCompletions: [],
  bytesPerSecond: 0,
  filesPerSecond: 0,
  expandingArchive: null,
  expansionBytesWritten: 0,
  expansionBytesDeclared: 0,
  expandedFileCount: null,
  launchState: TransferLaunchState.None,
  launchedPath: null,
  launchError: null,
  skipped: [],
  ...overrides,
});

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '<p>Test</p>',
})
class TestComponent {}

describe('LayoutComponent', () => {
  let component: LayoutComponent;
  let fixture: ComponentFixture<LayoutComponent>;
  let router: Router;
  let mockDialog: { open: ReturnType<typeof vi.fn> };

  afterEach(() => {
    localStorage.clear();
  });

  beforeEach(async () => {
    mockDialog = { open: vi.fn().mockReturnValue({ close: vi.fn() }) };

    const mockDeviceService: Partial<IDeviceService> = {
      findDevices: () => of([]),
      getConnectedDevices: () => of([]),
      connectDevice: () => of({} as Device),
      disconnectDevice: () => of(undefined),
      resetDevice: () => of(undefined),
      pingDevice: () => of(undefined),
    };

    const mockStorageService: Partial<IStorageService> = {
      getDirectory: () => of({} as StorageDirectory),
      index: () => of({ storages: [], logFilePath: null }),
      indexAll: () => of({ storages: [], logFilePath: null }),
    };

    const mockVersionService: Partial<IVersionService> = {
      getVersion: () => of({ version: '1.0.0-test' } as AppVersion),
    };

    const mockAlertService: Partial<IAlertService> = {
      alerts$: of([]),
      show: vi.fn(),
      success: vi.fn(),
      error: vi.fn(),
      warning: vi.fn(),
      info: vi.fn(),
      dismiss: vi.fn(),
    };

    const mockPlayerContext = createMockPlayerContext();

    await TestBed.configureTestingModule({
      imports: [LayoutComponent],
      providers: [
        provideNoopAnimations(),
        provideRouter([
          { path: 'player', component: TestComponent },
          { path: 'player/:subpath', component: TestComponent },
          { path: 'devices', component: TestComponent },
          { path: 'settings', component: TestComponent },
        ]),
        { provide: DEVICE_SERVICE, useValue: mockDeviceService },
        { provide: DEVICE_STORAGE_SERVICE, useValue: mockStorageService },
        { provide: STORAGE_SERVICE, useValue: mockStorageService },
        { provide: VERSION_SERVICE, useValue: mockVersionService },
        { provide: ALERT_SERVICE, useValue: mockAlertService },
        { provide: PLAYER_CONTEXT, useValue: mockPlayerContext },
        { provide: MatDialog, useValue: mockDialog },
        // DeviceStore injects the CRT storage at construction so Forget can clear a device's CRT settings.
        { provide: CRT_STORAGE, useValue: { clearDevice: vi.fn() } },
        // PlayerStore's action factories inject these eagerly at construction. TransferPlaybackGuard
        // forces that construction (it injects PlayerStore), so they must be satisfied here too.
        { provide: PLAYER_SERVICE, useValue: {} },
        {
          provide: PLAYER_STORAGE,
          useValue: { save: vi.fn(), load: vi.fn(), hasSavedState: vi.fn(), clear: vi.fn() },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(LayoutComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('nav rail integration', () => {
    it('should render nav rail component', () => {
      const navRail = fixture.debugElement.query(By.css('lib-nav-rail'));
      expect(navRail).toBeTruthy();
    });

    it('should give the nav rail the saved menu state and save its changes', () => {
      const preferences = TestBed.inject(PreferencesService);
      const navRail: NavRailComponent = fixture.debugElement.query(
        By.directive(NavRailComponent)
      ).componentInstance;
      expect(navRail.isOpen()).toBe(false);

      navRail.onToggle();
      fixture.detectChanges();
      expect(preferences.navMenuOpen()).toBe(true);
      expect(navRail.isOpen()).toBe(true);

      preferences.setNavMenuOpen(false);
      fixture.detectChanges();
      expect(navRail.isOpen()).toBe(false);
    });

    it('should pass menu items to nav rail', () => {
      expect(component.menuItems).toBe(NAV_ITEMS);
      expect(component.menuItems.length).toBeGreaterThan(0);
    });

    it('should have active route initialized from current router url', () => {
      // Initial route is empty or root
      expect(component.activeRoute()).toBeDefined();
    });

    it('should update active route after navigation', async () => {
      await router.navigate(['player']);
      fixture.detectChanges();

      expect(component.activeRoute()).toBe('player');
    });

    it('should navigate when onNavItemClick is called', () => {
      const navigateSpy = vi.spyOn(router, 'navigate');

      component.onNavItemClick({ name: 'Devices', icon: 'devices', route: 'devices' });

      expect(navigateSpy).toHaveBeenCalledWith(['devices']);
    });

    it('should extract first path segment for nested routes', async () => {
      // Navigate to a nested path
      await router.navigate(['player', 'browse']);
      fixture.detectChanges();

      // Should only get 'player' from '/player/browse'
      expect(component.activeRoute()).toBe('player');
    });
  });

  describe('transfer modal effect', () => {
    let transferStore: InstanceType<typeof TransferStore>;
    const deviceId = 'device-1';

    beforeEach(() => {
      transferStore = TestBed.inject(TransferStore);
    });

    const transferModalCalls = () =>
      mockDialog.open.mock.calls.filter(
        ([componentType]) => componentType === TransferModalComponent
      );

    it('opens the details dialog, disabling close, on the device of the user’s own drop', () => {
      transferStore.setTargetDevice({ deviceId });
      transferStore.beginScan({ deviceId, droppedRootName: 'Games', destinationLabel: '/games' });
      fixture.detectChanges();

      const calls = transferModalCalls();
      expect(calls.length).toBe(1);
      const [, config] = calls[0];
      expect(config.disableClose).toBe(true);
      expect(config.restoreFocus).toBe(true);
      expect(config.panelClass).toBe('glassy-dialog');
      expect(config.backdropClass).toBe('busy-dialog-backdrop');
      expect(config.ariaLabel).toBe('Transfer details');
      // Material's default 80vw dialog cap would otherwise silently defeat the terminal shape's
      // content-driven width; width itself stays unset so that width wins.
      expect(config.maxWidth).toBe('95vw');
      expect(config.width).toBeUndefined();
    });

    it('does not reopen the dialog while the transfer is still live', () => {
      transferStore.setTargetDevice({ deviceId });
      transferStore.beginScan({ deviceId, droppedRootName: 'Games', destinationLabel: '/games' });
      fixture.detectChanges();
      transferStore.completeScan({ deviceId, scanTotal: 3 });
      fixture.detectChanges();

      expect(transferModalCalls().length).toBe(1);
    });

    it('closes the dialog once cancelling during a scan clears the transfer', () => {
      const dialogRef = { close: vi.fn() };
      mockDialog.open.mockReturnValue(dialogRef);

      transferStore.setTargetDevice({ deviceId });
      transferStore.beginScan({ deviceId, droppedRootName: 'Games', destinationLabel: '/games' });
      fixture.detectChanges();

      transferStore.clearTransfer({ deviceId });
      fixture.detectChanges();

      expect(dialogRef.close).toHaveBeenCalled();
    });

    it('opens nothing for a transfer snapshot that arrives from elsewhere', () => {
      transferStore.setTargetDevice({ deviceId });
      transferStore.foldLiveSnapshot({ snapshot: createSnapshot({ deviceId }) });
      fixture.detectChanges();

      expect(transferModalCalls().length).toBe(0);
    });

    it('opens on a foreign transfer once the user asks for its details, and closes again on hide', () => {
      const dialogRef = { close: vi.fn() };
      mockDialog.open.mockReturnValue(dialogRef);
      transferStore.foldLiveSnapshot({ snapshot: createSnapshot({ deviceId }) });
      fixture.detectChanges();

      transferStore.showTransferDetails({ deviceId });
      fixture.detectChanges();

      expect(transferModalCalls().length).toBe(1);
      expect(dialogRef.close).not.toHaveBeenCalled();

      transferStore.hideTransferDetails();
      fixture.detectChanges();

      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    });

    it('keeps the same dialog open while switching between two transfers', () => {
      const dialogRef = { close: vi.fn() };
      mockDialog.open.mockReturnValue(dialogRef);
      transferStore.foldLiveSnapshot({ snapshot: createSnapshot({ deviceId }) });
      transferStore.foldLiveSnapshot({
        snapshot: createSnapshot({ deviceId: 'device-2', jobId: 'job-2' }),
      });
      transferStore.showTransferDetails({ deviceId });
      fixture.detectChanges();

      transferStore.showTransferDetails({ deviceId: 'device-2' });
      fixture.detectChanges();

      expect(transferModalCalls().length).toBe(1);
      expect(dialogRef.close).not.toHaveBeenCalled();
    });
  });

  describe('indexing dialog effect', () => {
    let deviceStore: InstanceType<typeof DeviceStore>;
    let indexResult: Subject<IndexReport>;

    const indexingDialogCalls = () =>
      mockDialog.open.mock.calls.filter(
        ([componentType]) => componentType === IndexingDialogHostComponent
      );

    beforeEach(() => {
      deviceStore = TestBed.inject(DeviceStore);
      indexResult = new Subject<IndexReport>();
      TestBed.inject(DEVICE_STORAGE_SERVICE).index = () => indexResult;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const waitOutOpenDelay = () => vi.advanceTimersByTime(INDEXING_DIALOG_OPEN_DELAY_MS);

    const finishRun = async () => {
      indexResult.next({ storages: [], logFilePath: null });
      indexResult.complete();
      await vi.waitFor(() => expect(deviceStore.indexRun()?.report).not.toBeNull());
      fixture.detectChanges();
    };

    it('opens the dialog once when a run starts and not again when its report arrives', async () => {
      void deviceStore.indexStorage('device-1', StorageType.Sd);
      fixture.detectChanges();
      waitOutOpenDelay();

      expect(indexingDialogCalls().length).toBe(1);
      const [, config] = indexingDialogCalls()[0];
      expect(config.disableClose).toBe(true);
      expect(config.restoreFocus).toBe(true);

      await finishRun();

      expect(indexingDialogCalls().length).toBe(1);
    });

    it('closes the dialog once the finished run is dismissed', async () => {
      const dialogRef = { close: vi.fn() };
      mockDialog.open.mockReturnValue(dialogRef);
      void deviceStore.indexStorage('device-1', StorageType.Sd);
      fixture.detectChanges();
      waitOutOpenDelay();
      await finishRun();
      expect(dialogRef.close).not.toHaveBeenCalled();

      deviceStore.dismissIndexRun();
      fixture.detectChanges();

      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    });

    it('keeps the one dialog open while the next queued run takes over, and closes it after the last', async () => {
      const dialogRef = { close: vi.fn() };
      mockDialog.open.mockReturnValue(dialogRef);
      void deviceStore.indexStorage('device-1', StorageType.Sd);
      fixture.detectChanges();
      waitOutOpenDelay();
      await finishRun();
      deviceStore.observeIndexRunStarted({
        runId: 'run-2',
        clientRunId: null,
        scope: 'Storage',
        startedAt: Date.now(),
        targets: [{ deviceId: 'device-2', deviceName: 'TR-2', storageTypes: [StorageType.Sd] }],
      });

      deviceStore.dismissIndexRun();
      fixture.detectChanges();
      waitOutOpenDelay();

      expect(deviceStore.indexRun()).toMatchObject({ report: null });
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(indexingDialogCalls().length).toBe(1);

      deviceStore.observeIndexRunFinished({
        runId: 'run-2',
        clientRunId: null,
        scope: 'Storage',
        report: { storages: [], logFilePath: null },
      });
      deviceStore.dismissIndexRun();
      fixture.detectChanges();

      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    });

    it('opens a fresh dialog for the next run after one was dismissed', async () => {
      void deviceStore.indexStorage('device-1', StorageType.Sd);
      fixture.detectChanges();
      waitOutOpenDelay();
      await finishRun();
      deviceStore.dismissIndexRun();
      fixture.detectChanges();

      indexResult = new Subject<IndexReport>();
      TestBed.inject(DEVICE_STORAGE_SERVICE).index = () => indexResult;
      void deviceStore.indexStorage('device-1', StorageType.Sd);
      fixture.detectChanges();
      waitOutOpenDelay();

      expect(indexingDialogCalls().length).toBe(2);
    });

    it('does not open the dialog for an index the device refuses as busy', async () => {
      void deviceStore.indexStorage('device-1', StorageType.Sd);
      fixture.detectChanges();
      vi.advanceTimersByTime(INDEXING_DIALOG_OPEN_DELAY_MS - 1);

      indexResult.error(new DeviceBusyError('device-1', 'job-1', 'busy'));
      await vi.advanceTimersByTimeAsync(0);
      expect(deviceStore.indexRun()).toBeNull();
      fixture.detectChanges();
      waitOutOpenDelay();

      expect(indexingDialogCalls().length).toBe(0);
    });

    it('does not open the dialog for an Index All the device refuses as busy', async () => {
      TestBed.inject(DEVICE_STORAGE_SERVICE).indexAll = () => indexResult;
      void deviceStore.indexStorageAllStorage();
      fixture.detectChanges();

      indexResult.error(new DeviceBusyError('device-1', 'job-1', 'busy'));
      await vi.advanceTimersByTimeAsync(0);
      expect(deviceStore.indexRun()).toBeNull();
      fixture.detectChanges();
      waitOutOpenDelay();

      expect(indexingDialogCalls().length).toBe(0);
    });
  });

  describe('transfer playback guard', () => {
    it('is constructed at startup, reacting to a live transfer without being injected anywhere else', () => {
      const transferStore = TestBed.inject(TransferStore);
      const playerStore = TestBed.inject(PlayerStore);
      const deviceId = 'device-1';

      transferStore.applyJobSnapshot({ deviceId, snapshot: createSnapshot({ deviceId }) });
      fixture.detectChanges();
      TestBed.flushEffects();

      expect(playerStore.players()[deviceId]?.status).toBe(PlayerStatus.Stopped);
    });
  });
});
