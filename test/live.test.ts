import { describe, expect, it } from 'vitest';
import { SportsAPI } from '../src/index.js';

// Opt-in production smoke test: TESTS_MAY_REACH_HOSTS=api.sportsapi.app SPORTSAPI_API_KEY=sk_live_… pnpm vitest run test/live.test.ts
// (SPORTSAPI_BASE_URL points it elsewhere). Never commit a key.
const key = process.env.SPORTSAPI_API_KEY;

describe.skipIf(!key)('live', () => {
  const client = new SportsAPI({ apiKey: key ?? 'unused' });

  it('lists the sports and searches', async () => {
    const sports = await client.sports.list();
    expect(sports.data.some((s) => s.slug === 'football')).toBe(true);
    const hits = await client.search.query({ q: 'arsenal' });
    expect(hits.data.length).toBeGreaterThan(0);
  });

  it('answers a missing fixture with NotFoundError', async () => {
    await expect(client.fixtures.get(999_999_999_999)).rejects.toMatchObject({ status: 404 });
  });

  it.skipIf(process.env.SPORTSAPI_STREAM !== '1')('streams livescores (Business key, SPORTSAPI_STREAM=1)', async () => {
    const stream = client.stream(['livescores']);
    for await (const frame of stream) if (frame.type === 'snapshot') break;
    expect(Array.isArray(stream.fixtures())).toBe(true);
  }, 20_000);
});
