import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, signal, ChangeDetectionStrategy } from '@angular/core';
import { By } from '@angular/platform-browser';
import { BreakpointObserver, type BreakpointState } from '@angular/cdk/layout';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { NavRailComponent } from './nav-rail.component';
import { NavRailItem } from './nav-rail.model';
import { TooltipDirective } from '../tooltip/tooltip.directive';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';

// Test host component for testing input/output bindings
@Component({
  standalone: true,
  imports: [NavRailComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <lib-nav-rail
      [items]="items()"
      [activeRoute]="activeRoute()"
      [isOpen]="isOpen()"
      (isOpenChange)="onIsOpenChange($event)"
      (itemClick)="onItemClick($event)"
    />
  `,
})
class TestHostComponent {
  items = signal<NavRailItem[]>([]);
  activeRoute = signal<string>('');
  isOpen = signal(false);
  clickedItem: NavRailItem | null = null;
  openChanges: boolean[] = [];

  onItemClick(item: NavRailItem): void {
    this.clickedItem = item;
  }

  /** Feeds the change back, as the app shell does. */
  onIsOpenChange(open: boolean): void {
    this.openChanges.push(open);
    this.isOpen.set(open);
  }
}

describe('NavRailComponent', () => {
  let hostComponent: TestHostComponent;
  let hostFixture: ComponentFixture<TestHostComponent>;
  /** Whether the window is at a width where the rail shows icons only. */
  let iconsOnlyWidth: BehaviorSubject<BreakpointState>;

  const mockItems: NavRailItem[] = [
    { name: 'Home', icon: 'home', route: '/home' },
    { name: 'Settings', icon: 'settings', route: '/settings' },
    { name: 'About', icon: 'info', route: '/about' },
  ];

  const setIconsOnlyWidth = (matches: boolean) =>
    iconsOnlyWidth.next({ matches, breakpoints: {} });

  beforeEach(async () => {
    iconsOnlyWidth = new BehaviorSubject<BreakpointState>({ matches: false, breakpoints: {} });

    await TestBed.configureTestingModule({
      imports: [TestHostComponent, NavRailComponent],
      providers: [
        provideNoopAnimations(),
        {
          provide: BreakpointObserver,
          useValue: {
            observe: () => iconsOnlyWidth,
            isMatched: () => iconsOnlyWidth.value.matches,
          },
        },
      ],
    }).compileComponents();

    hostFixture = TestBed.createComponent(TestHostComponent);
    hostComponent = hostFixture.componentInstance;
  });

  describe('Component Creation', () => {
    it('should create the component', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const navRail = hostFixture.debugElement.query(By.directive(NavRailComponent));
      expect(navRail).toBeTruthy();
    });
  });

  describe('Rendering Items', () => {
    it('should render all navigation items', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      expect(items.length).toBe(3);
    });

    it('should display item icons', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const icons = hostFixture.debugElement.queryAll(By.css('.item-icon'));
      expect(icons.length).toBe(3);
      expect(icons[0].nativeElement.textContent.trim()).toBe('home');
      expect(icons[1].nativeElement.textContent.trim()).toBe('settings');
      expect(icons[2].nativeElement.textContent.trim()).toBe('info');
    });

    it('should display item labels', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const labels = hostFixture.debugElement.queryAll(By.css('.item-label'));
      expect(labels.length).toBe(3);
      expect(labels[0].nativeElement.textContent.trim()).toBe('Home');
      expect(labels[1].nativeElement.textContent.trim()).toBe('Settings');
      expect(labels[2].nativeElement.textContent.trim()).toBe('About');
    });

    it('should render empty list when no items provided', () => {
      hostComponent.items.set([]);
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      expect(items.length).toBe(0);
    });
  });

  describe('Active State', () => {
    it('should apply active class to matching route', () => {
      hostComponent.items.set(mockItems);
      hostComponent.activeRoute.set('/settings');
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      expect(items[0].classes['active']).toBeFalsy();
      expect(items[1].classes['active']).toBeTruthy();
      expect(items[2].classes['active']).toBeFalsy();
    });

    it('should set aria-current on active item', () => {
      hostComponent.items.set(mockItems);
      hostComponent.activeRoute.set('/home');
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      expect(items[0].attributes['aria-current']).toBe('page');
      expect(items[1].attributes['aria-current']).toBeUndefined();
    });

    it('should not apply active class when no route matches', () => {
      hostComponent.items.set(mockItems);
      hostComponent.activeRoute.set('/unknown');
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      items.forEach((item) => {
        expect(item.classes['active']).toBeFalsy();
      });
    });

    it('should update active state when activeRoute changes', () => {
      hostComponent.items.set(mockItems);
      hostComponent.activeRoute.set('/home');
      hostFixture.detectChanges();

      let items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      expect(items[0].classes['active']).toBeTruthy();

      hostComponent.activeRoute.set('/about');
      hostFixture.detectChanges();

      items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      expect(items[0].classes['active']).toBeFalsy();
      expect(items[2].classes['active']).toBeTruthy();
    });
  });

  describe('Item Click', () => {
    it('should emit itemClick when item is clicked', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      items[1].nativeElement.click();

      expect(hostComponent.clickedItem).toEqual(mockItems[1]);
    });

    it('should emit itemClick on Enter key press', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      items[0].triggerEventHandler('keydown.enter', {});

      expect(hostComponent.clickedItem).toEqual(mockItems[0]);
    });

    it('should emit itemClick on Space key press', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      items[2].triggerEventHandler('keydown.space', {});

      expect(hostComponent.clickedItem).toEqual(mockItems[2]);
    });
  });

  describe('Accessibility', () => {
    it('should have navigation role on nav element', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const nav = hostFixture.debugElement.query(By.css('.nav-rail'));
      expect(nav.attributes['role']).toBe('navigation');
    });

    it('should have menubar role on list', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const list = hostFixture.debugElement.query(By.css('.nav-rail__list'));
      expect(list.attributes['role']).toBe('menubar');
    });

    it('should have menuitem role on each item', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      // menuitem role is now on the parent <li> element
      const items = hostFixture.debugElement.queryAll(By.css('[role="menuitem"]'));
      expect(items.length).toBe(3);
    });

    it('should have tabindex on items for keyboard navigation', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const items = hostFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      items.forEach((item) => {
        expect(item.attributes['tabindex']).toBe('0');
      });
    });

    it('should have aria-label on navigation element', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const nav = hostFixture.debugElement.query(By.css('.nav-rail'));
      expect(nav.attributes['aria-label']).toBe('Main navigation');
    });
  });

  describe('Wrapper Component', () => {
    it('should be wrapped in lib-scaling-compact-card', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const wrapper = hostFixture.debugElement.query(By.css('lib-scaling-compact-card'));
      expect(wrapper).toBeTruthy();
    });
  });

  describe('Width Styling', () => {
    it('should apply the expanded class only while open', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();
      const nav = hostFixture.debugElement.query(By.css('.nav-rail'));
      expect(nav.classes['expanded']).toBeFalsy();

      hostComponent.isOpen.set(true);
      hostFixture.detectChanges();
      expect(nav.classes['expanded']).toBeTruthy();

      hostComponent.isOpen.set(false);
      hostFixture.detectChanges();
      expect(nav.classes['expanded']).toBeFalsy();
    });

    it('should set CSS custom properties on host for width values', () => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();

      const navRailDebug = hostFixture.debugElement.query(By.directive(NavRailComponent));
      const hostEl = navRailDebug.nativeElement;

      // Check that CSS custom properties are set via style
      expect(hostEl.style.getPropertyValue('--nav-rail-collapsed-width')).toBe('56px');
      expect(hostEl.style.getPropertyValue('--nav-rail-expanded-width')).toBe('200px');
    });
  });

  describe('Payload Support', () => {
    it('should handle items with payload', () => {
      interface CustomPayload {
        id: number;
        type: string;
      }

      // Create a separate host component for payload testing with proper typing
      @Component({
        standalone: true,
        imports: [NavRailComponent],
        changeDetection: ChangeDetectionStrategy.Eager,
        template: `
          <lib-nav-rail
            [items]="items()"
            [activeRoute]="activeRoute()"
            (itemClick)="onItemClick($event)"
          />
        `,
      })
      class PayloadTestHostComponent {
        items = signal<NavRailItem<CustomPayload>[]>([]);
        activeRoute = signal<string>('');
        clickedItem: NavRailItem<CustomPayload> | null = null;

        onItemClick(item: NavRailItem<CustomPayload>): void {
          this.clickedItem = item;
        }
      }

      const payloadFixture = TestBed.createComponent(PayloadTestHostComponent);
      const payloadComponent = payloadFixture.componentInstance;
      const itemsWithPayload: NavRailItem<CustomPayload>[] = [
        { name: 'Custom', icon: 'star', route: '/custom', payload: { id: 123, type: 'special' } },
      ];

      payloadComponent.items.set(itemsWithPayload);
      payloadFixture.detectChanges();

      const items = payloadFixture.debugElement.queryAll(By.css('.nav-rail-item'));
      items[0].nativeElement.click();

      expect(payloadComponent.clickedItem).toEqual(itemsWithPayload[0]);
      expect(payloadComponent.clickedItem?.payload).toEqual({ id: 123, type: 'special' });
    });
  });

  describe('Menu button', () => {
    let rail: HTMLElement;

    beforeEach(() => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();
      rail = hostFixture.debugElement.query(By.directive(NavRailComponent)).nativeElement;
    });

    const button = () => rail.querySelector('.nav-rail__toggle button') as HTMLButtonElement;
    const icon = () => (button().querySelector('mat-icon') as HTMLElement).textContent?.trim();
    const tooltipText = () =>
      hostFixture.debugElement
        .query(By.css('.nav-rail__toggle button'))
        .injector.get(TooltipDirective)
        .libTooltip()?.body;

    it('offers to open a closed menu', () => {
      expect(button().getAttribute('aria-label')).toBe('Open menu');
      expect(button().getAttribute('aria-expanded')).toBe('false');
      expect(tooltipText()).toBe('Open menu');
      expect(icon()).toBe('keyboard_double_arrow_right');
    });

    it('offers to close a menu it is told is open', () => {
      hostComponent.isOpen.set(true);
      hostFixture.detectChanges();

      expect(button().getAttribute('aria-label')).toBe('Close menu');
      expect(button().getAttribute('aria-expanded')).toBe('true');
      expect(tooltipText()).toBe('Close menu');
      expect(icon()).toBe('keyboard_double_arrow_left');
    });

    it('opens and closes the menu, reporting each change', async () => {
      button().click();
      await hostFixture.whenStable();
      expect(rail.querySelector('.nav-rail')?.classList).toContain('expanded');
      expect(button().getAttribute('aria-label')).toBe('Close menu');

      button().click();
      await hostFixture.whenStable();
      expect(rail.querySelector('.nav-rail')?.classList).not.toContain('expanded');

      expect(hostComponent.openChanges).toEqual([true, false]);
    });

    it.each([false, true])(
      'is the only thing that changes the menu: hovering and items leave open=%s alone',
      async (open) => {
        hostComponent.isOpen.set(open);
        await hostFixture.whenStable();

        // Faked once settled: a redraw still pending on real timers would block the faked ones.
        vi.useFakeTimers();
        rail.dispatchEvent(new MouseEvent('mouseenter'));
        await vi.advanceTimersByTimeAsync(2000);
        rail.dispatchEvent(new MouseEvent('mouseleave'));
        await vi.advanceTimersByTimeAsync(2000);
        vi.useRealTimers();
        (rail.querySelector('.nav-rail-item') as HTMLElement).click();
        await hostFixture.whenStable();

        expect(rail.querySelector('.nav-rail')?.classList.contains('expanded')).toBe(open);
        expect(hostComponent.openChanges).toEqual([]);
      }
    );
  });

  describe('Item tooltips', () => {
    beforeEach(() => {
      hostComponent.items.set(mockItems);
      hostFixture.detectChanges();
    });

    const itemTooltips = () =>
      hostFixture.debugElement
        .queryAll(By.css('.nav-rail-item'))
        .map((item) => item.injector.get(TooltipDirective).libTooltip()?.body);

    const names = ['Home', 'Settings', 'About'];
    const none = [undefined, undefined, undefined];

    it('names each item while the menu is closed', () => {
      expect(itemTooltips()).toEqual(names);
    });

    it('has none while the labels are on screen', () => {
      hostComponent.isOpen.set(true);
      hostFixture.detectChanges();

      expect(itemTooltips()).toEqual(none);
    });

    it('names each item in an open menu at a width that shows icons only', async () => {
      hostComponent.isOpen.set(true);
      await hostFixture.whenStable();

      setIconsOnlyWidth(true);
      await hostFixture.whenStable();
      expect(itemTooltips()).toEqual(names);

      setIconsOnlyWidth(false);
      await hostFixture.whenStable();
      expect(itemTooltips()).toEqual(none);
    });
  });
});
