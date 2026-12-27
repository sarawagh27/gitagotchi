import { describe, expect, it } from 'vitest';
import { demoEvents } from '../src/demo.js';
import { searchCommits } from '../src/github/activity.js';
import { GitHubClient } from '../src/github/client.js';
import { replay } from '../src/replay.js';
import { simulate } from '../src/simulation.js';
import { ev, newPet, noon, TZ } from './helpers.js';

const now = noon('2026-03-01');

describe('replay', () => {
  it('ends with the same XP, totals and streak as one big run', () => {
    const events = demoEvents(now);
    const history = replay('Nova', events, 40, { now, timeZone: TZ });
    const { state } = simulate(newPet('2026-03-01'), events, { now, timeZone: TZ });
    const last = history[39];
    expect(history).toHaveLength(40);
    expect(last).toMatchObject({ xp: state.xp, totals: state.totals, streak: state.streak });
  });

  it('starts as an egg and never loses XP', () => {
    const history = replay('Nova', demoEvents(now), 40, { now, timeZone: TZ });
    expect(history[0].level).toBe(1);
    history.slice(1).forEach((pet, i) => expect(pet.xp).toBeGreaterThanOrEqual(history[i].xp));
  });

  it('ignores activity from before the window', () => {
    const events = [ev('commit', '2026-01-01', 5), ev('commit', '2026-02-28', 2)];
    expect(replay('Nova', events, 7, { now, timeZone: TZ })[6].totals.commits).toBe(2);
  });
});

describe('searchCommits', () => {
  const item = (sha: string) => ({
    sha,
    commit: { author: { date: '2026-02-28T23:30:00.000-05:00' } },
  });
  const search = (pages: Response[]) => {
    const urls: URL[] = [];
    const client = new GitHubClient({
      maxRetries: 0,
      fetchImpl: async (url) => {
        urls.push(new URL(String(url)));
        return pages[urls.length - 1];
      },
    });
    return { urls, result: searchCommits(client, 'octocat', '2026-02-01', '2026-03-01') };
  };

  it('counts a commit once even when forks repeat it, in UTC', async () => {
    const { urls, result } = search([Response.json({ items: [item('abc'), item('abc')] })]);
    expect(await result).toEqual({
      commits: [{ id: 'abc', kind: 'commit', at: '2026-03-01T04:30:00.000Z', count: 1 }],
      complete: true,
    });
    expect(urls[0].searchParams.get('q')).toBe(
      'is:public author:octocat author-date:2026-02-01..2026-03-01',
    );
  });

  it('keeps the first page when GitHub limits the second', async () => {
    const full = Array.from({ length: 100 }, (_, i) => item(`c${i}`));
    const { result } = search([Response.json({ items: full }), new Response('', { status: 403 })]);
    const { commits, complete } = await result;
    expect(commits).toHaveLength(100);
    expect(complete).toBe(false);
  });

  it('fails when the first page fails', async () => {
    await expect(search([new Response('', { status: 403 })]).result).rejects.toThrow();
  });
});
