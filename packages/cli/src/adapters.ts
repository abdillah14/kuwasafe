import { AdapterRegistry } from '@kuwasafe/core';
import { expressAdapter } from '@kuwasafe/adapter-express';
import { nestAdapter } from '@kuwasafe/adapter-nest';
import { nextAdapter } from '@kuwasafe/adapter-next';
import { nodeAdapter } from '@kuwasafe/adapter-node';
import { reactAdapter } from '@kuwasafe/adapter-react';
import { vueAdapter } from '@kuwasafe/adapter-vue';

/** The adapters that ship with kuwasafe JS. Third-party adapters can be added with `registry.register`. */
export function createDefaultRegistry(): AdapterRegistry {
  return new AdapterRegistry()
    .register(nodeAdapter)
    .register(reactAdapter)
    .register(vueAdapter)
    .register(nextAdapter)
    .register(nestAdapter)
    .register(expressAdapter);
}
