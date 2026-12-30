import { Component, computed, input, output, ChangeDetectionStrategy } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TooltipConfig, TooltipDirective, TooltipPosition } from '../tooltip/tooltip.directive';
import { NavRailItem } from './nav-rail.model';

/**
 * Individual navigation item within a nav rail.
 * Displays an icon and label with support for collapsed/expanded states.
 *
 * This component is designed to be used within NavRailComponent's @for loop.
 * It receives expansion state from the parent and emits click events for navigation.
 *
 * @example
 * ```html
 * <lib-nav-rail-item
 *   [item]="navItem"
 *   [isExpanded]="isExpanded()"
 *   [isActive]="navItem.route === activeRoute()"
 *   (itemClick)="onNavigate($event)"
 * />
 * ```
 */
@Component({
  selector: 'lib-nav-rail-item',
  standalone: true,
  imports: [MatIconModule, TooltipDirective],
  templateUrl: './nav-rail-item.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './nav-rail-item.component.scss',
})
export class NavRailItemComponent {
  // --- Inputs ---

  /** The navigation item data to display */
  item = input.required<NavRailItem>();

  /** Whether the parent nav rail is currently expanded (default: `false`). When `true`, the item's label renders next to its icon; when `false`, only the icon is shown. */
  isExpanded = input<boolean>(false);

  /** Whether this item represents the currently active route (default: `false`). Controls the item's active/highlighted styling. */
  isActive = input<boolean>(false);

  /** Whether to name the item in a tooltip, for when its label is not on screen (default: `false`). */
  showTooltip = input<boolean>(false);

  // --- Outputs ---

  /** Emitted when the item is clicked or activated via keyboard */
  itemClick = output<NavRailItem>();

  // --- Derived State ---

  readonly tooltip = computed<TooltipConfig | undefined>(() =>
    this.showTooltip() ? { body: this.item().name, position: TooltipPosition.Right } : undefined
  );

  // --- Methods ---

  /**
   * Handles click and keyboard activation.
   * Emits the item for parent to handle navigation.
   */
  onClick(): void {
    this.itemClick.emit(this.item());
  }
}
