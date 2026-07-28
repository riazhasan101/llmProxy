import { describe, it, expect } from 'vitest';
import {
  userKeysClause,
  userKeysParams,
  OWN_KEYS_SQL,
  POOL_KEYS_SQL,
} from '../../lib/key-access.js';

describe('userKeysClause / userKeysParams', () => {
  it('own-keys mode filters to user_id and not pool', () => {
    expect(userKeysClause(true)).toBe(OWN_KEYS_SQL);
    expect(userKeysParams(true, 42)).toEqual([42]);
  });

  it('pool mode filters to is_pool only with no bind params', () => {
    expect(userKeysClause(false)).toBe(POOL_KEYS_SQL);
    expect(userKeysParams(false, 42)).toEqual([]);
  });
});
