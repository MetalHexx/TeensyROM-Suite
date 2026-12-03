import { Injectable, inject } from '@angular/core';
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

/** How long to wait before trying the hub connection again after the first connect failed. */
const CONNECT_RETRY_MS = 10_000;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Applies index status pushed by the engine to `DeviceStore`, so a storage's indexed state is live
 * across tabs and clients, and announces each storage that became indexed. A hub reconnect
 * refreshes the device list, since a push sent while disconnected is lost.
 */
@Injectable({ providedIn: 'root' })
export class IndexStatusTracker {
  private readonly hub: IIndexHubService = inject(INDEX_HUB_SERVICE);
  private readonly deviceStore = inject(DeviceStore);
  private readonly alertService: IAlertService = inject(ALERT_SERVICE);

  private subscriptions: Subscription[] = [];
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private startPromise: Promise<void> | null = null;
  private connectFailed = false;

  /**
   * Subscribes to the hub's pushes and connects. Idempotent. A failed first connect is retried
   * until it succeeds, and the successful retry refreshes the device list; this never rejects.
   */
  start(): Promise<void> {
    if (!this.startPromise) {
      this.subscriptions = [
        this.hub.changes$.subscribe((change) => this.handleChange(change)),
        this.hub.reconnected$.subscribe(() => void this.deviceStore.refreshDevices()),
      ];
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

    if (this.connectFailed) {
      this.connectFailed = false;
      await this.deviceStore.refreshDevices();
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
