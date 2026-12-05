import { Inject, Injectable, OnDestroy } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import * as signalR from '@microsoft/signalr';
import {
  IndexRunDto,
  IndexRunDtoFromJSON,
  IndexRunScopeFromJSON,
  IndexStorageResult,
  IndexStorageResultFromJSON,
} from '@teensyrom-nx/data-access/api-client';
import {
  API_CONFIG,
  IApiConfig,
  IIndexHubService,
  IndexRunAnnouncement,
  IndexRunCompletion,
  IndexStatusChange,
  StorageType,
} from '@teensyrom-nx/domain';
import { logWarn } from '@teensyrom-nx/utils';
import { toIndexReport } from '../storage/index-report.mapper';

/**
 * Wire shape of the hub's `IndexStatusChanged` push. The API sends `'SD'` or `'USB'`, but the field is
 * typed `string` because nothing checks the wire: `toStorageType` decides what is recognised.
 */
interface IndexStatusChangedMessage {
  deviceId: string;
  storageType: string;
  indexed: boolean;
}

/** Wire shape of the hub's `IndexFinished` push; its `storages` are parsed with the generated result mapper. */
interface IndexFinishedMessage {
  runId: string;
  clientRunId?: string | null;
  scope: string;
  storages: unknown[];
  logFilePath?: string | null;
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

/** The storage a wire value names as a list of one, or an empty list, with a warning, when it names neither SD nor USB. */
function knownStorageType(wire: string, deviceId: string): StorageType[] {
  const storageType = toStorageType(wire);
  if (storageType === null) {
    logWarn(
      `IndexHubService: Ignored an unrecognised storage type '${wire}' in an index run for device ${deviceId}`
    );
    return [];
  }
  return [storageType];
}

/** An announced run from its parsed wire form; storage types the web does not know are dropped. */
function toAnnouncement(dto: IndexRunDto): IndexRunAnnouncement {
  const startedAt = dto.startedUtc.getTime();
  return {
    runId: dto.runId,
    clientRunId: dto.clientRunId ?? null,
    scope: dto.scope,
    startedAt: Number.isNaN(startedAt) ? Date.now() : startedAt,
    targets: dto.targets
      .map((target) => ({
        deviceId: target.deviceId,
        deviceName: target.deviceName,
        storageTypes: target.storageTypes.flatMap((wire) =>
          knownStorageType(wire, target.deviceId)
        ),
      }))
      .filter((target) => target.storageTypes.length > 0),
  };
}

/** A finished run from its wire form; result rows for storage types the web does not know are dropped. */
function toCompletion(message: IndexFinishedMessage): IndexRunCompletion {
  const storages = message.storages
    .map((row) => IndexStorageResultFromJSON(row))
    .filter(
      (row: IndexStorageResult) => knownStorageType(row.storageType, row.deviceId).length > 0
    );
  return {
    runId: message.runId,
    clientRunId: message.clientRunId ?? null,
    scope: IndexRunScopeFromJSON(message.scope),
    report: toIndexReport(storages, message.logFilePath),
  };
}

/**
 * Infrastructure implementation of IIndexHubService. The connection starts lazily on `connect()`
 * and reconnects automatically after a drop; `connectionLost$` tells the listener that pushes may be
 * missed from then on, and `reconnected$` when to resync.
 */
@Injectable()
export class IndexHubService implements IIndexHubService, OnDestroy {
  private readonly changesSubject = new Subject<IndexStatusChange>();
  private readonly reconnectedSubject = new Subject<void>();
  private readonly runStartedSubject = new Subject<IndexRunAnnouncement>();
  private readonly runFinishedSubject = new Subject<IndexRunCompletion>();
  private readonly connectionLostSubject = new Subject<void>();

  private hubConnection: signalR.HubConnection | null = null;
  private connectingPromise: Promise<void> | null = null;

  get changes$(): Observable<IndexStatusChange> {
    return this.changesSubject.asObservable();
  }

  get reconnected$(): Observable<void> {
    return this.reconnectedSubject.asObservable();
  }

  get runStarted$(): Observable<IndexRunAnnouncement> {
    return this.runStartedSubject.asObservable();
  }

  get runFinished$(): Observable<IndexRunCompletion> {
    return this.runFinishedSubject.asObservable();
  }

  get connectionLost$(): Observable<void> {
    return this.connectionLostSubject.asObservable();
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

  async getActiveRuns(): Promise<IndexRunAnnouncement[]> {
    if (!this.hubConnection) {
      throw new Error('The index hub is not connected.');
    }
    const runs = await this.hubConnection.invoke<unknown[]>('GetActiveRuns');
    return runs.map((run) => toAnnouncement(IndexRunDtoFromJSON(run)));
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

    connection.on('IndexStarted', (message: unknown) => {
      this.runStartedSubject.next(toAnnouncement(IndexRunDtoFromJSON(message)));
    });

    connection.on('IndexFinished', (message: IndexFinishedMessage) => {
      this.runFinishedSubject.next(toCompletion(message));
    });

    connection.onreconnecting(() => this.connectionLostSubject.next());
    connection.onclose(() => this.connectionLostSubject.next());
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
