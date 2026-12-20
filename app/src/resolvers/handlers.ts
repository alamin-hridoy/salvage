import { auditResolvers } from './audit';
import type { Handler } from './guarded';
import { jobResolvers } from './jobs';
import { mappingResolvers } from './mapping';
import { runResolvers } from './runs';

/** Every resolver the Custom UI can call. The guard table test iterates this map. */
export const resolverHandlers: Readonly<Record<string, Handler<unknown>>> = {
  ...jobResolvers,
  ...mappingResolvers,
  ...runResolvers,
  ...auditResolvers,
};
