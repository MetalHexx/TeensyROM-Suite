import { ComponentFixture, DeferBlockState, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { FileItem, FileItemType, StorageType } from '@teensyrom-nx/domain';
import { vi } from 'vitest';

import { IconButtonComponent } from '../icon-button/icon-button.component';
import { TooltipDirective, TooltipPosition } from '../tooltip/tooltip.directive';
import { FileItemComponent } from './file-item.component';

function file(overrides: Partial<FileItem> = {}): FileItem {
  return {
    name: 'Monty on the Run.sid',
    path: '/music/hubbard/Monty on the Run.sid',
    parentPath: '/music/hubbard/',
    size: 1536,
    type: FileItemType.Song,
    isCompatible: true,
    storageType: StorageType.Sd,
    ...overrides,
  } as FileItem;
}

describe('FileItemComponent', () => {
  // A deferred folder button waits for its row to be in view, which jsdom cannot tell: this observer
  // never says so, and `showButton` renders the button by hand.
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

  function render(inputs: Record<string, unknown> = {}) {
    TestBed.configureTestingModule({ providers: [provideNoopAnimations()] });
    const fixture = TestBed.createComponent(FileItemComponent);
    for (const [name, value] of Object.entries({ file: file(), ...inputs })) {
      fixture.componentRef.setInput(name, value);
    }
    fixture.detectChanges();

    const emitted: string[] = [];
    fixture.componentInstance.selectedChange.subscribe(() => emitted.push('selected'));
    fixture.componentInstance.activated.subscribe(() => emitted.push('activated'));
    fixture.componentInstance.folderRequested.subscribe(() => emitted.push('folder'));

    const element = fixture.nativeElement as HTMLElement;
    const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
      element.querySelector<T>(selector);
    return { fixture, emitted, find, row: find('lib-storage-item') as HTMLElement };
  }

  function storageIcon(find: (selector: string) => HTMLElement | null): string {
    return find('.storage-type-icon')?.textContent?.trim() ?? '';
  }

  it('shows the type icon, the name, the size and the storage', () => {
    const { find } = render();

    expect(find('lib-styled-icon mat-icon')?.textContent?.trim()).toBe('music_note');
    expect(find('.icon-label-text')?.textContent?.trim()).toBe('Monty on the Run.sid');
    expect(find('.actions-label')?.textContent?.trim()).toBe('1.5 KB');
    expect(storageIcon(find)).toBe('sd_card');
  });

  it('gives the full name on hover', () => {
    const { find } = render();

    expect(find('.icon-label-text')?.getAttribute('title')).toBe('Monty on the Run.sid');
  });

  it('takes the storage it is given for a file that does not say its own', () => {
    const { find } = render({
      file: file({ storageType: undefined }),
      storageType: StorageType.Usb,
    });

    expect(storageIcon(find)).toBe('usb');
  });

  it("keeps the file's own storage over the one it is given", () => {
    const { find } = render({ storageType: StorageType.Usb });

    expect(storageIcon(find)).toBe('sd_card');
  });

  it('shows a time ahead of the size', () => {
    const { find } = render({ time: '8:02 PM' });

    expect(find('.actions-label')?.textContent?.trim()).toBe('8:02 PM · 1.5 KB');
  });

  it.each([
    ['the file is incompatible', { file: file({ isCompatible: false }) }, true],
    ['the file is compatible', {}, false],
    ['the file does not say', { file: file({ isCompatible: undefined }) }, false],
    ['told it is incompatible', { compatible: false }, true],
    ['told it is compatible', { file: file({ isCompatible: false }), compatible: true }, false],
  ])('marks it incompatible or not when %s', (_case, inputs, marked) => {
    const { find } = render(inputs);

    expect(find('.incompatible-icon') !== null).toBe(marked);
  });

  it('explains the marker in a tooltip to its right', () => {
    const { fixture } = render({ compatible: false });

    const tooltip = fixture.debugElement
      .query(By.css('.incompatible-icon'))
      .injector.get(TooltipDirective);
    expect(tooltip.libTooltip()?.position).toBe(TooltipPosition.Right);
  });

  it('selects on a click and activates on a double-click', () => {
    const { row, emitted } = render();

    row.click();
    row.dispatchEvent(new MouseEvent('dblclick'));

    expect(emitted).toEqual(['selected', 'activated']);
  });

  it('wears the selected style when selected', () => {
    const { row } = render({ selected: true });

    expect(row.classList.contains('selected')).toBe(true);
  });

  it('has no path or folder button in a list that shows one folder', () => {
    const { find } = render();

    expect(find('.file-path')).toBeNull();
    expect(find('button')).toBeNull();
  });

  describe('with its folder shown', () => {
    function folderButton(fixture: ComponentFixture<FileItemComponent>) {
      return fixture.debugElement.query(By.directive(IconButtonComponent));
    }

    it('shows the path after the marker', () => {
      const { find } = render({ showFolder: true, compatible: false });

      const path = find('.file-path') as HTMLElement;
      expect(path.textContent?.trim()).toBe('/music/hubbard/');
      expect(
        find('.incompatible-icon')!.compareDocumentPosition(path) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it('has a button named and tooltipped "Go to containing folder"', () => {
      const { fixture, find } = render({ showFolder: true });

      expect(find('button')?.getAttribute('aria-label')).toBe('Go to containing folder');
      expect(folderButton(fixture).componentInstance.tooltip()?.body).toBe(
        'Go to containing folder'
      );
    });

    it('asks for the folder, and neither selects nor activates, when the button is used', () => {
      const { find, emitted } = render({ showFolder: true });

      const button = find<HTMLButtonElement>('button')!;
      button.click();
      button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

      expect(emitted).toEqual(['folder']);
    });

    it('makes a deferred button only once the row is in view, holding its place', async () => {
      const { fixture, find, emitted } = render({ showFolder: true, deferFolderButton: true });
      expect(find('button')).toBeNull();
      expect(find('.folder-placeholder')).not.toBeNull();

      const [block] = await fixture.getDeferBlocks();
      await block.render(DeferBlockState.Complete);

      expect(find('.folder-placeholder')).toBeNull();
      find<HTMLButtonElement>('button')!.click();
      expect(emitted).toEqual(['folder']);
    });
  });
});
