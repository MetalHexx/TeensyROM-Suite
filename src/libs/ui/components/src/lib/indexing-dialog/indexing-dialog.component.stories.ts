import { componentWrapperDecorator } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import { IndexingDialogComponent } from './indexing-dialog.component';
import * as fixtures from './indexing-dialog.fixtures';

const meta: Meta<IndexingDialogComponent> = {
  title: 'Overlay & Interaction/Indexing Dialog',
  component: IndexingDialogComponent,
  tags: ['autodocs'],
  decorators: [
    componentWrapperDecorator(
      (story) =>
        `<div style="padding: var(--spacing-2xl); background: var(--mat-sys-surface); color: var(--mat-sys-on-surface)"><div class="glassy-dialog"><div class="mat-mdc-dialog-container"><div class="mat-mdc-dialog-surface mdc-dialog__surface">${story}</div></div></div></div>`
    ),
  ],
  globals: { theme: 'dark' },
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          '`lib-indexing-dialog` renders one view model for an index run in every state: running, ' +
          'complete, complete with skipped items, stopped and failed, for a single storage and for ' +
          'Index All. It is presentational: it emits `closeRequested` and the host owns the rest. ' +
          'Only the skipped list (or the device groups) scrolls; the title, banner, hint, Logs row ' +
          'and Close stay visible. The stories sit inside a faked global dialog frame in the dark ' +
          'theme the dialog is designed for.',
      },
    },
  },
};

export default meta;
type Story = StoryObj<IndexingDialogComponent>;

/** Single storage, running: indeterminate bar, elapsed time, no Close. */
export const Running: Story = { args: { vm: fixtures.RUNNING } };

/** Index All, running: one tile per device. */
export const RunningAll: Story = { args: { vm: fixtures.RUNNING_ALL } };

/** Single storage indexed cleanly. */
export const Complete: Story = { args: { vm: fixtures.COMPLETE } };

/** Index All indexed cleanly. */
export const CompleteAll: Story = { args: { vm: fixtures.COMPLETE_ALL } };

/** Indexed, with a few skipped items, the hint and the Logs row. */
export const Skipped: Story = { args: { vm: fixtures.SKIPPED } };

/** Index All indexed, with skipped items under their storage. */
export const SkippedAll: Story = { args: { vm: fixtures.SKIPPED_ALL } };

/** Stopped after too many skipped items; the storage is not indexed. */
export const Stopped: Story = { args: { vm: fixtures.STOPPED } };

/** Index All where one storage stopped; "and 7 more" closes its list. */
export const StoppedAll: Story = { args: { vm: fixtures.STOPPED_ALL } };

/** The run failed outright. */
export const Failed: Story = { args: { vm: fixtures.FAILED } };

/** Index All where some storages were not indexed. */
export const FailedAll: Story = { args: { vm: fixtures.FAILED_ALL } };

/** Index All where nothing was indexed. */
export const AllNothingIndexed: Story = { args: { vm: fixtures.ALL_NOTHING_INDEXED } };

/** Five devices: tiles fill the row and wrap. */
export const FourDevicesWrapping: Story = { args: { vm: fixtures.FOUR_DEVICES_WRAPPING } };

/** A 300-character garbled path wraps and is never truncated. */
export const LongGarbledPath: Story = { args: { vm: fixtures.LONG_GARBLED_PATH } };
