import { PET_NAME_RE, USERNAME_RE } from '../src/config.js';
import { isValidTimeZone } from '../src/dates.js';
import { GitHubApiError } from '../src/errors.js';
import { recentActivity, type RecentActivity } from '../src/github/activity.js';
import { GitHubClient } from '../src/github/client.js';
import { chooseMessage } from '../src/pet/personality.js';
import { replay } from '../src/replay.js';
import { renderPreviewPng } from '../src/svg/preview.js';
import {
  escapeXml,
  renderPetMiniSvg,
  renderPetSpriteSvg,
  renderPetSvg,
} from '../src/svg/renderer.js';

const DAYS = 90;
const REUSE_MS = 10 * 60_000;
const MAX_REMEMBERED = 500;

// Changing the style or name must not cost another trip to GitHub.
// ponytail: per-instance memory; add a shared cache if GitHub's 5,000 requests an hour run out.
const recent = new Map<string, { at: number; activity: Promise<RecentActivity> }>();

function activityOf(username: string, now: Date): Promise<RecentActivity> {
  const key = username.toLowerCase();
  const known = recent.get(key);
  if (known && now.getTime() - known.at < REUSE_MS) return known.activity;

  const client = new GitHubClient({ token: process.env.GITHUB_TOKEN, maxRetries: 0 });
  const activity = recentActivity(client, username, DAYS, now);
  activity.catch(() => recent.delete(key));
  recent.delete(key);
  recent.set(key, { at: now.getTime(), activity });
  if (recent.size > MAX_REMEMBERED) recent.delete(recent.keys().next().value as string);
  return activity;
}

function svg(body: string, cache: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': cache,
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** A README can only show an image, so problems are explained in one. */
function notice(text: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="64" role="img" aria-label="${escapeXml(text)}"><rect x="0.5" y="0.5" width="539" height="63" rx="12" fill="#0d1117" stroke="#30363d"/><text x="270" y="37" font-size="13" font-family="ui-monospace, Consolas, monospace" fill="#c9d1d9" text-anchor="middle">${escapeXml(text)}</text></svg>\n`;
}

const FRESH = 'public, max-age=1800, s-maxage=10800, stale-while-revalidate=86400';
const MISTAKE = 'public, max-age=300, s-maxage=3600';

/** The activity itself, for the demo page. Statuses are plain HTTP, since no README reads this. */
async function json(user: string, now: Date): Promise<Response> {
  const reply = (body: unknown, cache: string, status = 200) =>
    Response.json(body, { status, headers: { 'Cache-Control': cache } });
  try {
    return reply(await activityOf(user, now), FRESH);
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return reply({}, MISTAKE, 404);
    console.error(error instanceof Error ? error.message : error);
    return reply({}, 'no-store', 503);
  }
}

/** GET /api?user=octocat[&style=card|mini|sprite|preview][&name=Nova][&tz=Asia/Kolkata], or &format=json */
export async function GET(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const user = query.get('user') ?? '';
  const style = query.get('style') ?? 'card';
  const name = query.get('name') ?? 'Nova';
  const timeZone = query.get('tz') ?? 'UTC';

  if (!USERNAME_RE.test(user)) return svg(notice('Add ?user= and a GitHub username.'), MISTAKE);
  if (query.get('format') === 'json') return json(user, new Date());
  if (!PET_NAME_RE.test(name)) return svg(notice('Pet names: 1-16 letters or numbers.'), MISTAKE);
  if (!isValidTimeZone(timeZone)) return svg(notice('tz should look like Asia/Kolkata.'), MISTAKE);
  if (!['card', 'mini', 'sprite', 'preview'].includes(style)) {
    return svg(notice('style can be card, mini or sprite.'), MISTAKE);
  }

  const now = new Date();
  let activity: RecentActivity;
  try {
    activity = await activityOf(user, now);
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) {
      return svg(notice(`GitHub has no user called ${user}.`), MISTAKE);
    }
    console.error(error instanceof Error ? error.message : error);
    // An error status lets the cache keep serving the last good pet.
    return svg(notice('GitHub is busy. Your pet will be back soon.'), 'no-store', 503);
  }

  const pet = replay(name, activity.events, DAYS, { now, timeZone })[DAYS - 1];
  if (style === 'preview') {
    const headers = { 'Content-Type': 'image/png', 'Cache-Control': FRESH };
    return new Response(new Uint8Array(renderPreviewPng(pet)), { headers });
  }
  if (style === 'mini') return svg(renderPetMiniSvg(pet), FRESH);
  if (style === 'sprite') return svg(renderPetSpriteSvg(pet), FRESH);
  const message = chooseMessage(pet, pet.lastTickDay);
  return svg(renderPetSvg(pet, { message, owner: user }), FRESH);
}
