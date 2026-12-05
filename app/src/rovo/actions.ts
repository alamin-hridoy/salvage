import { actorAccountId } from '../core/auth/context';
import { log } from '../core/log';
import { guard } from '../guard';

export const ADMIN_ONLY_REPLY = 'Salvage actions are available to Jira administrators only.';
export const NOT_READY_REPLY = 'Salvage is still setting up its storage. Try again in a minute.';

type Action = (payload: unknown, context: unknown) => Promise<string>;

/** Runs the shared guard, then the action body. Identity comes from `context`, never from inputs. */
function guardedAction(entry: string, body: (payload: unknown) => Promise<string>): Action {
  return async (payload, context) => {
    log('action_invoked', { entry, hasAccountId: actorAccountId(context) !== null });
    const outcome = await guard(entry);
    if (outcome === 'forbidden') return ADMIN_ONLY_REPLY;
    if (outcome === 'not_ready') return NOT_READY_REPLY;
    return body(payload);
  };
}

/** GET list-imports: M0 stub returning an empty list. */
export const listImports = guardedAction('list-imports', () => Promise.resolve(JSON.stringify({ imports: [] })));

/** Every action handler. The guard table test iterates this map. */
export const actionHandlers: Readonly<Record<string, Action>> = { 'list-imports': listImports };
