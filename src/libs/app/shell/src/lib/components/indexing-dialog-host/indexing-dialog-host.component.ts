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
 * a finished one. Dismissing the run shows the next queued run in the same dialog, and is what closes
 * the dialog once the queue is empty; the layout owns that. Each run gets its own auto-close timer.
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
      // A run queued behind a result starts running with a clock that stopped when the last one did.
      this.now.set(Date.now());
      const id = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(id));
    });

    // Reads the run itself, not whether it is clean, so a clean result followed by another gets a
    // fresh timer instead of the first one's.
    effect((onCleanup) => {
      if (!isCleanIndexRun(this.deviceStore.indexRun())) {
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
