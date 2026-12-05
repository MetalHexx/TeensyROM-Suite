import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialogRef } from '@angular/material/dialog';
import { filter } from 'rxjs';
import { DeviceStore } from '@teensyrom-nx/application';
import { IndexingDialogComponent, IndexingDialogVm } from '@teensyrom-nx/ui/components';
import { buildIndexingDialogVm, isCleanIndexRun } from './indexing-dialog-vm';

/** How long a clean result stays up before the dialog closes itself. */
export const INDEXING_DIALOG_AUTO_CLOSE_MS = 2000;

/**
 * Hosts `lib-indexing-dialog` for the store's index run: maps the run onto the dialog's view model,
 * ticks the elapsed readout while running, closes a clean result on its own, and lets Escape dismiss
 * a finished one. Dismissing the run is what closes the dialog; the layout owns that.
 */
@Component({
  selector: 'lib-indexing-dialog-host',
  imports: [IndexingDialogComponent],
  template: `@if (vm(); as vm) {
    <lib-indexing-dialog [vm]="vm" (closeRequested)="close()" />
  }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IndexingDialogHostComponent {
  private readonly deviceStore = inject(DeviceStore);
  private readonly dialogRef = inject(MatDialogRef<IndexingDialogHostComponent>);
  private readonly destroyRef = inject(DestroyRef);

  private readonly now = signal(Date.now());
  private readonly running = computed(() => this.deviceStore.indexRun()?.report === null);
  private readonly cleanResult = computed(() => isCleanIndexRun(this.deviceStore.indexRun()));

  /** Held so the frame keeps its last content while the dialog fades out after the run is dismissed. */
  private lastVm: IndexingDialogVm | null = null;

  readonly vm = computed<IndexingDialogVm | null>(() => {
    const run = this.deviceStore.indexRun();
    if (run === null) {
      return this.lastVm;
    }
    this.lastVm = buildIndexingDialogVm(run, this.now());
    return this.lastVm;
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.running()) {
        return;
      }
      const id = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(id));
    });

    effect((onCleanup) => {
      if (!this.cleanResult()) {
        return;
      }
      const id = setTimeout(() => this.close(), INDEXING_DIALOG_AUTO_CLOSE_MS);
      onCleanup(() => clearTimeout(id));
    });

    this.dialogRef
      .keydownEvents()
      .pipe(
        filter((event) => event.key === 'Escape'),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        const run = this.deviceStore.indexRun();
        if (run !== null && run.report !== null) {
          this.close();
        }
      });
  }

  close(): void {
    this.deviceStore.dismissIndexRun();
  }
}
