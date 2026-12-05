import { z } from 'zod';

const AdministerGranted = z.object({
  permissions: z.object({
    ADMINISTER: z.object({ havePermission: z.literal(true) }),
  }),
});

/**
 * Reads the body of `GET /rest/api/3/mypermissions?permissions=ADMINISTER`.
 *
 * Fails closed: the endpoint also answers anonymous callers, so anything other than an
 * explicit boolean `havePermission: true` means "not a Jira administrator".
 */
export function hasAdminister(body: unknown): boolean {
  return AdministerGranted.safeParse(body).success;
}
