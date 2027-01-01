import { z } from 'zod';

const flag = z.union([z.boolean(), z.literal(0), z.literal(1)]).transform(v => (v ? 1 : 0));
const limit = z.number().int().min(-1, 'Limits must be -1 (unlimited) or higher');

/** Fields an admin may change on a user. Unknown fields are dropped. */
export const userUpdateSchema = z.object({
  role: z.enum(['admin', 'user']),
  status: z.enum(['pending', 'approved', 'declined']),
  disabled: flag,
  use_own_keys: flag,
  rpm_limit: limit,
  rpd_limit: limit,
  monthly_token_budget: limit,
  name: z.string().trim().max(120).nullable(),
  mobile: z.string().trim().max(30).nullable(),
}).partial();
