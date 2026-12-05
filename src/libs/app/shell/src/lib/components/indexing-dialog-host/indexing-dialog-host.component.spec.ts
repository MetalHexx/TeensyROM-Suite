import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal, WritableSignal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { MatDialogRef } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import { DeviceStore, IndexRun } from '@teensyrom-nx/application';
import { IndexOutcome, IndexSkipKind, StorageType } from '@teensyrom-nx/domain';
import { IndexingDialogComponent } from '@teensyrom-nx/ui/components';
import {
  IndexingDialogHostComponent,
  INDEXING_DIALOG_AUTO_CLOSE_MS,
} from './indexing-dialog-host.component';

const running = (): IndexRun => {
  const targets = [{ deviceId: 'd', deviceName: 'TR', storageTypes: [StorageType.Sd] }];
  const startedAt = Date.now();
  return {
    scope: 'storage',
    targets,
    startingPath: null,
    startedAt,
    finishedAt: null,
    report: null,
    parts: [
      {
        runId: null,
        clientRunId: null,
        local: false,
        status: 'watched',
        keptFinish: null,
        scope: 'storage',
        targets,
        startedAt,
        report: null,
        finishedOrder: null,
      },
    ],
  };
};

const finished = (outcome: IndexOutcome, skipped = 0): IndexRun => ({
  ...running(),
  finishedAt: Date.now(),
  parts: [],
  report: {
    logFilePath: null,
    storages: [
      {
        deviceId: 'd',
        deviceName: 'TR',
        storageType: StorageType.Sd,
        outcome,
        cause: null,
        skipped: Array.from({ length: skipped }, (_, i) => ({
          path: `/f${i}`,
          kind: IndexSkipKind.File,
          reason: 'x',
        })),
      },
    ],
  },
});

describe('IndexingDialogHostComponent', () => {
  let fixture: ComponentFixture<IndexingDialogHostComponent>;
  let indexRun: WritableSignal<IndexRun | null>;
  let dismissIndexRun: ReturnType<typeof vi.fn>;
  let keydown: Subject<KeyboardEvent>;

  const announcement = () => fixture.componentInstance.vm()?.announcement;
  const press = (key: string) => keydown.next({ key } as KeyboardEvent);

  beforeEach(() => {
    vi.useFakeTimers();
    indexRun = signal<IndexRun | null>(running());
    dismissIndexRun = vi.fn();
    keydown = new Subject<KeyboardEvent>();

    TestBed.configureTestingModule({
      imports: [IndexingDialogHostComponent],
      providers: [
        { provide: DeviceStore, useValue: { indexRun, dismissIndexRun } },
        { provide: MatDialogRef, useValue: { keydownEvents: () => keydown } },
      ],
    });
    fixture = TestBed.createComponent(IndexingDialogHostComponent);
    fixture.detectChanges();
  });

  afterEach(() => vi.useRealTimers());

  it('renders the view model for the run, with the live-region text', () => {
    expect(fixture.debugElement.query(By.directive(IndexingDialogComponent))).toBeTruthy();
    expect(announcement()).toBe('Indexing started.');

    indexRun.set(finished(IndexOutcome.IndexedWithSkips, 2));
    fixture.detectChanges();

    expect(announcement()).toBe('Indexing complete. 2 items skipped.');
  });

  it('ticks the elapsed readout every second while running', () => {
    expect(fixture.componentInstance.vm()?.elapsedLabel).toBe('0:00 elapsed');

    vi.advanceTimersByTime(3000);
    fixture.detectChanges();

    expect(fixture.componentInstance.vm()?.elapsedLabel).toBe('0:03 elapsed');
  });

  it('keeps the last view model once the run is dismissed', () => {
    indexRun.set(finished(IndexOutcome.IndexedWithSkips, 1));
    fixture.detectChanges();
    indexRun.set(null);
    fixture.detectChanges();

    expect(announcement()).toBe('Indexing complete. 1 item skipped.');
  });

  it('closes a clean result after the auto-close delay', () => {
    indexRun.set(finished(IndexOutcome.Indexed));
    fixture.detectChanges();

    vi.advanceTimersByTime(INDEXING_DIALOG_AUTO_CLOSE_MS - 1);
    expect(dismissIndexRun).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(dismissIndexRun).toHaveBeenCalledTimes(1);
  });

  it('restarts the auto-close timer when a clean result is followed by another', () => {
    indexRun.set(finished(IndexOutcome.Indexed));
    fixture.detectChanges();
    vi.advanceTimersByTime(INDEXING_DIALOG_AUTO_CLOSE_MS - 500);

    indexRun.set(finished(IndexOutcome.Indexed));
    fixture.detectChanges();
    vi.advanceTimersByTime(INDEXING_DIALOG_AUTO_CLOSE_MS - 1);
    expect(dismissIndexRun).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(dismissIndexRun).toHaveBeenCalledTimes(1);
  });

  it('shows the next queued run in the same dialog and ticks its elapsed readout from its own start', () => {
    indexRun.set(finished(IndexOutcome.Failed));
    fixture.detectChanges();
    vi.advanceTimersByTime(10_000);

    indexRun.set(running());
    fixture.detectChanges();

    expect(announcement()).toBe('Indexing started.');
    expect(fixture.componentInstance.vm()?.elapsedLabel).toBe('0:00 elapsed');
    vi.advanceTimersByTime(2000);
    fixture.detectChanges();
    expect(fixture.componentInstance.vm()?.elapsedLabel).toBe('0:02 elapsed');
  });

  it.each([
    ['skips', () => finished(IndexOutcome.IndexedWithSkips, 2)],
    ['stopped', () => finished(IndexOutcome.Stopped, 10)],
    ['failed', () => finished(IndexOutcome.Failed)],
  ])('sets no timer for a result with %s', (_name, build) => {
    indexRun.set(build());
    fixture.detectChanges();

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(INDEXING_DIALOG_AUTO_CLOSE_MS * 5);
    expect(dismissIndexRun).not.toHaveBeenCalled();
  });

  it('ignores Escape while running', () => {
    press('Escape');

    expect(dismissIndexRun).not.toHaveBeenCalled();
  });

  it('closes on Escape once there is a result, and ignores other keys', () => {
    indexRun.set(finished(IndexOutcome.Stopped, 10));
    fixture.detectChanges();

    press('Enter');
    expect(dismissIndexRun).not.toHaveBeenCalled();

    press('Escape');
    expect(dismissIndexRun).toHaveBeenCalledTimes(1);
  });

  it('dismisses the run when the dialog asks to close', () => {
    indexRun.set(finished(IndexOutcome.Failed));
    fixture.detectChanges();

    fixture.debugElement
      .query(By.directive(IndexingDialogComponent))
      .componentInstance.closeRequested.emit();

    expect(dismissIndexRun).toHaveBeenCalledTimes(1);
  });
});
