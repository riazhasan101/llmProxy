import { describe, it, expect } from 'vitest';
import { parseTrustProxy } from '../../app.js';

describe('TRUST_PROXY parsing', () => {
  it('defaults to private hops only', () => {
    expect(parseTrustProxy(undefined)).toBe('loopback, linklocal, uniquelocal');
  });
  it('accepts false, hop counts and CIDRs', () => {
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('10.0.0.0/8')).toBe('10.0.0.0/8');
  });
});
