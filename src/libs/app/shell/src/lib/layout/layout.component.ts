import {
  Component,
  computed,
  inject,
  Signal,
  effect,
  ChangeDetectionStrategy,
} from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { HeaderComponent } from '../components/header/header.component';
import { NavigationService, NAV_ITEMS } from '@teensyrom-nx/app/navigation';
import { AlertContainerComponent } from '@teensyrom-nx/app/alerts';
import { filter, map, mergeMap } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  DeviceStore,
  PLAYER_CONTEXT,
  StorageStore,
  TransferStore,
  TransferPlaybackGuard,
} from '@teensyrom-nx/application';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { BusyDialogComponent } from '../components/busy-dialog/busy-dialog.component';
import { IndexingDialogHostComponent } from '../components/indexing-dialog-host/indexing-dialog-host.component';
import {
  INDEXING_DIALOG_OPEN_DELAY_MS,
  openIndexingDialog,
} from '../components/indexing-dialog-host/open-indexing-dialog';
import { TransferModalComponent } from '@teensyrom-nx/features/file-transfer';
import {
  NavRailComponent,
  NavRailItem,
  BottomBarComponent,
  BottomBarItem,
} from '@teensyrom-nx/ui/components';
import { PreferencesService } from '@teensyrom-nx/ui/styles';

@Component({
  selector: 'lib-layout',
  standalone: true,
  imports: [
    RouterOutlet,
    HeaderComponent,
    AlertContainerComponent,
    NavRailComponent,
    BottomBarComponent,
  ],
  templateUrl: './layout.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./layout.component.scss'],
})
export class LayoutComponent {
  readonly deviceStore = inject(DeviceStore);
  readonly playerContext = inject(PLAYER_CONTEXT);
  readonly storageStore = inject(StorageStore);
  readonly transferStore = inject(TransferStore);
  readonly navService = inject(NavigationService);
  readonly router = inject(Router);
  readonly route = inject(ActivatedRoute);
  readonly dialog = inject(MatDialog);
  readonly preferences = inject(PreferencesService);
  // Eager construction: nothing else injects this guard, and providedIn: 'root' alone never
  // instantiates it — without this, the device-mid-transfer playback protection silently never runs.
  private readonly transferPlaybackGuard = inject(TransferPlaybackGuard);
  pageTitle: Signal<string>;
  showFindDeviceDialog = computed(() => this.deviceStore.isLoading());
  showSlowLoadingDialog: Signal<boolean>;
  showSlowFavoriteDialog: Signal<boolean>;
  showTransferDialog = computed(() => {
    const deviceId = this.transferStore.getDetailsDeviceId()();
    return deviceId !== null && this.transferStore.isTransferModalOpen(deviceId)();
  });
  private indexDialogRef: MatDialogRef<IndexingDialogHostComponent> | null = null;
  private findDeviceDialogRef: MatDialogRef<BusyDialogComponent> | null = null;
  private slowLoadingDialogRef: MatDialogRef<BusyDialogComponent> | null = null;
  private slowFavoriteDialogRef: MatDialogRef<BusyDialogComponent> | null = null;
  private transferDialogRef: MatDialogRef<TransferModalComponent> | null = null;

  /** Menu items for the nav rail */
  readonly menuItems: NavRailItem[] = NAV_ITEMS;

