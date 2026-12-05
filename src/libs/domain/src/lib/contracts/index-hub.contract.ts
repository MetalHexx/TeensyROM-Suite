import { InjectionToken } from '@angular/core';
import { Observable } from 'rxjs';
import { IndexStatusChange } from '../models/index-status-change.model';
import { IndexRunAnnouncement, IndexRunCompletion } from '../models/index-run-announcement.model';

/** Receives index status pushes and index run announcements from the engine's index hub. */
export interface IIndexHubService {
  /** Every index status change the engine pushes. */
  readonly changes$: Observable<IndexStatusChange>;

  /** Emits after an automatic reconnect, when pushes sent while disconnected may have been missed. */
  readonly reconnected$: Observable<void>;

  /** Every whole-storage or Index All run the engine starts, whoever asked for it. */
  readonly runStarted$: Observable<IndexRunAnnouncement>;

  /** Every announced run's end, with how each of its storages ended. */
  readonly runFinished$: Observable<IndexRunCompletion>;

  /** Emits when the connection drops and is trying to come back, or has closed for good. */
  readonly connectionLost$: Observable<void>;

  /** Starts the hub connection. Idempotent; resolves once the connection has started. */
  connect(): Promise<void>;

  /** Stops the hub connection. Never throws. */
  disconnect(): Promise<void>;

  /** The announced runs that have not finished, in start order. Rejects when the hub can't be reached. */
  getActiveRuns(): Promise<IndexRunAnnouncement[]>;
}

/** Injection token for IIndexHubService to enable dependency injection by interface. */
export const INDEX_HUB_SERVICE = new InjectionToken<IIndexHubService>('INDEX_HUB_SERVICE');
