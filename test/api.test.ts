import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../api/index.js';

const get = (query: string) => GET(new Request(`https://pets.example/api?${query}`));

/** Pretends to be GitHub: one commit an hour ago, or an error status. */
function github(status = 200): URL[] {
  const urls: URL[] = [];
  const at = new Date(Date.now() - 3_600_000).toISOString();
  vi.stubGlobal('fetch', async (input: URL) => {
    const url = new URL(String(input));
    urls.push(url);
    if (status !== 200) return new Response('{}', { status });
    return url.pathname === '/search/commits'
      ? Response.json({ items: [{ sha: 'abc', commit: { author: { date: at } } }] })
      : Response.json([
          { id: '1', type: 'IssuesEvent', created_at: at, payload: { action: 'opened' } },
        ]);
  });
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

describe('GET /api', () => {
  it('draws a card anyone can cache, without scripts', async () => {
    github();
    const response = await get('user=card-user&name=Pixel');
    const body = await response.text();
    expect(response.headers.get('content-type')).toContain('image/svg+xml');
    expect(response.headers.get('cache-control')).toContain('s-maxage=10800');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(body).toContain('PIXEL');
    expect(body).toContain('@card-user');
  });

  it('asks GitHub for public activity only, even with a private token', async () => {
    const urls = github();
    await get('user=private-user');
    expect(urls.map((url) => url.pathname).sort()).toEqual([
      '/search/commits',
      '/users/private-user/events/public',
    ]);
    const search = urls.find((url) => url.pathname === '/search/commits');
    expect(search?.searchParams.get('q')).toContain('is:public');
  });

  it('reuses the same activity for every style', async () => {
    const urls = github();
    await get('user=style-user');
    expect(await (await get('user=style-user&style=mini')).text()).toContain('width="180"');
    expect(await (await get('user=Style-User&style=sprite')).text()).toContain('width="160"');
    expect(urls).toHaveLength(2);
  });

  it.each(['', 'user=a/../b', 'user=x&name=%3Cscript%3E', 'user=x&tz=Moon', 'user=x&style=gif'])(
    'explains a bad address without calling GitHub: %s',
    async (query) => {
      const urls = github();
      const response = await get(query);
      expect(response.status).toBe(200); // GitHub shows a broken image for anything else
      expect(await response.text()).not.toContain('<script');
      expect(urls).toHaveLength(0);
    },
  );

  it('says when the user does not exist', async () => {
    github(404);
    expect(await (await get('user=nobody')).text()).toContain('no user called nobody');
  });

  it('is not cached when GitHub fails, and tries again next time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    github(500);
    const failed = await get('user=retry-user');
    expect(failed.status).toBe(503);
    expect(failed.headers.get('cache-control')).toBe('no-store');
    github();
    expect((await get('user=retry-user')).status).toBe(200);
  });
});
