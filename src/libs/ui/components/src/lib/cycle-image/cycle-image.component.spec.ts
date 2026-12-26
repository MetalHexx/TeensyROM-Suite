import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CycleImageComponent } from './cycle-image.component';
import { ComponentRef } from '@angular/core';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { afterEach, beforeEach, vi } from 'vitest';

describe('CycleImageComponent', () => {
  let component: CycleImageComponent;
  let fixture: ComponentFixture<CycleImageComponent>;
  let componentRef: ComponentRef<CycleImageComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CycleImageComponent, NoopAnimationsModule],
    }).compileComponents();

    fixture = TestBed.createComponent(CycleImageComponent);
    component = fixture.componentInstance;
    componentRef = fixture.componentRef;
  });

  it('should create', () => {
    componentRef.setInput('images', ['image1.png']);
    fixture.detectChanges();
    expect(component).toBeTruthy();
  });

  it('should display current image from array', () => {
    const images = ['image1.png', 'image2.png', 'image3.png'];
    componentRef.setInput('images', images);
    fixture.detectChanges();

    expect(component.currentImage()).toBe('image1.png');
  });

  describe('Cycling', () => {
    const images = ['a.png', 'b.png', 'c.png'];

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should advance on each interval tick and wrap to the first image', () => {
      componentRef.setInput('images', images);
      componentRef.setInput('intervalMs', 1000);
      fixture.detectChanges();

      vi.advanceTimersByTime(1000);
      fixture.detectChanges();
      expect(component.currentIndex()).toBe(1);
      vi.advanceTimersByTime(1000);
      fixture.detectChanges();
      expect(component.currentIndex()).toBe(2);
      vi.advanceTimersByTime(1000);
      fixture.detectChanges();
      expect(component.currentIndex()).toBe(0);
    });

    it('should not reset when a new array holds the same URLs', () => {
      componentRef.setInput('images', images);
      componentRef.setInput('intervalMs', 1000);
      fixture.detectChanges();
      vi.advanceTimersByTime(1000);
      expect(component.currentIndex()).toBe(1);

      componentRef.setInput('images', [...images]);
      fixture.detectChanges();
      expect(component.currentIndex()).toBe(1);
    });

    it('should reset to the first image when the URLs change', () => {
      componentRef.setInput('images', images);
      componentRef.setInput('intervalMs', 1000);
      fixture.detectChanges();
      vi.advanceTimersByTime(1000);
      expect(component.currentIndex()).toBe(1);

      componentRef.setInput('images', ['x.png', 'y.png']);
      fixture.detectChanges();
      expect(component.currentIndex()).toBe(0);
    });

    it('should never advance when there is only one image', () => {
      componentRef.setInput('images', ['single.png']);
      componentRef.setInput('intervalMs', 1000);
      fixture.detectChanges();

      vi.advanceTimersByTime(10000);
      expect(component.currentIndex()).toBe(0);
    });

    it('should handle single image gracefully (no cycling)', () => {
      const images = ['single-image.png'];
      componentRef.setInput('images', images);
      fixture.detectChanges();

      expect(component.currentImage()).toBe('single-image.png');
      expect(component.hasMultipleImages()).toBe(false);

      const initialIndex = component.currentIndex();

      // Wait for what would be an interval - should not cycle
      vi.advanceTimersByTime(10000);
      expect(component.currentIndex()).toBe(initialIndex);
    });
  });

  it('should show placeholder when empty array provided', () => {
    componentRef.setInput('images', []);
    componentRef.setInput('placeholderUrl', '/test-placeholder.jpg');
    fixture.detectChanges();

    expect(component.currentImage()).toBe('/test-placeholder.jpg');
    expect(component.hasMultipleImages()).toBe(false);
  });

  it('should set hasMultipleImages correctly', () => {
    // Single image
    componentRef.setInput('images', ['image1.png']);
    fixture.detectChanges();
    expect(component.hasMultipleImages()).toBe(false);

    // Multiple images
    componentRef.setInput('images', ['image1.png', 'image2.png']);
    fixture.detectChanges();
    expect(component.hasMultipleImages()).toBe(true);

    // Empty array (uses placeholder, so still single image)
    componentRef.setInput('images', []);
    fixture.detectChanges();
    expect(component.hasMultipleImages()).toBe(false);
  });

  it('should apply correct size classes', () => {
    componentRef.setInput('images', ['image1.png']);
    componentRef.setInput('size', 'thumbnail');
    fixture.detectChanges();

    const container = fixture.nativeElement.querySelector('.image-container');
    expect(container?.classList.contains('size-thumbnail')).toBe(true);

    componentRef.setInput('size', 'large');
    fixture.detectChanges();

    expect(container?.classList.contains('size-large')).toBe(true);
    expect(container?.classList.contains('size-thumbnail')).toBe(false);
  });

  it('should enable simple mode for thumbnail and small sizes', () => {
    componentRef.setInput('images', ['image1.png']);

    componentRef.setInput('size', 'thumbnail');
    fixture.detectChanges();
    expect(component.isSimpleMode()).toBe(true);

    componentRef.setInput('size', 'small');
    fixture.detectChanges();
    expect(component.isSimpleMode()).toBe(true);

    componentRef.setInput('size', 'medium');
    fixture.detectChanges();
    expect(component.isSimpleMode()).toBe(false);

    componentRef.setInput('size', 'large');
    fixture.detectChanges();
    expect(component.isSimpleMode()).toBe(false);
  });

  it('should apply custom width and height when provided', () => {
    componentRef.setInput('images', ['image1.png']);
    componentRef.setInput('width', '100px');
    componentRef.setInput('height', '75px');
    fixture.detectChanges();

    const styles = component.customStyles();
    expect(styles).toEqual({ width: '100px', height: '75px' });

    const container = fixture.nativeElement.querySelector('.image-container');
    expect(container?.style.width).toBe('100px');
    expect(container?.style.height).toBe('75px');
  });

  it('should return null for customStyles when no custom dimensions provided', () => {
    componentRef.setInput('images', ['image1.png']);
    fixture.detectChanges();

    const styles = component.customStyles();
    expect(styles).toBeNull();
  });

  it('should apply custom width only', () => {
    componentRef.setInput('images', ['image1.png']);
    componentRef.setInput('width', '200px');
    fixture.detectChanges();

    const styles = component.customStyles();
    expect(styles).toEqual({ width: '200px' });
  });

  it('should apply custom height only', () => {
    componentRef.setInput('images', ['image1.png']);
    componentRef.setInput('height', '150px');
    fixture.detectChanges();

    const styles = component.customStyles();
    expect(styles).toEqual({ height: '150px' });
  });
});
