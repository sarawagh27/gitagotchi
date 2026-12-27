import { USERNAME_RE } from '../src/config.js';
import { isValidTimeZone } from '../src/dates.js';
import { demoEvents } from '../src/demo.js';
import { GitHubApiError } from '../src/errors.js';
import type { RecentActivity } from '../src/github/activity.js';
import { STAGES, stageForLevel, type StageId } from '../src/pet/mechanics.js';
import { chooseMessage } from '../src/pet/personality.js';
import { createPet } from '../src/pet/pet.js';
import {
  COUNT_FIELDS,
  type AchievementId,
  type ActivityEvent,
  type PetState,
} from '../src/pet/types.js';
import { replay } from '../src/replay.js';
import { ACCENTS, renderPetSpriteSvg, renderPetSvg } from '../src/svg/renderer.js';
import { WEARABLE_IDS } from '../src/svg/sprites.js';

// The old GitHub Pages address can't run the pet server.
if (location.hostname.endsWith('.github.io')) {
  location.replace(`https://gitagotchi.vercel.app/${location.search}`);
}

const DAYS = 90;
const FRAME_MS = 110;
const DEFAULT_USER = 'sarawagh27';

const HOW: Record<StageId, string> = {
  egg: 'Everyone starts here.',
  sprout: 'Level 2. The first few commits.',
  builder: 'Level 5, mostly commits.',
  shipwright: 'Level 5, at least a quarter pull requests.',
  hunter: 'Level 5, at least a quarter closed issues or commits after midnight.',
  architect: 'A Code Builder at level 20.',
  admiral: 'A Shipwright at level 20.',
  voidwalker: 'A Night Owl at level 20.',
};

const ITEMS: Partial<Record<AchievementId, [name: string, how: string]>> = {
  SEVEN_DAY_STREAK: ['Red sash', 'Be active 7 days in a row.'],
  HUNDRED_COMMITS: ['Gold medal', 'Reach 100 commits.'],
  NIGHT_OWL: ['Lantern', 'Push 5 commits between midnight and 5am.'],
  FIRST_MERGE: ['Merge flag', 'Merge a pull request.'],
};

