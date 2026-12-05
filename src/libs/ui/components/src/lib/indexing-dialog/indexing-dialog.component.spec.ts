import { describe, it, expect, beforeEach } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { IndexingDialogComponent } from './indexing-dialog.component';
import { INDEXING_DIALOG_HINT, IndexingDialogVm } from './indexing-dialog.models';
import * as fixtures from './indexing-dialog.fixtures';

describe('IndexingDialogComponent', () => {
  let fixture: ComponentFixture<IndexingDialogComponent>;
  let root: HTMLElement;

  const render = (vm: IndexingDialogVm): void => {
    fixture.componentRef.setInput('vm', vm);
    fixture.detectChanges();
  };
  const byId = (id: string): HTMLElement | null =>
    root.querySelector<HTMLElement>(`[data-testid="indexing-dialog-${id}"]`);
  const text = (id: string): string => byId(id)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [IndexingDialogComponent],
      providers: [provideNoopAnimations()],
    }).compileComponents();
    fixture = TestBed.createComponent(IndexingDialogComponent);
    root = fixture.nativeElement;
  });

  describe('running', () => {
    it('shows title, subtitle, elapsed time and no Close or result sections', () => {
      render(fixtures.RUNNING);

      expect(text('title')).toBe('Indexing Storage');
      expect(text('subtitle')).toContain('TR-LEFT · SD');
      expect(text('elapsed')).toContain('0:42 elapsed');
      expect(byId('close')).toBeNull();
      expect(byId('banner')).toBeNull();
      expect(byId('hint')).toBeNull();
      expect(byId('logs')).toBeNull();
    });

    it('shows one tile per device for Index All and no subtitle', () => {
      render(fixtures.RUNNING_ALL);

      expect(byId('subtitle')).toBeNull();
      expect(byId('tiles')?.querySelectorAll('.tile').length).toBe(2);
      expect(text('tiles')).toContain('TR-RIGHT');
    });
  });

  describe('results', () => {
    it('renders the banner and elapsed time of a clean completion without a hint or Logs row', () => {
      render(fixtures.COMPLETE);

      expect(text('banner')).toContain('Storage indexed');
      expect(text('elapsed')).toContain('4:27 elapsed');
      expect(byId('hint')).toBeNull();
      expect(byId('logs')).toBeNull();
      expect(byId('close')).not.toBeNull();
    });

    it('lists every skipped item with its detail and kind, plus the hint and the whole log path', () => {
      render(fixtures.STOPPED);

      expect(byId('skipped')?.querySelectorAll('.failure-row').length).toBe(10);
      expect(text('skipped')).toContain('Directory not found (Error 5) · Contents not indexed');
      expect(text('hint')).toBe(INDEXING_DIALOG_HINT);
      expect(text('logs')).toContain('Logs-2026-12-04_01-30-16.txt');
      expect(byId('logs')?.textContent?.replace(/\s+/g, '')).toContain(
        'C:\\Users\\Sam\\.teensyrom\\api\\Assets\\System\\Logs\\Logs-2026-12-04_01-30-16.txt'
      );
    });

    it('renders the device groups with outcomes and "and N more"', () => {
      render(fixtures.STOPPED_ALL);

      const groups = byId('groups');
      expect(groups?.querySelectorAll('section').length).toBe(2);
      expect(text('groups')).toContain('Stopped · 10 skipped');
      expect(text('groups')).toContain('and 7 more');
      expect(byId('skipped')).toBeNull();
    });

    it('renders not-indexed storages with their reasons', () => {
      render(fixtures.FAILED_ALL);

      expect(text('banner')).toContain('2 of 4 storage indexed');
      expect(text('groups')).toContain('Not indexed · Busy with a transfer');
    });

    it('keeps long garbled paths whole', () => {
      render(fixtures.LONG_GARBLED_PATH);

      const longest = Array.from(root.querySelectorAll('.failure-row-name')).map(
        (el) => el.textContent ?? ''
      )[0];
      expect(longest.length).toBe(300);
    });
  });

  describe('Close', () => {
    it('emits closeRequested when clicked', () => {
      render(fixtures.FAILED);
      let emitted = 0;
      fixture.componentInstance.closeRequested.subscribe(() => emitted++);

      byId('close')?.querySelector('button')?.click();

      expect(emitted).toBe(1);
    });

    it('moves focus to Close when a running view model becomes a result', async () => {
      document.body.appendChild(root);
      render(fixtures.RUNNING);
      expect(byId('close')).toBeNull();

      render(fixtures.COMPLETE);
      await fixture.whenStable();

      expect(document.activeElement).toBe(byId('close')?.querySelector('button'));
      root.remove();
    });

    it('does not take focus back on later view model updates', async () => {
      document.body.appendChild(root);
      render(fixtures.COMPLETE);
      await fixture.whenStable();
      const other = document.createElement('button');
      document.body.appendChild(other);
      other.focus();

      render({ ...fixtures.COMPLETE, announcement: 'changed' });
      await fixture.whenStable();

      expect(document.activeElement).toBe(other);
      other.remove();
      root.remove();
    });
  });

  describe('accessibility', () => {
    it('names the single scroll region for each layout', () => {
      render(fixtures.SKIPPED);
      expect(byId('skipped')?.getAttribute('aria-label')).toBe('Skipped items');
      expect(byId('skipped')?.getAttribute('role')).toBe('region');
      expect(byId('skipped')?.getAttribute('tabindex')).toBe('0');

      render(fixtures.SKIPPED_ALL);
      expect(byId('groups')?.getAttribute('aria-label')).toBe('Results by device');
    });

    it('announces the view model announcement in a polite live region', () => {
      render(fixtures.COMPLETE);

      const region = byId('live-region');
      expect(region?.getAttribute('aria-live')).toBe('polite');
      expect(region?.textContent).toBe(fixtures.COMPLETE.announcement);
    });

    it('titles the dialog with a stable heading id', () => {
      render(fixtures.COMPLETE);

      expect(byId('title')?.id).toBe('indexing-dialog-title');
    });
  });
});
