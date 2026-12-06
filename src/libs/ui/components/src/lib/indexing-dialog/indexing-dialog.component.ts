import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
} from '@angular/core';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ActionButtonComponent } from '../action-button/action-button.component';
import { IconLabelComponent } from '../icon-label/icon-label.component';
import { StyledIconComponent } from '../styled-icon/styled-icon.component';
import { INDEXING_DIALOG_HINT, IndexingDialogVm } from './indexing-dialog.models';

/**
 * Presentational dialog for an index run, in every state from running through the Index All
 * result. It renders one {@link IndexingDialogVm} and emits `closeRequested`; the host owns
 * opening, closing, and mapping run state onto the view model. Only the skipped list (or the
 * device groups for Index All) scrolls, so the title, banner, hint, Logs row and Close stay
 * visible at any window height. When Close first appears, focus moves to it.
 */
@Component({
  selector: 'lib-indexing-dialog',
  imports: [MatProgressBarModule, ActionButtonComponent, IconLabelComponent, StyledIconComponent],
  templateUrl: './indexing-dialog.component.html',
  styleUrl: './indexing-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IndexingDialogComponent {
  vm = input.required<IndexingDialogVm>();
  closeRequested = output<void>();

  protected readonly hint = INDEXING_DIALOG_HINT;

  /** The log path split after each separator so it can wrap there, with the filename kept whole. */
  protected readonly logPath = computed(() => {
    const path = this.vm().logFilePath;
    if (!path) return null;
    const segments = path.split(/(?<=[\\/])/);
    const file = segments.pop() ?? '';
    return { segments, file };
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** Deduplicated so focus moves once when Close appears, not on every later view-model update. */
  private readonly showClose = computed(() => this.vm().showClose);

  constructor() {
    effect(() => {
      if (!this.showClose()) return;
      afterNextRender(() => this.focusClose(), { injector: this.injector });
    });
  }

  private focusClose(): void {
    this.host.nativeElement
      .querySelector<HTMLElement>('[data-testid="indexing-dialog-close"] button')
      ?.focus();
  }
}
