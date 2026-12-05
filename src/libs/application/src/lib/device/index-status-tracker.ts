import { Injectable, Injector, inject } from '@angular/core';
import { watchState } from '@ngrx/signals';
import { Subscription } from 'rxjs';
import {
  ALERT_SERVICE,
  IAlertService,
  INDEX_HUB_SERVICE,
  IIndexHubService,
  IndexStatusChange,
  StorageType,
} from '@teensyrom-nx/domain';
import { logWarn } from '@teensyrom-nx/utils';
import { DeviceStore } from './device-store';
import { hasWatchedPart, watchedRunIds } from './methods/index-run-queue';

/** How long to wait before trying the hub connection again after the first connect failed. */
const CONNECT_RETRY_MS = 10_000;

/** How often the hub is asked which runs are active while the page is only watching one, in case its finish was lost. */
export const OBSERVED_RUN_RECHECK_MS = 30_000;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Applies index status pushed by the engine to `DeviceStore`, so a storage's indexed state is live
 * across tabs and clients, and announces each storage that became indexed. It also shows every
 * whole-storage and Index All run the engine announces, whoever started it, and keeps those runs honest:
 * the hub is asked which runs are active after each connect and reconnect and, while a run is only being
 * watched, every {@link OBSERVED_RUN_RECHECK_MS}; a lost connection drops the watched runs. A hub reconnect
 * also refreshes the device list, since a push sent while disconnected is lost.
 */
@Injectable({ providedIn: 'root' })
export class IndexStatusTracker {
  private readonly hub: IIndexHubService = inject(INDEX_HUB_SERVICE);
  private readonly deviceStore = inject(DeviceStore);
  private readonly alertService: IAlertService = inject(ALERT_SERVICE);
  private readonly injector = inject(Injector);

  private subscriptions: Subscription[] = [];
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private recheckTimer: ReturnType<typeof setInterval> | null = null;
  private startPromise: Promise<void> | null = null;
  private connectFailed = false;
  /** Counts lost connections, so an answer to a question asked before one is not trusted after it. */
  private connectionEpoch = 0;

  /**
   * Subscribes to the hub's pushes and connects. Idempotent. A failed first connect is retried
   * until it succeeds, and the successful retry refreshes the device list; this never rejects.
   */
  start(): Promise<void> {
    if (!this.startPromise) {
      this.subscriptions = [
        this.hub.changes$.subscribe((change) => this.handleChange(change)),
        this.hub.reconnected$.subscribe(() => void this.handleReconnected()),
        this.hub.runStarted$.subscribe((run) => this.deviceStore.observeIndexRunStarted(run)),
        this.hub.runFinished$.subscribe((run) => this.deviceStore.observeIndexRunFinished(run)),
        this.hub.connectionLost$.subscribe(() => this.handleConnectionLost()),
      ];
      watchState(
        this.deviceStore,
        (state) => this.followWatchedRuns(hasWatchedPart(state.indexRuns)),
        {
          injector: this.injector,
        }
      );
      this.startPromise = this.connect();
    }
    return this.startPromise;
  }

  private async connect(): Promise<void> {
    this.retryTimer = null;
    try {
      await this.hub.connect();
    } catch (error) {
      this.connectFailed = true;
      logWarn(
        `IndexStatusTracker: Could not connect to the index hub, retrying in ${
          CONNECT_RETRY_MS / 1000
        }s - ${describe(error)}`
      );
      this.retryTimer = setTimeout(() => void this.connect(), CONNECT_RETRY_MS);
      return;
    }

    this.deviceStore.setIndexHubConnected(true);
    if (this.connectFailed) {
      this.connectFailed = false;
      await this.deviceStore.refreshDevices();
    }
    await this.recheckActiveRuns();
  }

  private async handleReconnected(): Promise<void> {
    this.deviceStore.setIndexHubConnected(true);
    void this.deviceStore.refreshDevices();
    await this.recheckActiveRuns();
  }

  private handleConnectionLost(): void {
    this.connectionEpoch++;
    this.deviceStore.setIndexHubConnected(false);
    this.deviceStore.dropObservedIndexRuns();
  }

  /**
   * Asks the hub which runs are active and lines the watched runs up with the answer. The answer is
   * dropped when the connection was lost meanwhile, and a failed question leaves the runs as they are.
   */
  private async recheckActiveRuns(): Promise<void> {
    const epoch = this.connectionEpoch;
    const presentAtCall = watchedRunIds(this.deviceStore.indexRuns());
    try {
      const active = await this.hub.getActiveRuns();
      if (epoch === this.connectionEpoch) {
        this.deviceStore.syncObservedIndexRuns(active, presentAtCall);
      }
    } catch (error) {
      logWarn(
        `IndexStatusTracker: Could not ask the index hub for its active runs - ${describe(error)}`
      );
    }
  }

  /** Keeps the re-check timer running exactly while some run is only being watched. */
  private followWatchedRuns(watching: boolean): void {
    if (watching && this.recheckTimer === null) {
      this.recheckTimer = setInterval(() => void this.recheckActiveRuns(), OBSERVED_RUN_RECHECK_MS);
    } else if (!watching && this.recheckTimer !== null) {
      clearInterval(this.recheckTimer);
      this.recheckTimer = null;
    }
  }

  private handleChange(change: IndexStatusChange): void {
    this.deviceStore.applyIndexStatus(change);

    if (change.indexed) {
      const name = this.deviceName(change.deviceId);
      const storage = change.storageType === StorageType.Sd ? 'SD' : 'USB';
      this.alertService.success(`${name}'s ${storage} storage is indexed`);
    }
  }

  private deviceName(deviceId: string): string {
    return (
      this.deviceStore.devices().find((device) => device.deviceId === deviceId)?.name || deviceId
    );
  }
}
