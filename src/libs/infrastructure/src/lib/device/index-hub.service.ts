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

/** Wire shape of the hub's `IndexStatusChanged` push. */
interface IndexStatusChangedMessage {
  deviceId: string;
  storageType: 'SD' | 'USB';
  indexed: boolean;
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
      this.changesSubject.next({
        deviceId: message.deviceId,
        storageType: message.storageType === 'SD' ? StorageType.Sd : StorageType.Usb,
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
