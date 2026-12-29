import { DeferBlockState } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { vi } from 'vitest';
import { renderPlayerComponent } from '../../../../../../testing/render-player-component';
import { createTestFileItem } from '@teensyrom-nx/testing/fixtures';
import { FileItemType } from '@teensyrom-nx/domain';
import {
  IconButtonComponent,
  StorageItemActionsComponent,
  StorageItemComponent,
  TooltipDirective,
  TooltipPosition,
} from '@teensyrom-nx/ui/components';
import { SearchItemComponent } from './search-item.component';

describe('SearchItemComponent', () => {
  // The folder button waits for its row to be in view, which jsdom cannot tell: this observer never
  // says so, and `showButton` renders the button by hand.
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function showButton(fixture: ReturnType<typeof render>['fixture']): Promise<void> {
    const [block] = await fixture.getDeferBlocks();
    await block.render(DeferBlockState.Complete);
  }

  function render(inputs: Record<string, unknown>) {
    // The selected class (a @HostBinding on StorageItemComponent) and the tooltip (a directive
    // that must actually be attached) are facts only the real children can produce.
    return renderPlayerComponent(SearchItemComponent, {
      inputs,
      realChildren: [
        StorageItemComponent,
        StorageItemActionsComponent,
        IconButtonComponent,
        TooltipDirective,
      ],
    });
  }

  it('creates the component', () => {
    const { component } = render({ fileItem: createTestFileItem({ type: FileItemType.Unknown }) });
    expect(component).toBeTruthy();
  });

  it('maps Unknown to the insert_drive_file icon', () => {
    const { component } = render({ fileItem: createTestFileItem({ type: FileItemType.Unknown }) });
    expect(component.fileIcon()).toBe('insert_drive_file');
  });

  it('maps Song to the music_note icon', () => {
    const { component } = render({ fileItem: createTestFileItem({ type: FileItemType.Song }) });
    expect(component.fileIcon()).toBe('music_note');
  });

  it('maps Game to the sports_esports icon', () => {
    const { component } = render({ fileItem: createTestFileItem({ type: FileItemType.Game }) });
    expect(component.fileIcon()).toBe('sports_esports');
  });

  it('maps Image to the image icon', () => {
    const { component } = render({ fileItem: createTestFileItem({ type: FileItemType.Image }) });
    expect(component.fileIcon()).toBe('image');
  });

  it('maps Hex to the code icon', () => {
    const { component } = render({ fileItem: createTestFileItem({ type: FileItemType.Hex }) });
    expect(component.fileIcon()).toBe('code');
  });

  it('formats 0 bytes as "0 B"', () => {
    const { component } = render({ fileItem: createTestFileItem({ size: 0 }) });
    expect(component.formattedSize()).toBe('0 B');
  });

  it('formats sub-KB sizes with a B suffix', () => {
    const { component } = render({ fileItem: createTestFileItem({ size: 512 }) });
    expect(component.formattedSize()).toBe('512.0 B');
  });

  it('formats KB-range sizes with a KB suffix', () => {
    const { component } = render({ fileItem: createTestFileItem({ size: 1536 }) });
    expect(component.formattedSize()).toBe('1.5 KB');
  });

  it('formats MB-range sizes with an MB suffix', () => {
    const { component } = render({ fileItem: createTestFileItem({ size: 2359296 }) });
    expect(component.formattedSize()).toBe('2.3 MB');
  });

  it('formats GB-range sizes with a GB suffix', () => {
    const { component } = render({ fileItem: createTestFileItem({ size: 3221225472 }) });
    expect(component.formattedSize()).toBe('3.0 GB');
  });

  it('emits itemSelected with the file on click', () => {
    const file = createTestFileItem({ type: FileItemType.Song });
    const { component, fixture } = render({ fileItem: file });

    let emitted: unknown;
    component.itemSelected.subscribe((item) => (emitted = item));
    fixture.nativeElement.querySelector('lib-storage-item').click();

    expect(emitted).toEqual(file);
  });

  it('emits itemDoubleClick with the file on double-click', () => {
    const file = createTestFileItem({ type: FileItemType.Game });
    const { component, fixture } = render({ fileItem: file });

    let emitted: unknown;
    component.itemDoubleClick.subscribe((item) => (emitted = item));
    fixture.nativeElement
      .querySelector('lib-storage-item')
      .dispatchEvent(new MouseEvent('dblclick'));

    expect(emitted).toEqual(file);
  });

  it('applies the selected class when selected is true', () => {
    const { fixture } = render({ fileItem: createTestFileItem(), selected: true });
    const item = fixture.nativeElement.querySelector('lib-storage-item');
    expect(item.classList.contains('selected')).toBe(true);
  });

  it('omits the selected class when selected is false', () => {
    const { fixture } = render({ fileItem: createTestFileItem(), selected: false });
    const item = fixture.nativeElement.querySelector('lib-storage-item');
    expect(item.classList.contains('selected')).toBe(false);
  });

  it('renders the file name', () => {
    const file = createTestFileItem({ name: 'test-file.sid' });
    const { fixture } = render({ fileItem: file });
    expect(fixture.nativeElement.textContent).toContain('test-file');
  });

  describe('containing folder', () => {
    const file = () => createTestFileItem({ parentPath: '/music/hubbard/' });

    function folderButton(fixture: ReturnType<typeof render>['fixture']) {
      return fixture.debugElement.query(By.directive(IconButtonComponent));
    }

    it("shows the folder's path beside the name", () => {
      const { fixture } = render({ fileItem: file() });
      expect(fixture.nativeElement.querySelector('.result-path').textContent.trim()).toBe(
        '/music/hubbard/'
      );
    });

    it('makes its button only once the row is in view, holding its place until then', async () => {
      const { fixture } = render({ fileItem: file() });
      expect(folderButton(fixture)).toBeNull();
      expect(fixture.nativeElement.querySelector('.jump-placeholder')).toBeTruthy();

      await showButton(fixture);

      expect(folderButton(fixture)).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.jump-placeholder')).toBeNull();
    });

    it('has a button named and tooltipped "Go to containing folder"', async () => {
      const { fixture } = render({ fileItem: file() });
      await showButton(fixture);
      const button = folderButton(fixture);

      expect(button.nativeElement.querySelector('button').getAttribute('aria-label')).toBe(
        'Go to containing folder'
      );
      expect(button.componentInstance.tooltip()?.body).toBe('Go to containing folder');
    });

    it('asks for the folder, and neither selects nor launches, when the button is used', async () => {
      const result = file();
      const { component, fixture } = render({ fileItem: result });
      await showButton(fixture);
      const emitted: unknown[] = [];
      const other = vi.fn();
      component.jumpToFolder.subscribe((item) => emitted.push(item));
      component.itemSelected.subscribe(other);
      component.itemDoubleClick.subscribe(other);

      const button: HTMLButtonElement = folderButton(fixture).nativeElement.querySelector('button');
      button.click();
      button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

      expect(emitted).toEqual([result]);
      expect(other).not.toHaveBeenCalled();
    });

    it('puts the incompatibility icon ahead of the path', () => {
      const { fixture } = render({ fileItem: createTestFileItem({ isCompatible: false }) });
      const icon = fixture.nativeElement.querySelector('.incompatible-icon');
      const path = fixture.nativeElement.querySelector('.result-path');

      expect(icon.compareDocumentPosition(path) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  describe('incompatibility indicator', () => {
    it('shows the icon for an incompatible file', () => {
      const { fixture } = render({ fileItem: createTestFileItem({ isCompatible: false }) });
      expect(fixture.nativeElement.querySelector('.incompatible-icon')).toBeTruthy();
    });

    it('hides the icon for a compatible file', () => {
      const { fixture } = render({ fileItem: createTestFileItem({ isCompatible: true }) });
      expect(fixture.nativeElement.querySelector('.incompatible-icon')).toBeNull();
    });

    it('hides the icon when isCompatible is undefined', () => {
      const { fixture } = render({
        fileItem: createTestFileItem({ isCompatible: undefined }),
      });
      expect(fixture.nativeElement.querySelector('.incompatible-icon')).toBeNull();
    });

    it('applies the tooltip directive to the icon', () => {
      const { fixture } = render({ fileItem: createTestFileItem({ isCompatible: false }) });
      const iconElement = fixture.debugElement.query(By.css('.incompatible-icon'));
      expect(iconElement.injector.get(TooltipDirective, null)).toBeTruthy();
    });

    it('sets the tooltip position to Right', () => {
      const { fixture } = render({ fileItem: createTestFileItem({ isCompatible: false }) });
      const iconElement = fixture.debugElement.query(By.css('.incompatible-icon'));
      const tooltip = iconElement.injector.get(TooltipDirective);
      expect(tooltip.libTooltip()?.position).toBe(TooltipPosition.Right);
    });
  });
});