const REACTIONS = [
  'hehe, that tickles.',
  'again!',
  'best human.',
  'looks good to me.',
  'are we shipping?',
  '*happy pixel noises*',
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('form');
const input = $<HTMLInputElement>('user');
const hatch = $<HTMLButtonElement>('hatch');
const slider = $<HTMLInputElement>('day');
const play = $<HTMLButtonElement>('play');
const sprite = $('sprite');

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let owner = '';
let history: PetState[] = [];
let timer: ReturnType<typeof setInterval> | undefined;
let drawn = '';
let pets = 0;
let reacting: ReturnType<typeof setTimeout> | undefined;

function animate(name: 'evolve' | 'hop'): void {
  sprite.classList.remove('evolve', 'hop');
  void sprite.offsetWidth; // restart the animation
  sprite.classList.add(name);
}

function show(index: number): void {
  const pet = history[index];
  const stage = stageForLevel(pet.level, pet.branch);
  slider.value = String(index);

  const svg = renderPetSpriteSvg(pet);
  if (svg !== drawn) {
    const evolved = sprite.dataset.stage !== undefined && sprite.dataset.stage !== stage.id;
    sprite.innerHTML = svg;
    sprite.dataset.stage = stage.id;
    drawn = svg;
    if (evolved) animate('evolve');
  }
  document.documentElement.style.setProperty('--accent', ACCENTS[stage.id]);
  if (!reacting) $('speech').textContent = chooseMessage(pet, pet.lastTickDay);
  $('stage').textContent = `Level ${pet.level} ${stage.title}`;
  const date = new Date(`${pet.lastTickDay}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  $('date').textContent = `${date}, ${pet.totals.commits} commits`;
  slider.setAttribute('aria-valuetext', `${date}, level ${pet.level} ${stage.title}`);
  [...$('bars').children].forEach((bar, i) => bar.classList.toggle('past', i <= index));
}

function stop(): void {
  clearInterval(timer);
  timer = undefined;
  $('pet').classList.add('stroll');
  play.textContent = 'Replay';
}

function start(): void {
  clearInterval(timer);
  let index = Number(slider.value) >= DAYS - 1 ? 0 : Number(slider.value);
  $('pet').classList.remove('stroll');
  play.textContent = 'Pause';
  show(index);
  timer = setInterval(() => {
    show(++index);
    if (index >= DAYS - 1) stop();
  }, FRAME_MS);
}

function snippet(): void {
  const style = new FormData($<HTMLFormElement>('styles')).get('style');
  const url = new URL('api', location.href);
  url.searchParams.set('user', owner);
  if (style !== 'card') url.searchParams.set('style', String(style));
  // Without it the README pet would count days, and late nights, in UTC.
  if (timeZone !== 'UTC' && isValidTimeZone(timeZone)) url.searchParams.set('tz', timeZone);
  const image = String(url).replaceAll('%2F', '/');
  $('snippet').textContent =
    `[![My Gitagotchi](${image})](${new URL('.', location.href)}?user=${owner})`;
  $<HTMLImageElement>('card').src = String(url);
}

function load(events: ActivityEvent[], username: string, now: Date): void {
  owner = username;
  history = replay('Nova', events, DAYS, { now, timeZone });
  const today = history[DAYS - 1];

  const counts = history.map(({ dailyLog, lastTickDay }) =>
    COUNT_FIELDS.reduce((sum, field) => sum + (dailyLog[lastTickDay]?.[field] ?? 0), 0),
  );
  const most = Math.max(1, ...counts);
  $('bars').replaceChildren(
    ...counts.map((count) => {
      const bar = document.createElement('i');
      bar.style.height = count ? `${12 + 88 * Math.sqrt(count / most)}%` : '3px';
      return bar;
    }),
  );
  slider.max = String(DAYS - 1);

  const message = chooseMessage(today, today.lastTickDay);
  const card = $<HTMLImageElement>('card');
  card.src = `data:image/svg+xml,${encodeURIComponent(renderPetSvg(today, { message, owner }))}`;
  card.alt = `Profile card: level ${today.level} ${stageForLevel(today.level, today.branch).title}`;

  if (username !== 'you') snippet();

  $('share').hidden = username === 'you';
  const earned = new Set(today.achievements.map(({ id }) => id));
  const worn = WEARABLE_IDS.filter((id) => earned.has(id)).length;
  const whose = username === 'you' ? 'This' : `${username}'s`;
  $('worn').textContent = `${whose} pet has earned ${worn} of ${WEARABLE_IDS.length}.`;
  for (const item of $('items').children) {
    item.classList.toggle('earned', earned.has((item as HTMLElement).dataset.id as AchievementId));
  }

  delete sprite.dataset.stage;
  slider.value = '0';
  if (calm) {
    stop();
    show(DAYS - 1);
  } else start();
}

function explain(error: unknown): string {
  if (!(error instanceof GitHubApiError)) {
    return 'Could not reach the server. Check your connection and try again.';
  }
  return error.status === 404
    ? 'GitHub has no user with that name. Check the spelling.'
    : 'GitHub is busy right now. Try again in a few minutes.';
}

async function activityOf(username: string): Promise<RecentActivity> {
  const query = new URLSearchParams({ format: 'json', user: username.toLowerCase() });
  const response = await fetch(`api?${query}`);
  if (!response.ok) throw new GitHubApiError('Lookup failed.', response.status);
  return response.json();
}

async function lookUp(username: string): Promise<boolean> {
  const status = $('status');
  if (!USERNAME_RE.test(username)) {
    status.textContent = 'GitHub usernames use only letters, numbers and dashes.';
    return false;
  }
  hatch.disabled = true;
  status.textContent = `Reading ${username}'s public activity.`;
  try {
    const now = new Date();
    const { events, complete } = await activityOf(username);
    load(events, username, now);
    status.textContent = events.length
      ? `The last ${DAYS} days of ${username}'s public work, one day at a time.`
      : `${username} has no public activity in the last ${DAYS} days, so the egg is still waiting.`;
    if (!complete) status.append(' It is a busy account, so only the newest commits count here.');
    return true;
  } catch (error) {
    status.textContent = explain(error);
    return false;
  } finally {
    hatch.disabled = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const username = input.value.trim().replace(/^@/, '');
  if (await lookUp(username)) {
    window.history.replaceState(null, '', `/@${username}`);
  }
});
$('styles').addEventListener('change', snippet);
$('share').addEventListener('click', async () => {
  const url = new URL(`/@${owner}`, location.href).href;
  try {
    // Phones get their share sheet; everyone else gets the link copied.
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: `${owner}'s GitHub, as a pet`, url });
      return;
    }
    await navigator.clipboard.writeText(url);
    $('share').textContent = 'Link copied';
    setTimeout(() => ($('share').textContent = 'Share this pet'), 1500);
  } catch (error) {
    // Closing the share sheet is fine; anything else still needs a way to get the link.
    if ((error as Error).name !== 'AbortError') prompt('Copy this link', url);
  }
});
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('snippet').textContent ?? '');
    $('copy').textContent = 'Copied';
  } catch {
    getSelection()?.selectAllChildren($('snippet')); // blocked: leave it ready for Ctrl+C
    $('copy').textContent = 'Selected';
  }
  setTimeout(() => ($('copy').textContent = 'Copy'), 1500);
});
sprite.addEventListener('click', () => {
  clearTimeout(reacting);
  $('speech').ariaLive = 'polite';
  $('speech').textContent =
    history[Number(slider.value)]?.level === 1 ? '*wobble*' : REACTIONS[pets++ % REACTIONS.length];
  animate('hop');
  reacting = setTimeout(() => {
    reacting = undefined;
    $('speech').ariaLive = 'off';
    show(Number(slider.value));
  }, 2000);
});
play.addEventListener('click', () => (timer === undefined ? start() : stop()));
slider.addEventListener('input', () => {
  stop();
  show(Number(slider.value));
});

