import { dayKey } from '../dates.js';
import type { ActivityEvent, ActivityKind } from '../pet/types.js';
import { GitHubApiError } from '../errors.js';
import type { GitHubClient } from './client.js';

/** The subset of the GitHub events payload we read. */
export interface RawGitHubEvent {
  id: string;
  type: string;
  created_at: string;
  repo?: { name: string };
  payload?: {
    action?: string;
    size?: number;
    distinct_size?: number;
    before?: string;
    head?: string;
    ref_type?: string;
    pull_request?: { merged?: boolean };
  };
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const PAGE_SIZE = 100;
const MAX_PAGES = 3; // the events API only exposes the latest 300 events
const LOOKUP_BATCH = 10;

function pushCount(payload: NonNullable<RawGitHubEvent['payload']>): number {
  return payload.distinct_size ?? payload.size ?? 0;
}

function normalize(event: RawGitHubEvent): { kind: ActivityKind; count: number } | undefined {
  const payload = event.payload ?? {};
  switch (event.type) {
    case 'PushEvent':
      return { kind: 'commit', count: pushCount(payload) };
    case 'PullRequestEvent':
      if (payload.action === 'opened') return { kind: 'pr_opened', count: 1 };
      // GitHub now sends 'merged'; older payloads used 'closed' plus a merged flag.
      if (
        payload.action === 'merged' ||
        (payload.action === 'closed' && payload.pull_request?.merged)
      ) {
        return { kind: 'pr_merged', count: 1 };
      }
      return undefined;
    case 'IssuesEvent':
      if (payload.action === 'opened') return { kind: 'issue_opened', count: 1 };
      if (payload.action === 'closed') return { kind: 'issue_closed', count: 1 };
      return undefined;
    case 'CreateEvent':
      return payload.ref_type === 'repository' ? { kind: 'repo_created', count: 1 } : undefined;
    default:
      return undefined;
  }
}

/**
 * Raw GitHub events -> engine events. Unknown events are dropped; zero-count ones are kept so the
 * engine can mark them seen.
 */
export function toActivityEvents(raw: RawGitHubEvent[]): ActivityEvent[] {
  const events: ActivityEvent[] = [];
  for (const event of raw) {
    const normalized = normalize(event);
    if (normalized) {
      events.push({ id: event.id, at: event.created_at, ...normalized });
    }
  }
  return events;
}

interface Comparison {
  total_commits: number;
  commits: { sha: string }[];
}

async function compare(
  client: GitHubClient,
  repo: string,
  before: string,
  head: string,
): Promise<Comparison> {
  try {
    return await client.getJson<Comparison>(`/repos/${repo}/compare/${before}...${head}`);
  } catch (error) {
    // New branch, rewritten history, or deleted repo: all we know is that `head` was pushed.
    if (error instanceof GitHubApiError && (error.status === 404 || error.status === 422)) {
      return { total_commits: 1, commits: [{ sha: head }] };
    }
    throw error;
  }
}

/**
 * GitHub no longer includes commit counts in push events, so look them up. Each commit counts once,
 * on its earliest push, even if it is later pushed to another branch.
 *
 * Already-counted pushes are looked up again on purpose: their commits are what later pushes are
 * de-duplicated against. That is at most 300 requests a run.
 */
export async function resolvePushCounts(
  client: GitHubClient,
  raw: RawGitHubEvent[],
): Promise<RawGitHubEvent[]> {
  const lookups = raw.flatMap((event) => {
    const { before, head, size, distinct_size } = event.payload ?? {};
    if (event.type !== 'PushEvent' || !event.repo || !before || !head) return [];
    if ((distinct_size ?? size) !== undefined) return [];
    return [{ event, repo: event.repo.name, before, head }];
  });
  lookups.sort((a, b) => a.event.created_at.localeCompare(b.event.created_at));

  const seen = new Set<string>();
  const resolved = new Map<string, RawGitHubEvent>();
  for (let i = 0; i < lookups.length; i += LOOKUP_BATCH) {
    const batch = lookups.slice(i, i + LOOKUP_BATCH);
    const comparisons = await Promise.all(
      batch.map(({ repo, before, head }) => compare(client, repo, before, head)),
    );
    comparisons.forEach(({ total_commits, commits }, j) => {
      const { event } = batch[j];
      const fresh = commits.filter(({ sha }) => !seen.has(sha));
      for (const { sha } of fresh) seen.add(sha);
      // Large comparisons list only some commits; count the unlisted ones as new.
      const count = fresh.length + (total_commits - commits.length);
      resolved.set(event.id, { ...event, payload: { ...event.payload, distinct_size: count } });
    });
  }
  return raw.map((event) => resolved.get(event.id) ?? event);
}

export async function fetchUserEvents(
  client: GitHubClient,
  username: string,
  /** With the user's own token, 'events' includes private activity. */
  feed: 'events' | 'events/public' = 'events',
): Promise<RawGitHubEvent[]> {
  const all: RawGitHubEvent[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await client.getJson<RawGitHubEvent[]>(
      `/users/${encodeURIComponent(username)}/${feed}`,
      { per_page: PAGE_SIZE, page },
    );
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return all;
}

interface CommitSearch {
  items: { sha: string; commit: { author: { date: string } } }[];
}

/**
 * Public commits by author through search. Looking up every push, as the scheduled run does, takes
 * too many requests for a preview. It misses some repos, so it is only for running without a token.
 *
 * `from` and `to` are YYYY-MM-DD. `to` matters: anyone can publish commits under someone else's
 * name dated decades ahead, and those would otherwise fill the results.
 */
export async function searchCommits(
  client: GitHubClient,
  username: string,
  from: string,
  to: string,
): Promise<{ commits: ActivityEvent[]; complete: boolean }> {
  const bySha = new Map<string, ActivityEvent>(); // forks list the same commit again
  let complete = false;
  for (let page = 1; page <= MAX_PAGES && !complete; page++) {
    const query = {
      q: `is:public author:${username} author-date:${from}..${to}`,
      sort: 'author-date',
      per_page: PAGE_SIZE,
      page,
    };
    let items: CommitSearch['items'];
    try {
      ({ items } = await client.getJson<CommitSearch>('/search/commits', query));
    } catch (error) {
      // Search allows only 10 requests a minute. The newest commits are enough for a preview.
      if (page > 1 && error instanceof GitHubApiError) break;
      throw error;
    }
    for (const { sha, commit } of items) {
      const at = new Date(commit.author.date).toISOString();
      bySha.set(sha, { id: sha, kind: 'commit', at, count: 1 });
    }
    complete = items.length < PAGE_SIZE;
  }
  return { commits: [...bySha.values()], complete };
}

const CONTRIBUTIONS = `query ($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      commitContributionsByRepository(maxRepositories: 100) {
        repository { nameWithOwner isPrivate }
        contributions(first: 100) { nodes { occurredAt commitCount } }
      }
    }
  }
}`;

interface Contributions {
  user: {
    contributionsCollection: {
      commitContributionsByRepository: {
        repository: { nameWithOwner: string; isPrivate: boolean };
        contributions: { nodes: { occurredAt: string; commitCount: number }[] };
      }[];
    };
  } | null;
}

/**
 * Public commits from the contribution graph, in one request with a far higher limit than search.
 * The graph only knows days, so times come from pushes to the same repo around then, or noon.
 */
export async function countCommits(
  client: GitHubClient,
  username: string,
  from: string,
  to: string,
  feed: RawGitHubEvent[],
  now: Date,
): Promise<ActivityEvent[]> {
  const { user } = await client.graphql<Contributions>(CONTRIBUTIONS, {
    login: username,
    from: `${from}T00:00:00Z`,
    to: `${to}T00:00:00Z`,
  });
  const repos = user?.contributionsCollection.commitContributionsByRepository ?? [];
  return repos
    .filter(({ repository }) => !repository.isPrivate)
    .flatMap(({ repository: { nameWithOwner }, contributions }) => {
      const pushes = feed
        .filter(({ type, repo }) => type === 'PushEvent' && repo?.name === nameWithOwner)
        .map((event) => Date.parse(event.created_at));
      return contributions.nodes.flatMap(({ occurredAt, commitCount }) => {
        const day = occurredAt.slice(0, 10);
        const start = Date.parse(day);
        // A day is the author's own, so it can start 14 hours before UTC's or end 12 after.
        const sameDay = pushes.filter((at) => at >= start && at < start + DAY_MS);
        const nearby = pushes.filter(
          (at) => at >= start - 14 * HOUR_MS && at < start + 36 * HOUR_MS,
        );
        const times = sameDay.length ? sameDay : nearby;
        if (!times.length) times.push(Math.min(start + DAY_MS / 2, now.getTime()));
        return times.slice(0, commitCount).map((at, i, used): ActivityEvent => ({
          id: `${nameWithOwner}@${day}#${i}`,
          kind: 'commit',
          at: new Date(at).toISOString(),
          count: Math.floor((commitCount + i) / used.length), // shares that add up to commitCount
        }));
      });
    });
}

export interface RecentActivity {
  events: ActivityEvent[];
  /** False for very busy accounts, where only the newest commits are listed. */
  complete: boolean;
}

/** Everything public from the last `days` days, in a handful of requests. */
export async function recentActivity(
  client: GitHubClient,
  username: string,
  days: number,
  now: Date,
): Promise<RecentActivity> {
  const from = dayKey(new Date(now.getTime() - days * DAY_MS), 'UTC');
  const to = dayKey(new Date(now.getTime() + DAY_MS), 'UTC'); // some time zones are ahead
  // Without a token there is no contribution graph, so search has to do.
  const search = client.hasToken ? undefined : searchCommits(client, username, from, to);
  search?.catch(() => {}); // reported below, after the clearer "no such user" from the feed
  const raw = await fetchUserEvents(client, username, 'events/public');
  const { commits, complete } = (await search) ?? {
    commits: await countCommits(client, username, from, to, raw, now),
    complete: true,
  };
  // Pushes are left out because their commits are already counted.
  const others = toActivityEvents(raw).filter((event) => event.kind !== 'commit');
  return { events: [...commits, ...others], complete };
}
