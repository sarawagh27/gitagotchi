import { USERNAME_RE } from '../src/config.js';
import { demoEvents } from '../src/demo.js';
import { GitHubApiError, RateLimitError } from '../src/errors.js';
import { recentActivity } from '../src/github/activity.js';
import { GitHubClient } from '../src/github/client.js';
import { STAGES, stageForLevel, type StageId } from '../src/pet/mechanics.js';
import { chooseMessage } from '../src/pet/personality.js';
import { createPet } from '../src/pet/pet.js';
import { COUNT_FIELDS, type ActivityEvent, type PetState } from '../src/pet/types.js';
import { replay } from '../src/replay.js';
import { ACCENTS, renderPetSpriteSvg, renderPetSvg } from '../src/svg/renderer.js';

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

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('form');
const input = $<HTMLInputElement>('user');
const hatch = $<HTMLButtonElement>('hatch');
const slider = $<HTMLInputElement>('day');
const play = $<HTMLButtonElement>('play');
const sprite = $('sprite');

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const client = new GitHubClient({
  maxRetries: 0,
  fetchImpl: (url, init) => fetch(url, init), // browsers reject fetch called as a method
});

// GitHub Pages can't run the pet server, so the one-line snippet only shows where it can.
const hasServer = !location.hostname.endsWith('.github.io');

let owner = '';
let history: PetState[] = [];
let timer: ReturnType<typeof setInterval> | undefined;
let drawn = '';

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
    if (evolved) {
      sprite.classList.remove('evolve');
      void sprite.offsetWidth; // restart the animation
      sprite.classList.add('evolve');
    }
  }
  document.documentElement.style.setProperty('--accent', ACCENTS[stage.id]);
  $('speech').textContent = chooseMessage(pet, pet.lastTickDay);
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
  play.textContent = 'Replay';
}

function start(): void {
  clearInterval(timer);
  let index = Number(slider.value) >= DAYS - 1 ? 0 : Number(slider.value);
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
  $('snippet').textContent =
    `[![My Gitagotchi](${url})](${new URL('.', location.href)}?user=${owner})`;
  if (hasServer) $<HTMLImageElement>('card').src = String(url);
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

  if (hasServer && username !== 'you') snippet();

  delete sprite.dataset.stage;
  slider.value = '0';
  if (calm) {
    stop();
    show(DAYS - 1);
  } else start();
}

function explain(error: unknown): string {
  if (
    error instanceof GitHubApiError &&
    (error.status === 403 || error instanceof RateLimitError)
  ) {
    const resetAt = error instanceof RateLimitError ? error.resetAt : undefined;
    const minutes = resetAt && Math.ceil((resetAt.getTime() - Date.now()) / 60_000);
    return `GitHub limits how often this page can look people up. Try again in ${minutes ?? 'a few'} min.`;
  }
  if (error instanceof GitHubApiError && error.status === 404) {
    return 'GitHub has no user with that name. Check the spelling.';
  }
  return 'Could not reach GitHub. Check your connection and try again.';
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
    const { events, complete } = await recentActivity(client, username, DAYS, now);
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
    window.history.replaceState(null, '', `?user=${encodeURIComponent(username)}`);
  }
});
$('one-line').hidden = !hasServer;
$('styles').addEventListener('change', snippet);
$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('snippet').textContent ?? '');
  $('copy').textContent = 'Copied';
  setTimeout(() => ($('copy').textContent = 'Copy'), 1500);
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

sprite.innerHTML = renderPetSpriteSvg(createPet('Nova', '2026-01-01'));
$('speech').textContent = 'awaiting first push.';

const first = new URLSearchParams(location.search).get('user') ?? DEFAULT_USER;
input.value = first;
if (!(await lookUp(first))) {
  load(demoEvents(new Date()), 'you', new Date());
  $('status').append(' Showing a made-up pet for now.');
}
