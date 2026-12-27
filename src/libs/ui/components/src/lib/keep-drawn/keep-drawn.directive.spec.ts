import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeepDrawnDirective } from './keep-drawn.directive';

/** jsdom has no layout, so sizes are reported by hand. */
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly observed = new Set<Element>();
  disconnected = false;

  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }

  observe(element: Element): void {
    this.observed.add(element);
  }

  unobserve(element: Element): void {
    this.observed.delete(element);
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

@Component({
  imports: [ScrollingModule, KeepDrawnDirective],
  template: `
    <cdk-virtual-scroll-viewport [libKeepDrawn]="listing()" itemSize="40">
      <div *cdkVirtualFor="let row of rows">{{ row }}</div>
    </cdk-virtual-scroll-viewport>
  `,
})
class HostComponent {
  readonly listing = signal('/games');
  readonly rows = Array.from({ length: 50 }, (_, index) => index);
}

describe('KeepDrawnDirective', () => {
  let fixture: ComponentFixture<HostComponent>;
  let element: HTMLElement;
  let viewport: CdkVirtualScrollViewport;
  let directive: KeepDrawnDirective;
  let height: number;
  let offset: number;

  async function create(): Promise<void> {
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const debugElement = fixture.debugElement.query(By.directive(KeepDrawnDirective));
    element = debugElement.nativeElement;
    viewport = debugElement.injector.get(CdkVirtualScrollViewport);
    directive = debugElement.injector.get(KeepDrawnDirective);

    Object.defineProperty(element, 'clientHeight', { get: () => height });
    vi.spyOn(viewport, 'measureScrollOffset').mockImplementation(() => offset);
    vi.spyOn(viewport, 'scrollToOffset').mockImplementation(() => undefined);
    vi.spyOn(viewport, 'checkViewportSize');
  }

  function resize(newHeight: number): void {
    height = newHeight;
    const observer = FakeResizeObserver.instances.find((o) => o.observed.has(element));
    observer?.callback([], observer as unknown as ResizeObserver);
  }

  function scroll(newOffset: number): void {
    offset = newOffset;
    element.dispatchEvent(new Event('scroll'));
  }

  function takeOffThePage(): void {
    fixture.nativeElement.remove();
    resize(0);
  }

  function putBack(): void {
    document.body.appendChild(fixture.nativeElement);
    resize(400);
  }

  function show(listing: string): void {
    fixture.componentInstance.listing.set(listing);
    fixture.detectChanges();
  }

  beforeEach(async () => {
    FakeResizeObserver.instances = [];
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    height = 400;
    offset = 0;
    await create();
  });

  afterEach(() => {
    fixture.nativeElement.remove();
    vi.unstubAllGlobals();
  });

  it('measures the list again when its height changes', () => {
    resize(300);

    expect(viewport.checkViewportSize).toHaveBeenCalledTimes(1);
    expect(viewport.scrollToOffset).not.toHaveBeenCalled();
  });

  it('does not measure a list that is off the page', () => {
    takeOffThePage();

    expect(viewport.checkViewportSize).not.toHaveBeenCalled();
  });

  it('is on the page again only once it has been measured there', () => {
    takeOffThePage();
    expect(directive.isOnPage).toBe(false);

    document.body.appendChild(fixture.nativeElement);
    expect(directive.isOnPage).toBe(false);

    resize(400);
    expect(directive.isOnPage).toBe(true);
  });

  it('scrolls back to where the list was left, then measures it', () => {
    scroll(500);
    takeOffThePage();

    putBack();

    expect(viewport.scrollToOffset).toHaveBeenCalledExactlyOnceWith(500);
    expect(vi.mocked(viewport.scrollToOffset).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(viewport.checkViewportSize).mock.invocationCallOrder[0]
    );
  });

  it('does not restore the position to a list that now shows something else', () => {
    scroll(500);
    takeOffThePage();

    show('/music');
    putBack();

    expect(viewport.scrollToOffset).not.toHaveBeenCalled();
    expect(viewport.checkViewportSize).toHaveBeenCalledTimes(1);
  });

  it('restores a position that was kept from one listing to the next without a scroll', () => {
    scroll(500);
    show('/music');
    takeOffThePage();

    putBack();

    expect(viewport.scrollToOffset).toHaveBeenCalledExactlyOnceWith(500);
  });

  it('ignores the scroll position of a list that is off the page', () => {
    scroll(500);
    takeOffThePage();
    scroll(0);

    putBack();

    expect(viewport.scrollToOffset).toHaveBeenCalledExactlyOnceWith(500);
  });

  it('says when it has measured the list', () => {
    const measured = vi.fn();
    directive.measured.subscribe(measured);

    takeOffThePage();
    expect(measured).not.toHaveBeenCalled();

    putBack();
    expect(measured).toHaveBeenCalledTimes(1);
  });

  it('stops watching when destroyed', () => {
    const observer = FakeResizeObserver.instances.find((o) => o.observed.has(element));

    fixture.destroy();

    expect(observer?.disconnected).toBe(true);
  });

  it('counts an attached list as on the page where there is no ResizeObserver', async () => {
    fixture.destroy();
    vi.stubGlobal('ResizeObserver', undefined);

    await create();

    expect(directive.isOnPage).toBe(true);
  });
});
