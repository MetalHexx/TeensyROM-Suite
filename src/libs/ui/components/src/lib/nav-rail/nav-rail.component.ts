import {
  Component,
  computed,
  inject,
  input,
  model,
  output,
  ChangeDetectionStrategy,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { map } from 'rxjs';

import { ScalingCompactCardComponent } from '../scaling-compact-card/scaling-compact-card.component';
import { NavRailItem } from './nav-rail.model';
import { NavRailItemComponent } from './nav-rail-item.component';
import { IconButtonComponent } from '../icon-button/icon-button.component';
import { TooltipConfig, TooltipPosition } from '../tooltip/tooltip.directive';

/** Widths where the rail shows icons only, open or not. The stylesheets hold the same rule. */
const ICONS_ONLY_WIDTHS = '(min-width: 640px) and (max-width: 1279px)';

/**
 * A reusable vertical navigation rail that displays a list of icon+label items, either closed
 * (icons only) or open (icons and labels). Only its button opens and closes it. Wraps its content
 * in a `ScalingCompactCardComponent` for consistent styling and entry animation.
 *
 * The component is decoupled from routing and storage - it emits events when items are clicked
 * or the button is pressed, and the parent handles navigation and remembers the choice.
 *
 * At tablet widths (640px to 1279px) it shows icons only and has no button. Items whose label is
 * not on screen name themselves in a tooltip. At the phone breakpoint (below 640px) swap in
 * `BottomBarComponent` instead, which shares the same item shape (`NavRailItem`/`BottomBarItem`)
 * but renders as a fixed bottom strip more appropriate for touch navigation.
 *
 * @example
 * ```html
 * <lib-nav-rail
 *   [items]="navItems"
 *   [activeRoute]="currentRoute"
 *   [(isOpen)]="menuOpen"
 *   (itemClick)="onNavigate($event)"
 * />
 * ```
 */
@Component({
  selector: 'lib-nav-rail',
  standalone: true,
  imports: [ScalingCompactCardComponent, NavRailItemComponent, IconButtonComponent],
  templateUrl: './nav-rail.component.html',
  styleUrl: './nav-rail.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--nav-rail-collapsed-width]': 'collapsedWidth()',
    '[style.--nav-rail-expanded-width]': 'expandedWidth()',
  },
})
export class NavRailComponent {
  private readonly breakpoints = inject(BreakpointObserver);

  // --- Inputs ---

  /** Navigation items to display in the rail */
  items = input.required<NavRailItem[]>();

  /** Current active route for highlighting the active item */
  activeRoute = input<string>('');

  /** Width of the rail when closed to icons-only (default: `'56px'`). Any valid CSS width value. */
  collapsedWidth = input<string>('56px');

  /** Width of the rail when open to show labels (default: `'200px'`). Any valid CSS width value. */
  expandedWidth = input<string>('200px');

  /** Whether the rail is open (default: `false`). `isOpenChange` reports the button's changes. */
  isOpen = model<boolean>(false);

  // --- Outputs ---

  /** Emitted when a navigation item is clicked */
  itemClick = output<NavRailItem>();

  // --- Derived State ---

  private readonly isIconsOnlyWidth = toSignal(
    this.breakpoints.observe(ICONS_ONLY_WIDTHS).pipe(map((state) => state.matches)),
    { initialValue: this.breakpoints.isMatched(ICONS_ONLY_WIDTHS) }
  );

  /** Whether the items' labels are on screen. */
  readonly areLabelsVisible = computed(() => this.isOpen() && !this.isIconsOnlyWidth());

  /** Name of the button, saying what pressing it does. */
  readonly toggleLabel = computed(() => (this.isOpen() ? 'Close menu' : 'Open menu'));

  readonly toggleTooltip = computed<TooltipConfig>(() => ({
    body: this.toggleLabel(),
    position: TooltipPosition.Right,
  }));

  // --- Methods ---

  /** Opens a closed rail and closes an open one. */
  onToggle(): void {
    this.isOpen.set(!this.isOpen());
  }

  /**
   * Handles click on a navigation item.
   * Emits the clicked item for parent to handle navigation.
   */
  onItemClick(item: NavRailItem): void {
    this.itemClick.emit(item);
  }

  /**
   * Checks if a navigation item is currently active.
   * Uses exact match comparison.
   */
  isActive(item: NavRailItem): boolean {
    return item.route === this.activeRoute();
  }

  /**
   * Generates a unique track identifier for @for loop.
   */
  trackByRoute(index: number, item: NavRailItem): string {
    return item.route;
  }
}
