import { Component, input, output, computed, ChangeDetectionStrategy } from '@angular/core';

import { MatIconModule } from '@angular/material/icon';
import {
  IconButtonComponent,
  StorageItemActionsComponent,
  StorageItemComponent,
  TooltipDirective,
  TooltipPosition,
  type TooltipConfig,
} from '@teensyrom-nx/ui/components';
import { FileItem, getFileIcon, formatFileSize } from '@teensyrom-nx/domain';

@Component({
  selector: 'lib-search-item',
  imports: [
    StorageItemComponent,
    StorageItemActionsComponent,
    IconButtonComponent,
    MatIconModule,
    TooltipDirective,
  ],
  templateUrl: './search-item.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./search-item.component.scss'],
})
export class SearchItemComponent {
  fileItem = input.required<FileItem>();
  selected = input<boolean>(false);
  isPlaying = input<boolean>(false);

  itemSelected = output<FileItem>();
  itemDoubleClick = output<FileItem>();
  /** Emitted by the folder button, to show the folder the result is in. */
  jumpToFolder = output<FileItem>();

  readonly fileIcon = computed(() => getFileIcon(this.fileItem().type));
  readonly formattedSize = computed(() => formatFileSize(this.fileItem().size));
  readonly storageType = computed(() => this.fileItem().storageType);
  readonly isIncompatible = computed(() => this.fileItem().isCompatible === false);

  readonly incompatibleTooltip: TooltipConfig = {
    body: 'File is incompatible with TeensyROM hardware',
    position: TooltipPosition.Right,
  };

  /** The folder button sits at the card's right edge, so its tooltip opens to the left. */
  readonly jumpTooltip: TooltipConfig = {
    body: 'Go to containing folder',
    position: TooltipPosition.Left,
  };

  onItemClick(): void {
    this.itemSelected.emit(this.fileItem());
  }

  onItemDoubleClick(): void {
    this.itemDoubleClick.emit(this.fileItem());
  }

  onJumpToFolder(): void {
    this.jumpToFolder.emit(this.fileItem());
  }
}
