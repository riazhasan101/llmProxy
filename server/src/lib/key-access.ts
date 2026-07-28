/**
 * SQL fragments for keys a scoped (non-admin) user may route with.
 *
 * use_own_keys=1 → only that user's assigned/BYOK keys (not the shared pool).
 * use_own_keys=0 → only shared pool keys (admin provider credentials).
 */

/** @deprecated Prefer userKeysClause(useOwnKeys) — kept for any leftover imports. */
export const USER_ACCESSIBLE_KEYS_SQL = `(user_id = ? OR is_pool = 1)`;

export const OWN_KEYS_SQL = `(user_id = ? AND is_pool = 0)`;
export const POOL_KEYS_SQL = `(is_pool = 1)`;

/**
 * Returns a SQL boolean clause for api_keys filtering.
 * When useOwnKeys is true the clause includes a `?` bind for user_id.
 * When false there is no placeholder (pool-only).
 */
export function userKeysClause(useOwnKeys: boolean): string {
  return useOwnKeys ? OWN_KEYS_SQL : POOL_KEYS_SQL;
}

/** Bind params for userKeysClause — empty when pool-only. */
export function userKeysParams(useOwnKeys: boolean, userId: number): number[] {
  return useOwnKeys ? [userId] : [];
}

export function userAccessiblePlatformsSql(useOwnKeys: boolean, userIdPlaceholder = '?'): string {
  const clause = useOwnKeys
    ? `(user_id = ${userIdPlaceholder} AND is_pool = 0)`
    : POOL_KEYS_SQL;
  return `
    SELECT DISTINCT platform FROM api_keys
    WHERE ${clause}
      AND enabled = 1 AND paused = 0
  `;
}
