import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initDb } from '../../db/index.js';
import { createUser } from '../../services/auth.js';
import { emailService } from '../../services/email.js';
import { notifyAdminsOfSignup } from '../../services/signup-notice.js';

describe('Sign-up notice to admins', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    createUser('admin@example.com', 'password123');
    vi.useFakeTimers();
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('stays silent without SMTP, then emails admins once per burst', async () => {
    const send = vi.spyOn(emailService, 'sendMail').mockResolvedValue(true);
    createUser('one@example.com', 'password123', 'pending');
    notifyAdminsOfSignup();
    await vi.advanceTimersByTimeAsync(10);
    expect(send).not.toHaveBeenCalled();

    vi.spyOn(emailService, 'isEnabled').mockReturnValue(true);
    notifyAdminsOfSignup();
    await vi.advanceTimersByTimeAsync(10);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('admin@example.com');
    expect(send.mock.calls[0][2]).toContain('1 account is waiting');

    createUser('two@example.com', 'password123', 'pending');
    notifyAdminsOfSignup();
    notifyAdminsOfSignup();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][2]).toContain('2 accounts are waiting');
  });
});
