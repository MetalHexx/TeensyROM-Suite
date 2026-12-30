import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { StorageItemComponent } from './storage-item.component';
import { StorageItemActionsComponent } from './storage-item-actions.component';
import { Component, ChangeDetectionStrategy } from '@angular/core';

describe('StorageItemComponent', () => {
  let component: StorageItemComponent;
  let fixture: ComponentFixture<StorageItemComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [provideNoopAnimations()],
      imports: [StorageItemComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(StorageItemComponent);
    component = fixture.componentInstance;
  });

  describe('Component Creation', () => {
    it('should create', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test Item');
      fixture.detectChanges();
      expect(component).toBeTruthy();
    });
  });

  describe('Inputs', () => {
    it('should accept icon input', () => {
      fixture.componentRef.setInput('icon', 'music_note');
      fixture.componentRef.setInput('label', 'Test');
      fixture.detectChanges();
      expect(component.icon()).toBe('music_note');
    });

    it('should accept label input', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'My File');
      fixture.detectChanges();
      expect(component.label()).toBe('My File');
    });

    it('should accept optional iconColor input', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('iconColor', 'directory');
      fixture.detectChanges();
      expect(component.iconColor()).toBe('directory');
    });

    it('should default iconColor to "normal"', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.detectChanges();
      expect(component.iconColor()).toBe('normal');
    });

    it('should accept selected input', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('selected', true);
      fixture.detectChanges();
      expect(component.selected()).toBe(true);
    });

    it('should default selected to false', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.detectChanges();
      expect(component.selected()).toBe(false);
    });

    it('should accept active input', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('active', true);
      fixture.detectChanges();
      expect(component.active()).toBe(true);
    });

    it('should default active to false', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.detectChanges();
      expect(component.active()).toBe(false);
    });

    it('should accept disabled input', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      expect(component.disabled()).toBe(true);
    });

    it('should default disabled to false', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.detectChanges();
      expect(component.disabled()).toBe(false);
    });
  });

  describe('CSS Classes', () => {
    it('should apply selected class when selected is true', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('selected', true);
      fixture.detectChanges();
      expect(fixture.nativeElement.classList.contains('selected')).toBe(true);
    });

    it('should not apply selected class when selected is false', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('selected', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.classList.contains('selected')).toBe(false);
    });

    it('should apply active class when active is true', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('active', true);
      fixture.detectChanges();
      expect(fixture.nativeElement.classList.contains('active')).toBe(true);
    });

    it('should not apply active class when active is false', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('active', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.classList.contains('active')).toBe(false);
    });

    it('should apply disabled class when disabled is true', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      expect(fixture.nativeElement.classList.contains('disabled')).toBe(true);
    });

    it('should not apply disabled class when disabled is false', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('disabled', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.classList.contains('disabled')).toBe(false);
    });
  });

  describe('Accessibility', () => {
    it('should have role="button"', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.detectChanges();
      expect(fixture.nativeElement.getAttribute('role')).toBe('button');
    });

    it('should have tabindex="0" when not disabled', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('disabled', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.getAttribute('tabindex')).toBe('0');
    });

    it('should have tabindex="-1" when disabled', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      expect(fixture.nativeElement.getAttribute('tabindex')).toBe('-1');
    });

    it('should have aria-selected="true" when selected', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('selected', true);
      fixture.detectChanges();
      expect(fixture.nativeElement.getAttribute('aria-selected')).toBe('true');
    });

    it('should have aria-selected="false" when not selected', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('selected', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.getAttribute('aria-selected')).toBe('false');
    });

    it('should have aria-disabled="true" when disabled', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      expect(fixture.nativeElement.getAttribute('aria-disabled')).toBe('true');
    });

    it('should not have aria-disabled when not disabled', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.componentRef.setInput('disabled', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.getAttribute('aria-disabled')).toBeNull();
    });
  });

  describe('Event Handling', () => {
    beforeEach(() => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
    });

    it('should emit selectedChange on click', () => {
      fixture.detectChanges();
      let emitted = false;
      component.selectedChange.subscribe(() => {
        emitted = true;
      });

      fixture.nativeElement.click();
      expect(emitted).toBe(true);
    });

    it('should not emit selectedChange on click when disabled', () => {
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      let emitted = false;
      component.selectedChange.subscribe(() => {
        emitted = true;
      });

      fixture.nativeElement.click();
      expect(emitted).toBe(false);
    });

    it('should emit activated on double-click', () => {
      fixture.detectChanges();
      let emitted = false;
      component.activated.subscribe(() => {
        emitted = true;
      });

      fixture.nativeElement.dispatchEvent(new MouseEvent('dblclick'));
      expect(emitted).toBe(true);
    });

    it('should not emit activated on double-click when disabled', () => {
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      let emitted = false;
      component.activated.subscribe(() => {
        emitted = true;
      });

      fixture.nativeElement.dispatchEvent(new MouseEvent('dblclick'));
      expect(emitted).toBe(false);
    });

    it('should emit activated on Enter key press', () => {
      fixture.detectChanges();
      let emitted = false;
      component.activated.subscribe(() => {
        emitted = true;
      });

      const event = new KeyboardEvent('keydown', { key: 'Enter' });
      fixture.nativeElement.dispatchEvent(event);
      expect(emitted).toBe(true);
    });

    it('should not emit activated on Enter key when disabled', () => {
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      let emitted = false;
      component.activated.subscribe(() => {
        emitted = true;
      });

      const event = new KeyboardEvent('keydown', { key: 'Enter' });
      fixture.nativeElement.dispatchEvent(event);
      expect(emitted).toBe(false);
    });

    it('should emit selectedChange on Space key press', () => {
      fixture.detectChanges();
      let emitted = false;
      component.selectedChange.subscribe(() => {
        emitted = true;
      });

      const event = new KeyboardEvent('keydown', { key: ' ' });
      fixture.nativeElement.dispatchEvent(event);
      expect(emitted).toBe(true);
    });

    it('should not emit selectedChange on Space key when disabled', () => {
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      let emitted = false;
      component.selectedChange.subscribe(() => {
        emitted = true;
      });

      const event = new KeyboardEvent('keydown', { key: ' ' });
      fixture.nativeElement.dispatchEvent(event);
      expect(emitted).toBe(false);
    });

    it('should emit activated on single tap (small movement)', () => {
      fixture.detectChanges();
      let emitted = false;
      component.activated.subscribe(() => {
        emitted = true;
      });

      // Simulate touchstart at position (100, 100)
      const touchStart = new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [{ clientX: 100, clientY: 100 } as Touch],
      });
      fixture.nativeElement.dispatchEvent(touchStart);

      // Simulate touchend at position (105, 105) - only 5px movement
      const touchEnd = new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [{ clientX: 105, clientY: 105 } as Touch],
      });
      fixture.nativeElement.dispatchEvent(touchEnd);

      expect(emitted).toBe(true);
    });

    it('should not emit activated on swipe (large movement)', () => {
      fixture.detectChanges();
      let emitted = false;
      component.activated.subscribe(() => {
        emitted = true;
      });

      // Simulate touchstart at position (100, 100)
      const touchStart = new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [{ clientX: 100, clientY: 100 } as Touch],
      });
      fixture.nativeElement.dispatchEvent(touchStart);

      // Simulate touchend at position (150, 100) - 50px movement (horizontal swipe)
      const touchEnd = new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [{ clientX: 150, clientY: 100 } as Touch],
      });
      fixture.nativeElement.dispatchEvent(touchEnd);

      expect(emitted).toBe(false);
    });

    it('should not emit activated on tap when disabled', () => {
      fixture.componentRef.setInput('disabled', true);
      fixture.detectChanges();
      let emitted = false;
      component.activated.subscribe(() => {
        emitted = true;
      });

      const touchStart = new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [{ clientX: 100, clientY: 100 } as Touch],
      });
      fixture.nativeElement.dispatchEvent(touchStart);

      const touchEnd = new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [{ clientX: 100, clientY: 100 } as Touch],
      });
      fixture.nativeElement.dispatchEvent(touchEnd);

      expect(emitted).toBe(false);
    });

    it('selects and then activates on a tap, once each though a click follows', () => {
      fixture.detectChanges();
      const emitted: string[] = [];
      component.selectedChange.subscribe(() => emitted.push('selected'));
      component.activated.subscribe(() => emitted.push('activated'));

      const touchStart = new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [{ clientX: 100, clientY: 100 } as Touch],
      });
      fixture.nativeElement.dispatchEvent(touchStart);

      const touchEnd = new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [{ clientX: 100, clientY: 100 } as Touch],
      });
      fixture.nativeElement.dispatchEvent(touchEnd);

      fixture.nativeElement.click();
      expect(emitted).toEqual(['selected', 'activated']);
    });
  });

  describe('a mouse after a tap', () => {
    it('is answered at the first click', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'Test');
      fixture.detectChanges();
      const touches = [{ clientX: 100, clientY: 100 } as Touch];
      const row = fixture.nativeElement as HTMLElement;
      row.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches }));
      // A browser follows a tap whose default is prevented with no click of its own.
      row.dispatchEvent(
        new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: touches })
      );
      let selected = 0;
      component.selectedChange.subscribe(() => selected++);

      row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      row.click();

      expect(selected).toBe(1);
    });
  });

  describe('Template Rendering', () => {
    it('should render label text', () => {
      fixture.componentRef.setInput('icon', 'folder');
      fixture.componentRef.setInput('label', 'My File Name');
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('My File Name');
    });
  });
});

