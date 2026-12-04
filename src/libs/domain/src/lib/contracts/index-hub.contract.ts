import { InjectionToken } from '@angular/core';
import { Observable } from 'rxjs';
import { IndexStatusChange } from '../models/index-status-change.model';

/** Receives index status pushes from the engine's index hub. */
export interface IIndexHubService {
  /** Every index status change the engine pushes. */
  readonly changes$: Observable<IndexStatusChange>;

  /** Emits after an automatic reconnect, when pushes sent while disconnected may have been missed. */
  readonly reconnected$: Observable<void>;

  /** Starts the hub connection. Idempotent; resolves once the connection has started. */
  connect(): Promise<void>;

  /** Stops the hub connection. Never throws. */
  disconnect(): Promise<void>;
}

/** Injection token for IIndexHubService to enable dependency injection by interface. */
export const INDEX_HUB_SERVICE = new InjectionToken<IIndexHubService>('INDEX_HUB_SERVICE');
