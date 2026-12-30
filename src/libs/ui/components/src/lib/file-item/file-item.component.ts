import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { FileItem, StorageType, formatFileSize, getFileIcon } from '@teensyrom-nx/domain';

import { IconButtonComponent } from '../icon-button/icon-button.component';
import { StorageItemActionsComponent } from '../storage-item/storage-item-actions.component';
import { StorageItemComponent } from '../storage-item/storage-item.component';
import { TooltipConfig, TooltipDirective, TooltipPosition } from '../tooltip/tooltip.directive';

/**
 * A file's row, the same in every list of files: its type icon and name, a marker when the hardware
 * cannot run it, and its size and storage. A list that is not showing one folder, such as search
 * results, also asks for the file's folder path and a button to go there.
 *
 * It wraps `StorageItemComponent`, so a click, tap, Space or Enter selects, and a tap, double-click
 * or Enter activates. The folder button keeps its own clicks, taps and keys.
 *
 * Reach for `lib-file-item` for any row that stands for a file. Use `lib-directory-item` for
 * folders.
 *
 * @example
 * ```html
 * <lib-file-item
 *   [file]="result"
 *   [selected]="isSelected(result)"
 *   [showFolder]="true"
 *   (selectedChange)="select(result)"
 *   (folderRequested)="openFolderOf(result)"
 * ></lib-file-item>
 * ```
 */
@Component({
  selector: 'lib-file-item',
  imports: [
    NgTemplateOutlet,
    MatIconModule,
    IconButtonComponent,
    StorageItemComponent,
    StorageItemActionsComponent,
    TooltipDirective,
  ],
  templateUrl: './file-item.component.html',
  styleUrl: './file-item.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FileItemComponent {
  /** The file the row stands for. */
  file = input.required<FileItem>();
  /** Whether the row is selected. Defaults to `false`. */
  selected = input<boolean>(false);
  /** The storage the file is on, for a file that does not say. */
  storageType = input<StorageType | undefined>();
  /** Whether the hardware can run the file. Unset, the file's own `isCompatible` decides. */
  compatible = input<boolean | undefined>();
  /** Shows the folder's path and the button that asks for that folder. Defaults to `false`. */
  showFolder = input<boolean>(false);
  /** A time to show ahead of the size, such as when the file was played. */
  time = input<string>('');
  /**
   * Makes the folder button only once its row is in view. For a list that draws every row, where a
   * thousand buttons made at once would slow it down. Defaults to `false`.
   */
  deferFolderButton = input<boolean>(false);

  /** A click, tap, Space or Enter on the row. */
  selectedChange = output<void>();
  /** A double-click, tap or Enter on the row. */
  activated = output<void>();
  /** The folder button. */
  folderRequested = output<void>();

  readonly icon = computed(() => getFileIcon(this.file().type));
  readonly details = computed(() =>
    [this.time(), formatFileSize(this.file().size)].filter(Boolean).join(' · ')
  );
  readonly storage = computed(() => this.file().storageType ?? this.storageType());
  readonly isIncompatible = computed(
    () => (this.compatible() ?? this.file().isCompatible) === false
  );

  readonly incompatibleTooltip: TooltipConfig = {
    body: 'File is incompatible with TeensyROM hardware',
    position: TooltipPosition.Right,
  };

  /** The folder button sits at the list's right edge, so its tooltip opens to the left. */
  readonly folderTooltip: TooltipConfig = {
    body: 'Go to containing folder',
    position: TooltipPosition.Left,
  };
}
