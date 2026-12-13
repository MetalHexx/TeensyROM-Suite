import pluginCypress from 'eslint-plugin-cypress';
import baseConfig from '../../eslint.config.mjs';

export default [
  pluginCypress.configs.recommended,
  ...baseConfig,
  {
    // Override or add rules here
    rules: {},
  },
];
