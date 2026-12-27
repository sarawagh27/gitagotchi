import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../api/index.js';
import { GET as page } from '../api/page.js';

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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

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

  it('gives the demo page the activity itself', async () => {
    const urls = github();
    const response = await get('user=json-user&format=json');
    const body = await response.json();
    expect(body.complete).toBe(true);
    expect(body.events.map((e: { kind: string }) => e.kind)).toEqual(['commit', 'issue_opened']);
    await get('user=json-user'); // the card reuses the same lookup
    expect(urls).toHaveLength(2);
  });

  it('tells the demo page apart a missing user from a GitHub problem', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    github(404);
    expect((await get('user=json-nobody&format=json')).status).toBe(404);
    github(403);
    const busy = await get('user=json-busy&format=json');
    expect(busy.status).toBe(503);
    expect(busy.headers.get('cache-control')).toBe('no-store');
  });

  it('counts public commits from the contribution graph when it has a token', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
    const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const repo = (nameWithOwner: string, isPrivate: boolean, commitCount: number) => ({
      repository: { nameWithOwner, isPrivate },
      contributions: { nodes: [{ occurredAt: `${day}T08:00:00Z`, commitCount }] },
    });
    const push = (id: string, at: string) => ({
      id,
      type: 'PushEvent',
      created_at: `${day}T${at}Z`,
      repo: { name: 'a/open' },
    });
    vi.stubGlobal('fetch', async (input: URL) => {
      if (new URL(String(input)).pathname !== '/graphql') {
        return Response.json([push('1', '02:00:00'), push('2', '15:00:00')]);
      }
      const commitContributionsByRepository = [
        repo('a/open', false, 5),
        repo('a/quiet', false, 1),
        repo('a/secret', true, 9),
      ];
      const user = { contributionsCollection: { commitContributionsByRepository } };
      return Response.json({ data: { user } });
    });
    const body = await (await get('user=graph-user&format=json')).json();
    expect(body.events.map((e: { at: string; count: number }) => [e.at, e.count])).toEqual([
      [`${day}T02:00:00.000Z`, 2],
      [`${day}T15:00:00.000Z`, 3],
      [`${day}T12:00:00.000Z`, 1],
    ]);
    expect(JSON.stringify(body)).not.toContain('secret');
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

describe('link previews', () => {
  it('draws the pet as a PNG', async () => {
    github();
    const response = await get('user=preview-user&style=preview');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it('points a shared page at that pet, and ignores anything but a username', async () => {
    const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
    vi.stubGlobal('fetch', async () => new Response(html));
    const open = async (path: string) =>
      (await page(new Request(`https://pets.example${path}`))).text();
    const shared = await open('/api/page?user=octocat');
    expect(shared).toContain("octocat's GitHub, as a pet");
    expect(shared).toContain('/api?user=octocat&amp;style=preview');
    expect(shared).toContain('href="https://gitagotchi.vercel.app/@octocat"');
    expect(await open('/@octocat')).toBe(shared);
    expect(await open('/api/page?user=%22%3E%3Cscript%3E')).toBe(html);
  });
});