describe('Content Projection', () => {
  @Component({
    template: `
      <lib-storage-item icon="music_note" label="Test Song">
        <lib-storage-item-actions label="1.5 KB">
          <button class="test-button">Play</button>
        </lib-storage-item-actions>
      </lib-storage-item>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [StorageItemComponent, StorageItemActionsComponent],
  })
  class TestHostComponent {}

  @Component({
    template: `
      <lib-storage-item icon="music_note" label="Test Song">
        <span storageItemIncompatibleIcon class="test-icon">⚠️</span>
      </lib-storage-item>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [StorageItemComponent],
  })
  class TestIconProjectionComponent {}

  it('should project lib-storage-item-actions content', async () => {
    const hostFixture = TestBed.createComponent(TestHostComponent);
    hostFixture.detectChanges();

    const button = hostFixture.nativeElement.querySelector('.test-button');
    expect(button).toBeTruthy();
    expect(button.textContent).toContain('Play');
  });

  it('should render lib-storage-item-actions label', async () => {
    const hostFixture = TestBed.createComponent(TestHostComponent);
    hostFixture.detectChanges();

    expect(hostFixture.nativeElement.textContent).toContain('1.5 KB');
  });

  it('should project incompatible icon content when provided', async () => {
    const hostFixture = TestBed.createComponent(TestIconProjectionComponent);
    hostFixture.detectChanges();

    const icon = hostFixture.nativeElement.querySelector('[storageItemIncompatibleIcon]');
    expect(icon).toBeTruthy();
    expect(icon.classList.contains('test-icon')).toBe(true);
    expect(icon.textContent).toContain('⚠️');
  });

  it('should position incompatible icon after label', async () => {
    const hostFixture = TestBed.createComponent(TestIconProjectionComponent);
    hostFixture.detectChanges();

    const labelArea = hostFixture.nativeElement.querySelector('.storage-item-label-area');
    expect(labelArea).toBeTruthy();
    
    const icon = labelArea.querySelector('[storageItemIncompatibleIcon]');
    expect(icon).toBeTruthy();
  });
});

