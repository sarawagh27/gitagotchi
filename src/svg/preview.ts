import { crc32, deflateSync } from 'node:zlib';
import { moodOf, stageForLevel } from '../pet/mechanics.js';
import type { PetState } from '../pet/types.js';
import { ACCENTS } from './renderer.js';
import { buildSprite, GRID } from './sprites.js';

const WIDTH = 1200;
const HEIGHT = 630;
const PIXEL = 32;
const GROUND = 460;

type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const mix = (a: Rgb, b: Rgb, share: number) =>
  a.map((v, i) => Math.round(v * share + b[i] * (1 - share))) as Rgb;

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** The pet on its ground as a PNG, because social sites don't show SVG previews. */
export function renderPreviewPng(state: PetState): Buffer {
  const stage = stageForLevel(state.level, state.branch).id;
  const accent = rgb(ACCENTS[stage]);
  const row = 1 + WIDTH * 3; // each PNG row starts with a filter byte, 0 for none
  const raw = Buffer.alloc(row * HEIGHT);
  const fill = (x: number, y: number, w: number, h: number, color: Rgb) => {
    for (let py = y; py < y + h; py++) {
      for (let px = x; px < x + w; px++) raw.set(color, py * row + 1 + px * 3);
    }
  };

  const ground = mix(accent, [74, 68, 88], 0.78);
  fill(0, 0, WIDTH, GROUND, mix(accent, [255, 255, 255], 0.42));
  fill(0, GROUND, WIDTH, HEIGHT - GROUND, ground);
  const left = (WIDTH - GRID * PIXEL) / 2;
  const top = GROUND + 2 * PIXEL - GRID * PIXEL;
  fill(left + 3 * PIXEL, GROUND + PIXEL, 10 * PIXEL, 1.5 * PIXEL, mix(ground, [0, 0, 0], 0.7));
  const earned = state.achievements.map(({ id }) => id);
  for (const { x, y, color } of buildSprite(stage, moodOf(state.stats), earned)) {
    fill(left + x * PIXEL, top + y * PIXEL, PIXEL, PIXEL, rgb(color));
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH);
  header.writeUInt32BE(HEIGHT, 4);
  header.set([8, 2], 8); // 8 bits per channel, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
