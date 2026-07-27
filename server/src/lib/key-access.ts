/**
 * SQL fragment: keys a scoped (non-admin) user may route with —
 * their own assigned/BYOK keys OR shared pool keys.
 */
export const USER_ACCESSIBLE_KEYS_SQL = `(user_id = ? OR is_pool = 1)`;

export function userAccessiblePlatformsSql(userIdPlaceholder = '?'): string {
  return `
    SELECT DISTINCT platform FROM api_keys
    WHERE ${USER_ACCESSIBLE_KEYS_SQL.replace('?', userIdPlaceholder)}
      AND enabled = 1 AND paused = 0
  `;
}