describe('Row controls', () => {
  @Component({
    template: `
      <lib-storage-item
        icon="music_note"
        label="Test Song"
        (selectedChange)="selected = selected + 1"
        (activated)="activated = activated + 1"
      >
        <span storageItemAfterLabel class="row-text">/music</span>
        <lib-storage-item-actions>
          <button type="button" (click)="pressed = pressed + 1"><span class="icon">x</span></button>
        </lib-storage-item-actions>
      </lib-storage-item>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [StorageItemComponent, StorageItemActionsComponent],
  })
  class RowWithButtonComponent {
    selected = 0;
    activated = 0;
    pressed = 0;
  }

  function render() {
    const fixture = TestBed.createComponent(RowWithButtonComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    return {
      host: fixture.componentInstance,
      // The button's own child: where a real click or tap on the icon lands.
      icon: element.querySelector('button .icon') as HTMLElement,
      button: element.querySelector('button') as HTMLElement,
      text: element.querySelector('.row-text') as HTMLElement,
    };
  }

  function tap(target: HTMLElement): TouchEvent {
    const touches = [{ clientX: 100, clientY: 100 } as Touch];
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches }));
    const end = new TouchEvent('touchend', {
      bubbles: true,
      cancelable: true,
      changedTouches: touches,
    });
    target.dispatchEvent(end);
    return end;
  }

  function keydown(target: HTMLElement, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  it('gives a click on its button to the button alone', () => {
    const { host, icon } = render();

    icon.click();

    expect(host.pressed).toBe(1);
    expect(host.selected).toBe(0);
  });

  it('does not activate for a double-click on its button', () => {
    const { host, icon } = render();

    icon.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    expect(host.activated).toBe(0);
  });

  it('leaves a tap on its button to the browser, so that the button is clicked', () => {
    const { host, icon } = render();

    const end = tap(icon);

    expect(end.defaultPrevented).toBe(false);
    expect(host.activated).toBe(0);
  });

  it.each(['Enter', ' '])('leaves the "%s" key on its button to the button', (key) => {
    const { host, button } = render();

    const event = keydown(button, key);

    expect(event.defaultPrevented).toBe(false);
    expect(host.activated).toBe(0);
    expect(host.selected).toBe(0);
  });

  it('still answers clicks, taps and keys elsewhere on the row', () => {
    const { host, text } = render();

    text.click();
    text.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    keydown(text, 'Enter');
    keydown(text, ' ');
    const end = tap(text);

    expect(end.defaultPrevented).toBe(true);
    // Enter selects too, as the double-click and tap that also activate do.
    expect(host.selected).toBe(4);
    expect(host.activated).toBe(3);
  });
});

