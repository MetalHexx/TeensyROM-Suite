import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { DestroyRef, Directive, ElementRef, OnChanges, inject, input, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

/**
 * Keeps a virtual-scroll list drawn when it is taken off the page and put back, or changes height.
 *
 * A CDK viewport measures its height when it is created and when the window is resized, and draws
 * rows for that height and the current scroll position. An animated container takes its content off
 * the page once it has scaled or slid away. A list measured then records no height and draws too few
 * rows from then on, and a list put back is scrolled to the top with nothing telling it, so the rows
 * drawn are still those of the old position.
 *
 * This directive watches the viewport's size. Back on the page, the list is scrolled to where it was
 * left, unless it now shows something else, and measured again. A change of height alone, which the
 * viewport does not notice either, also measures it again.
 *
 * @example
 * ```html
 * <cdk-virtual-scroll-viewport [libKeepDrawn]="folderPath()" [itemSize]="40">
 * ```
 */
@Directive({
  selector: 'cdk-virtual-scroll-viewport[libKeepDrawn]',
  exportAs: 'libKeepDrawn',
})
export class KeepDrawnDirective implements OnChanges {
  /**
   * Names what the list shows, such as a folder's path. The scroll position is only restored to a
   * list that still shows the same thing. A list that only ever shows one thing can leave it empty.
   */
  readonly listing = input('', { alias: 'libKeepDrawn' });

  /** Emitted each time the list has been measured on the page. */
  readonly measured = output<void>();

  /** The list this directive keeps drawn. */
  private readonly viewport = inject(CdkVirtualScrollViewport);

  /** The list's own element, whose size says whether it is on the page. */
  private readonly element: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** The scroll position last seen on the page, and what the list showed then. */
  private left: { listing: string; offset: number } | null = null;

  /** Whether the list was last seen without a height, as it is off the page. */
  private away = false;

  /** Whether the list is on the page and measured there, so that it can be scrolled. */
  get isOnPage(): boolean {
    return this.element.isConnected && !this.away;
  }

  /** Follows the list's scroll position and size for as long as it lives. */
  constructor() {
    this.viewport
      .elementScrolled()
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.rememberPosition());

    // Missing in some test environments.
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => this.onResize());
      observer.observe(this.element);
      inject(DestroyRef).onDestroy(() => observer.disconnect());
    }
  }

  /** A list that now shows something else can keep its position, and so never scroll. */
  ngOnChanges(): void {
    this.rememberPosition();
  }

  /** Records where the list is scrolled to, while it can still be asked. */
  private rememberPosition(): void {
    if (!this.isOnPage) return;

    this.left = { listing: this.listing(), offset: this.viewport.measureScrollOffset() };
  }

  /** Puts a returned list back where it was, then has it measure its new height. */
  private onResize(): void {
    // Off the page, or hidden. Measuring now would record that.
    if (this.element.clientHeight === 0) {
      this.away = true;
      return;
    }

    if (this.away) {
      this.away = false;
      if (this.left?.listing === this.listing()) {
        this.viewport.scrollToOffset(this.left.offset);
      }
    }

    this.viewport.checkViewportSize();
    this.measured.emit();
  }
}
