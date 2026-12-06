import { Injector } from '@angular/core';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { IndexingDialogHostComponent } from './indexing-dialog-host.component';

/**
 * How long a run must stay in progress before its dialog opens. A refusal for a busy device comes
 * back well inside this, so a refused index never flashes a dialog.
 */
export const INDEXING_DIALOG_OPEN_DELAY_MS = 300;

/**
 * Opens the indexing dialog with the same frame as the transfer modal. `restoreFocus` returns focus
 * to the Index button that started the run; `injector` lets the dev fixtures supply a stub store.
 */
export function openIndexingDialog(
  dialog: MatDialog,
  injector?: Injector
): MatDialogRef<IndexingDialogHostComponent> {
  return dialog.open(IndexingDialogHostComponent, {
    disableClose: true,
    panelClass: 'glassy-dialog',
    backdropClass: 'busy-dialog-backdrop',
    ariaLabelledBy: 'indexing-dialog-title',
    restoreFocus: true,
    autoFocus: 'dialog',
    maxWidth: '95vw',
    injector,
  });
}
