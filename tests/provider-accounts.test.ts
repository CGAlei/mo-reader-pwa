import { afterEach, describe, expect, it, vi } from 'vitest';
import { getOpenRouterKeyInfo } from '../src/services/openrouter';

afterEach(() => vi.unstubAllGlobals());

describe('provider account information', () => {
  it('reads the current OpenRouter key limits and usage', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: {
      label: 'Mo Reader', limit: 20, limit_remaining: 12.5, limit_reset: 'monthly',
      usage: 7.5, usage_daily: 0.2, usage_weekly: 1.5, usage_monthly: 7.5,
      expires_at: '2027-01-01T00:00:00Z',
    } }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await expect(getOpenRouterKeyInfo('secret')).resolves.toEqual({
      label: 'Mo Reader', limit: 20, limitRemaining: 12.5, limitReset: 'monthly',
      usage: 7.5, usageDaily: 0.2, usageWeekly: 1.5, usageMonthly: 7.5,
      expiresAt: '2027-01-01T00:00:00Z',
    });
  });
});
