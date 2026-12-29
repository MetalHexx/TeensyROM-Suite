import type { Meta, StoryObj } from '@storybook/angular';
import { NavRailComponent } from './nav-rail.component';
import { NavRailItem } from './nav-rail.model';

const items: NavRailItem[] = [
  { name: 'Home', icon: 'home', route: '/home' },
  { name: 'Browse', icon: 'search', route: '/browse' },
  { name: 'Favorites', icon: 'star', route: '/favorites' },
  { name: 'Settings', icon: 'settings', route: '/settings' },
];

const meta: Meta<NavRailComponent> = {
  title: 'Layout/Nav Rail',
  component: NavRailComponent,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'Vertical navigation rail for tablet/desktop widths, closed (icons only) or open ' +
          '(icons and labels). Only its button opens and closes it: it takes `isOpen` and ' +
          'reports changes through `isOpenChange`, leaving the parent to remember the choice. ' +
          'Renders a list of `NavRailItemComponent` entries wrapped in a ' +
          '`ScalingCompactCardComponent`. At tablet widths it shows icons only and has no ' +
          'button; an item whose label is hidden names itself in a tooltip. At the phone ' +
          'breakpoint (below 640px) swap in `BottomBarComponent` instead; both share the same ' +
          'item shape (`NavRailItem`/`BottomBarItem`).',
      },
    },
  },
};

export default meta;
type Story = StoryObj<NavRailComponent>;

export const Default: Story = {
  args: {
    items,
    activeRoute: '/home',
    collapsedWidth: '56px',
    expandedWidth: '200px',
    isOpen: false,
  },
};
