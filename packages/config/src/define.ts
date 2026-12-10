import type { KuwasafeUserConfig } from './schema.js';

/**
 * Identity helper that provides type checking and editor autocompletion in config files.
 * Kept in its own module (type imports only) so that `import { defineConfig } from 'kuwasafe-js'`
 * loads nothing else when a config file is evaluated.
 */
export function defineConfig(config: KuwasafeUserConfig): KuwasafeUserConfig {
  return config;
}