  /** Current route URL from router events */
  private readonly routeUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects)
    ),
    { initialValue: this.router.url }
  );

  /** Active route segment for nav rail highlighting */
  readonly activeRoute = computed(() => {
    const url = this.routeUrl();
    // Extract first path segment (e.g., '/player/browse' → 'player')
    return url?.split('/')[1] ?? '';
  });

  constructor() {
    // Initialize slow loading signal
    this.showSlowLoadingDialog = this.playerContext.isSlowLoading();
    // Initialize slow favorite operation signal
    this.showSlowFavoriteDialog = this.storageStore.isSlowFavoriteOperation();

    this.initBusyDialog(
      this.showFindDeviceDialog,
      this.findDeviceDialogRef,
      'Finding Devices',
      'Scanning COM ports and network for TeensyROM devices.'
    );

    // The host dialog follows the runs itself (and dismisses them); this only opens it once and closes
    // it when the last queued run is dismissed. It reads only whether a run exists, so the head
    // moving on to the next queued run keeps the dialog open. The open waits out the busy-refusal
    // window and is cancelled if the run clears first, so a refused index opens no dialog. The ref
    // lives in a field because a ref passed by value to a helper is never seen again by the effect.
    const hasIndexRun = computed(() => this.deviceStore.indexRun() !== null);
    effect((onCleanup) => {
      const hasRun = hasIndexRun();
      if (hasRun && !this.indexDialogRef) {
        const timer = setTimeout(() => {
          this.indexDialogRef = openIndexingDialog(this.dialog);
        }, INDEXING_DIALOG_OPEN_DELAY_MS);
        onCleanup(() => clearTimeout(timer));
      } else if (!hasRun && this.indexDialogRef) {
        this.indexDialogRef.close();
        this.indexDialogRef = null;
      }
    });

    // Slow loading dialog effect
    effect(() => {
      const isSlowLoading = this.showSlowLoadingDialog();
      if (isSlowLoading && !this.slowLoadingDialogRef) {
        this.slowLoadingDialogRef = this.dialog.open(BusyDialogComponent, {
          data: {
            title: 'Slow Launch Detected',
            message: 'TeensyROM may be swapping firmware modes. Hang tight! :)',
          },
          disableClose: true,
          panelClass: 'glassy-dialog',
          backdropClass: 'busy-dialog-backdrop',
        });
      } else if (!isSlowLoading && this.slowLoadingDialogRef) {
        this.slowLoadingDialogRef.close();
        this.slowLoadingDialogRef = null;
      }
    });

    // Slow favorite operation dialog effect
    effect(() => {
      const isSlowFavorite = this.showSlowFavoriteDialog();
      if (isSlowFavorite && !this.slowFavoriteDialogRef) {
        this.slowFavoriteDialogRef = this.dialog.open(BusyDialogComponent, {
          data: {
            title: 'Updating Favorites',
            message: 'TeensyROM may be swapping firmware modes. Hang tight!',
          },
          disableClose: true,
          panelClass: 'glassy-dialog',
          backdropClass: 'busy-dialog-backdrop',
        });
      } else if (!isSlowFavorite && this.slowFavoriteDialogRef) {
        this.slowFavoriteDialogRef.close();
        this.slowFavoriteDialogRef = null;
      }
    });

    // Transfer details dialog — driven by store state alone (`detailsDeviceId`, set only by the
    // user's own drop or a card row), so a watched or trom transfer never opens it.
    effect(() => {
      const shouldShow = this.showTransferDialog();
      if (shouldShow && !this.transferDialogRef) {
        this.transferDialogRef = this.dialog.open(TransferModalComponent, {
          disableClose: true,
          panelClass: 'glassy-dialog',
          backdropClass: 'busy-dialog-backdrop',
          ariaLabel: 'Transfer details',
          restoreFocus: true,
          // Material's dialog defaults to `max-width: 80vw`, which would silently cap the
          // terminal shape's 900px width on smaller displays. `width` stays unset so the
          // content-driven width from TransferProgressComponent's own root wins.
          maxWidth: '95vw',
        });
      } else if (!shouldShow && this.transferDialogRef) {
        this.transferDialogRef.close();
        this.transferDialogRef = null;
      }
    });

    this.pageTitle = toSignal(
      this.router.events.pipe(
        filter((event) => event instanceof NavigationEnd),
        map(() => this.route),
        map((r) => {
          while (r.firstChild) r = r.firstChild;
          return r;
        }),
        mergeMap((r) => r.data),
        map((data) => data['title'] ?? '')
      ),
      { initialValue: '' }
    );
  }

  private initBusyDialog(
    busySignal: Signal<boolean>,
    dialogRef: MatDialogRef<BusyDialogComponent> | null,
    title: string,
    message: string
  ) {
    effect(() => {
      if (busySignal() && !dialogRef) {
        dialogRef = this.dialog.open(BusyDialogComponent, {
          data: {
            title: title,
            message: message,
          },
          disableClose: true,
          panelClass: 'glassy-dialog',
          backdropClass: 'busy-dialog-backdrop', // Lighter backdrop for busy states
        });
      } else if (dialogRef) {
        dialogRef.close();
        dialogRef = null;
      }
    });
  }

  /** Handle nav rail or bottom bar item click - navigate to the item's route */
  onNavItemClick(item: NavRailItem | BottomBarItem): void {
    this.router.navigate([item.route]);
  }
}
