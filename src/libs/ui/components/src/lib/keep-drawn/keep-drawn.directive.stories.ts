import { ScrollingModule } from '@angular/cdk/scrolling';
import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { moduleMetadata, type Meta, type StoryObj } from '@storybook/angular';
import { KeepDrawnDirective } from './keep-drawn.directive';

/** Takes its content off the page while hidden, as the animated containers do. */
@Component({
  selector: 'lib-keep-drawn-cover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (shown()) {
    <ng-content />
  }`,
})
class KeepDrawnCoverComponent {
  readonly shown = input.required<boolean>();
}

@Component({
  selector: 'lib-keep-drawn-demo',
  imports: [ScrollingModule, KeepDrawnDirective, KeepDrawnCoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" (click)="shown.set(!shown())">
      {{ shown() ? 'Take the list off the page' : 'Put the list back' }}
    </button>
    <lib-keep-drawn-cover [shown]="shown()">
      <cdk-virtual-scroll-viewport libKeepDrawn itemSize="32" style="display: block; height: 240px">
        <div *cdkVirtualFor="let row of rows" style="height: 32px">Row {{ row }}</div>
      </cdk-virtual-scroll-viewport>
    </lib-keep-drawn-cover>
  `,
})
class KeepDrawnDemoComponent {
  readonly shown = signal(true);
  readonly rows = Array.from({ length: 500 }, (_, index) => index + 1);
}

const meta: Meta<KeepDrawnDirective> = {
  title: 'Lists/Keep Drawn',
  component: KeepDrawnDirective,
  decorators: [moduleMetadata({ imports: [KeepDrawnDemoComponent] })],
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '`[libKeepDrawn]` goes on a `cdk-virtual-scroll-viewport`. It measures the list again ' +
          'when it comes back on the page or changes height, and scrolls it back to where it was ' +
          'left unless its value, the name of what the list shows, has changed. `measured` is ' +
          'emitted each time, and `isOnPage` says whether the list can be scrolled. The directive ' +
          'adds no look of its own.',
      },
    },
  },
};

export default meta;
type Story = StoryObj<KeepDrawnDirective>;

/** Scroll the list, take it off the page and put it back: it returns where it was, fully drawn. */
export const Default: Story = {
  render: () => ({
    template: `<lib-keep-drawn-demo />`,
  }),
};
