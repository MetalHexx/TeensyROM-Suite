import { applicationConfig, type Preview } from '@storybook/angular';
import { provideZoneChangeDetection } from '@angular/core';
import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { provideAnimations } from '@angular/platform-browser/animations';
import { withThemeByClassName } from '@storybook/addon-themes';
import { setCompodocJson } from '@storybook/addon-docs/angular';
import docJson from '../documentation.json';

// Compodoc emits documentation.json into this library during the storybook
// build (`compodoc: true` in project.json); publishing it on the global is
// what feeds component/input JSDoc into autodocs argTypes.
setCompodocJson(docJson);

// The global stylesheet is loaded via the `styles` build option in
// project.json rather than imported here: this framework's webpack builder
// only pipes component-scoped styleUrls through the style-loader chain,
// not side-effecting imports from preview config.
const preview: Preview = {
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
  },
};

export const decorators = [
  applicationConfig({
    providers: [
      provideZoneChangeDetection({ eventCoalescing: true }),
      provideAnimations(),
      { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
    ],
  }),
  withThemeByClassName({
    themes: { light: '', dark: 'dark-mode' },
    defaultTheme: 'light',
  }),
];

export default preview;
