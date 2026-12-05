import { Injectable, inject } from '@angular/core';
import {
  FilesApiService,
  GetDirectoryResponse,
  SearchResponse,
  SaveFavoriteResponse,
  RemoveFavoriteResponse,
  IndexResponse,
  IndexResponseFromJSON,
  IndexAllResponse,
  ResponseError,
} from '@teensyrom-nx/data-access/api-client';
import {
  StorageDirectory,
  StorageType,
  IStorageService,
  FileItem,
  PlayerFilterType,
  ALERT_SERVICE,
  API_CONFIG,
  IndexReport,
} from '@teensyrom-nx/domain';
import { DomainMapper } from '../domain.mapper';
import { Observable, map, catchError, from, of, switchMap, throwError } from 'rxjs';
import { logError } from '@teensyrom-nx/utils';
import { extractProblemMessage, failOnDeviceBusy } from '../error/api-error.utils';
import { toIndexAllReport, toSingleIndexReport } from './index-report.mapper';

const INDEX_UNREACHABLE_MESSAGE = 'Could not reach Trom API to index storage.';

@Injectable({ providedIn: 'root' })
export class StorageService implements IStorageService {
  private readonly baseApiUrl: string;
  private readonly apiService = inject(FilesApiService);
  private readonly alertService = inject(ALERT_SERVICE);
  private readonly apiConfig = inject(API_CONFIG);

  constructor() {
    this.baseApiUrl = this.apiConfig.getBaseUrl();
  }

  getDirectory(
    deviceId: string,
    storageType: StorageType,
    path?: string
  ): Observable<StorageDirectory> {
    const apiStorageType = DomainMapper.toApiStorageType(storageType);
    return from(this.apiService.getDirectory({ deviceId, storageType: apiStorageType, path })).pipe(
      map((response: GetDirectoryResponse) => {
        if (!response.storageItem) {
          throw new Error('Invalid response: storageItem is missing');
        }
        return DomainMapper.toStorageDirectory(response.storageItem, this.baseApiUrl);
      }),
      catchError((error) => this.handleError(error, 'getDirectory', 'Failed to retrieve directory'))
    );
  }

  /**
   * Indexes a storage, or the folder at `startingPath` and below. A stopped or failed index (the
   * engine answers 502 with the typed report) is emitted as a report, not an error, and raises no alert.
   * A device busy with a transfer or an index warns and fails with `DeviceBusyError`; anything else fails
   * with a message fit for the user. `clientRunId` lets the caller recognise the engine's announcement of
   * the run.
   */
  index(
    deviceId: string,
    storageType: StorageType,
    startingPath?: string,
    clientRunId?: string
  ): Observable<IndexReport> {
    const apiStorageType = DomainMapper.toApiStorageType(storageType);
    return from(
      this.apiService.index({ deviceId, storageType: apiStorageType, startingPath, clientRunId })
    ).pipe(
      map((response: IndexResponse) => toSingleIndexReport(response, deviceId, storageType)),
      catchError((error) =>
        from(this.readIndexFailureReport(error)).pipe(
          switchMap((response) =>
            response
              ? of(toSingleIndexReport(response, deviceId, storageType))
              : this.failIndex(error, 'index')
          )
        )
      )
    );
  }

  /**
   * Indexes every available storage on every usable device, reporting each storage's outcome.
   * `clientRunId` lets the caller recognise the engine's announcement of the run.
   */
  indexAll(clientRunId?: string): Observable<IndexReport> {
    return from(this.apiService.indexAll({ clientRunId })).pipe(
      map((response: IndexAllResponse) => toIndexAllReport(response)),
      catchError((error) => this.failIndex(error, 'indexAll'))
    );
  }

  search(
    deviceId: string,
    searchText: string,
    filterType?: PlayerFilterType,
    skip = 0,
    take = 1000
  ): Observable<FileItem[]> {
    const apiFilterType = filterType ? DomainMapper.toApiSearchFilter(filterType) : undefined;

    return from(
      this.apiService.search({
        deviceId,
        searchText,
        skip,
        take,
        filterType: apiFilterType,
      })
    ).pipe(
      map((response: SearchResponse) => {
        return response.files?.map((file) => DomainMapper.toFileItem(file, this.baseApiUrl)) ?? [];
      }),
      catchError((error) => this.handleError(error, 'search', 'Search operation failed'))
    );
  }

  saveFavorite(deviceId: string, storageType: StorageType, filePath: string): Observable<FileItem> {
    const apiStorageType = DomainMapper.toApiStorageType(storageType);
    return from(
      this.apiService.saveFavorite({ deviceId, storageType: apiStorageType, filePath })
    ).pipe(
      map((response: SaveFavoriteResponse) => {
        if (!response || !response.favoriteFile) {
          throw new Error('Invalid response: favoriteFile is missing from saveFavorite response');
        }
        if (response.message) {
          this.alertService.success(response.message);
        }
        // Map API response to domain model
        return DomainMapper.toFileItem(response.favoriteFile, this.baseApiUrl);
      }),
      catchError((error) => this.handleError(error, 'saveFavorite', 'Failed to save favorite'))
    );
  }

  removeFavorite(deviceId: string, storageType: StorageType, filePath: string): Observable<void> {
    const apiStorageType = DomainMapper.toApiStorageType(storageType);
    return from(
      this.apiService.removeFavorite({ deviceId, storageType: apiStorageType, filePath })
    ).pipe(
      map((response: RemoveFavoriteResponse) => {
        if (!response) {
          throw new Error('Invalid response: removeFavorite returned empty response');
        }
        // Display success message from API response
        if (response.message) {
          this.alertService.success(response.message);
        }
        return void 0;
      }),
      catchError((error) => this.handleError(error, 'removeFavorite', 'Failed to remove favorite'))
    );
  }

  /** The typed report the engine sends with a 502 when a single-storage index stopped or failed. */
  private async readIndexFailureReport(error: unknown): Promise<IndexResponse | null> {
    if (!(error instanceof ResponseError) || error.response?.status !== 502) {
      return null;
    }
    try {
      const body = await error.response.clone().json();
      return body && typeof body === 'object' && 'outcome' in body ? IndexResponseFromJSON(body) : null;
    } catch {
      return null;
    }
  }

  /** Index failures are shown by the index dialog, so no error alert is raised; only the busy warning is. */
  private failIndex(error: unknown, methodName: string): Observable<never> {
    logError(`StorageService.${methodName} error:`, error);
    return failOnDeviceBusy(error, this.alertService, () =>
      from(extractProblemMessage(error)).pipe(
        switchMap((apiMessage) =>
          throwError(() => new Error(apiMessage ?? INDEX_UNREACHABLE_MESSAGE))
        )
      )
    );
  }

  private handleError(
    error: unknown,
    methodName: string,
    friendlyMessage: string
  ): Observable<never> {
    logError(`StorageService.${methodName} error:`, error);
    return failOnDeviceBusy(error, this.alertService, () =>
      from(extractProblemMessage(error)).pipe(
        switchMap((apiMessage) => {
          this.alertService.error(apiMessage ?? friendlyMessage);
          return throwError(() => error);
        })
      )
    );
  }
}
