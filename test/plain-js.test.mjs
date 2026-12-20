// A plain-JavaScript caller (no type checks): the published `timeline(id, options)` form of an operation that later
// gained a query parameter must still pass its options as options, not send them as query.
import { describe, expect, it } from 'vitest';
import { SportsAPI } from '../src/index.js';

function recordingClient() {
  const urls = [];
  const fetch = (url) => {
    urls.push(url);
    return Promise.reject(new Error('recorded'));
  };
  return { client: new SportsAPI({ apiKey: 'k', baseUrl: 'https://example.test', fetch, maxRetries: 0 }), urls };
}

describe('plain JS callers', () => {
  it('keep timeline(id, options) working', async () => {
    const { client, urls } = recordingClient();
    await expect(client.tracking.timeline(7, { timeout: 5000, maxRetries: 0 })).rejects.toThrow();
    expect(urls).toEqual(['https://example.test/v2/fixtures/7/tracking/timeline']);
  });

  it('keep options with a typo beside a real option out of the query', async () => {
    const { client, urls } = recordingClient();
    await expect(client.tracking.timeline(7, { timeout: 5000, retries: 1 })).rejects.toThrow();
    expect(urls).toEqual(['https://example.test/v2/fixtures/7/tracking/timeline']);
  });

  it('send a params object as query', async () => {
    const { client, urls } = recordingClient();
    await expect(client.tracking.timeline(7, { types: 'goal' })).rejects.toThrow();
    expect(urls).toEqual(['https://example.test/v2/fixtures/7/tracking/timeline?types=goal']);
  });

  it('send timeline(id, params, options) params as query', async () => {
    const { client, urls } = recordingClient();
    await expect(client.tracking.timeline(7, { types: 'possession' }, { maxRetries: 0 })).rejects.toThrow();
    expect(urls).toEqual(['https://example.test/v2/fixtures/7/tracking/timeline?types=possession']);
  });
});
