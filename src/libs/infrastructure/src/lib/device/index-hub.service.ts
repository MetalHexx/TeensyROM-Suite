import { Inject, Injectable, OnDestroy } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import * as signalR from '@microsoft/signalr';
import {
  API_CONFIG,
  IApiConfig,
  IIndexHubService,
  IndexStatusChange,
  StorageType,
} from '@teensyrom-nx/domain';
import { logWarn } from '@teensyrom-nx/utils';

/**
 * Wire shape of the hub's `IndexStatusChanged` push. The API sends `'SD'` or `'USB'`, but the field is
 * typed `string` because nothing checks the wire: `toStorageType` decides what is recognised.
 */
interface IndexStatusChangedMessage {
  deviceId: string;
  storageType: string;
  indexed: boolean;
}

/** The storage a wire value names, or null when it names neither SD nor USB. */
function toStorageType(wire: string): StorageType | null {
  switch (wire) {
    case 'SD':
      return StorageType.Sd;
    case 'USB':
      return StorageType.Usb;
    default:
      return null;
  }
}

/**
 * Infrastructure implementation of IIndexHubService. The connection starts lazily on `connect()`
 * and reconnects automatically after a drop; `reconnected$` tells the listener when to resync.
 */
@Injectable()
export class IndexHubService implements IIndexHubService, OnDestroy {
  private readonly changesSubject = new Subject<IndexStatusChange>();
  private readonly reconnectedSubject = new Subject<void>();

  private hubConnection: signalR.HubConnection | null = null;
  private connectingPromise: Promise<void> | null = null;

  get changes$(): Observable<IndexStatusChange> {
    return this.changesSubject.asObservable();
  }

  get reconnected$(): Observable<void> {
    return this.reconnectedSubject.asObservable();
  }

  constructor(@Inject(API_CONFIG) private readonly apiConfig: IApiConfig) {}

  async connect(): Promise<void> {
    if (this.hubConnection) return;
    if (!this.connectingPromise) {
      this.connectingPromise = this.buildAndStart();
    }
    try {
      await this.connectingPromise;
    } finally {
      this.connectingPromise = null;
    }
  }

  async disconnect(): Promise<void> {
    const connection = this.hubConnection;
    this.hubConnection = null;
    if (!connection) return;
    try {
      await connection.stop();
    } catch {
      // Ignore errors during teardown - we're already disconnecting.
    }
  }

  private async buildAndStart(): Promise<void> {
    const connection = new signalR.HubConnectionBuilder()
      .withUrl(`${this.apiConfig.signalRBasePath}/api/indexHub`)
      .withAutomaticReconnect({
        nextRetryDelayInMilliseconds: (retryContext) => {
          // Retry with exponential backoff: 0s, 2s, 10s, 30s, then 60s
          if (retryContext.previousRetryCount === 0) return 0;
          if (retryContext.previousRetryCount === 1) return 2000;
          if (retryContext.previousRetryCount === 2) return 10000;
          if (retryContext.previousRetryCount === 3) return 30000;
          return 60000;
        },
      })
      .build();

    connection.on('IndexStatusChanged', (message: IndexStatusChangedMessage) => {
      const storageType = toStorageType(message.storageType);
      if (storageType === null) {
        // Guessing would flip the wrong storage's indexed state on the device.
        logWarn(
          `IndexHubService: Ignored an index push for device ${message.deviceId} with an unrecognised storage type '${message.storageType}'`
        );
        return;
      }

      this.changesSubject.next({
        deviceId: message.deviceId,
        storageType,
        indexed: message.indexed,
      });
    });

    connection.onreconnected(() => this.reconnectedSubject.next());

    try {
      await connection.start();
    } catch (error) {
      logWarn(
        `IndexHubService: Could not start the index hub connection - ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      throw error;
    }
    this.hubConnection = connection;
  }

  ngOnDestroy(): void {
    void this.disconnect();
  }
}
