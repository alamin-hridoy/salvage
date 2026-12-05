import Resolver from '@forge/resolver';
import { resolverHandlers } from './handlers';

const resolver = new Resolver();
for (const [key, fn] of Object.entries(resolverHandlers)) {
  resolver.define(key, fn);
}

export const handler = resolver.getDefinitions();
