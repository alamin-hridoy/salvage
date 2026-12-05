/**
 * Extracts the invoking user's accountId from a Forge function context.
 * Resolvers expose it as `context.accountId`; other modules as `context.principal.accountId`.
 * Never use LLM-provided action inputs for identity (FORGE-NOTES V7).
 */
export function actorAccountId(context: unknown): string | null {
  if (typeof context !== 'object' || context === null) return null;
  const direct = (context as { accountId?: unknown }).accountId;
  if (typeof direct === 'string' && direct.length > 0) return direct;
  const principal = (context as { principal?: unknown }).principal;
  if (typeof principal === 'object' && principal !== null) {
    const nested = (principal as { accountId?: unknown }).accountId;
    if (typeof nested === 'string' && nested.length > 0) return nested;
  }
  return null;
}
