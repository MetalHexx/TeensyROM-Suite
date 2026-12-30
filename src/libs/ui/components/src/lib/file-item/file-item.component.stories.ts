import type { Meta, StoryObj } from '@storybook/angular';
import { FileItem, FileItemType, StorageType } from '@teensyrom-nx/domain';

import { FileItemComponent } from './file-item.component';

const file = {
  name: 'Monty on the Run.sid',
  path: '/MUSICIANS/H/Hubbard_Rob/Monty on the Run.sid',
  parentPath: '/MUSICIANS/H/Hubbard_Rob/',
  size: 7413,
  type: FileItemType.Song,
  isCompatible: true,
  storageType: StorageType.Sd,
} as FileItem;

const meta: Meta<FileItemComponent> = {
  title: 'Navigation & Data/File Item',
  component: FileItemComponent,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          "A file's row, the same in every list of files: type icon, name, incompatibility " +
          'marker, size and storage. Set `showFolder` in a list that is not showing one folder, ' +
          'such as search results or play history, for the folder path and the button that ' +
          'goes there. Wraps `StorageItemComponent`; use `DirectoryItemComponent` for folders.',
      },
    },
  },
};

export default meta;
type Story = StoryObj<FileItemComponent>;

export const InAFolder: Story = {
  args: { file, selected: false },
};

export const Selected: Story = {
  args: { file, selected: true },
};

export const SearchResult: Story = {
  args: { file, showFolder: true },
};

export const PlayHistory: Story = {
  args: { file, showFolder: true, time: '8:02 PM' },
};

export const Incompatible: Story = {
  args: { file: { ...file, isCompatible: false } },
};