$('forms').replaceChildren(
  ...STAGES.map((stage) => {
    const item = document.createElement('li');
    const pet = { ...createPet('Nova', '2026-01-01', stage.branch), level: stage.minLevel };
    item.innerHTML = renderPetSpriteSvg(pet);
    const title = document.createElement('strong');
    title.textContent = stage.title;
    title.style.color = ACCENTS[stage.id];
    item.append(title, HOW[stage.id]);
    return item;
  }),
);

$('items').replaceChildren(
  ...WEARABLE_IDS.map((id) => {
    const [name, how] = ITEMS[id] ?? [id, ''];
    const item = document.createElement('li');
    item.dataset.id = id;
    const pet = { ...createPet('Nova', '2026-01-01'), level: 5 };
    pet.achievements = [{ id, unlockedOn: '2026-01-01' }];
    item.innerHTML = renderPetSpriteSvg(pet);
    const title = document.createElement('strong');
    title.textContent = name;
    item.append(title, how);
    return item;
  }),
);

sprite.innerHTML = renderPetSpriteSvg(createPet('Nova', '2026-01-01'));
$('speech').textContent = 'awaiting first push.';

if (location.hostname === 'gitagotchi.vercel.app') {
  const counter = document.createElement('script');
  counter.src = '/_vercel/insights/script.js';
  document.head.append(counter);
}

const first =
  /^\/@([a-z\d-]+)$/i.exec(location.pathname)?.[1] ??
  new URLSearchParams(location.search).get('user') ??
  DEFAULT_USER;
input.value = first;
if (!(await lookUp(first))) {
  load(demoEvents(new Date()), 'you', new Date());
  $('status').append(' Showing a made-up pet for now.');
}
