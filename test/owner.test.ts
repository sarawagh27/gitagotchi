import { describe, expect, it } from 'vitest';
import { parsePetState, petFor } from '../src/pet/pet.js';
import { newPet } from './helpers.js';

const DAY = '2026-03-01';

describe('petFor', () => {
  const saved = { ...newPet(), owner: 'octocat', xp: 500, seenEventIds: ['1'] };

  it("hatches a fresh pet when the saved one is someone else's", () => {
    const { pet, hatching } = petFor(saved, 'hubot', 'Pixel', DAY);
    expect(hatching).toBe(true);
    expect(pet).toMatchObject({ owner: 'hubot', name: 'Pixel', xp: 0, seenEventIds: [] });
  });

  it('keeps the pet for its owner, ignoring case', () => {
    const { pet, hatching } = petFor(saved, 'OctoCat', 'Pixel', DAY);
    expect(hatching).toBe(false);
    expect(pet).toMatchObject({ name: 'Nova', xp: 500 });
  });

  it('adopts a pet saved before owners were recorded', () => {
    const { pet, hatching } = petFor({ ...newPet(), xp: 40 }, 'octocat', 'Pixel', DAY);
    expect(hatching).toBe(false);
    expect(pet).toMatchObject({ owner: 'octocat', xp: 40 });
  });

  it('hatches when nothing is saved', () => {
    expect(petFor(undefined, 'octocat', 'Pixel', DAY).hatching).toBe(true);
  });

  it('survives a save and reload', () => {
    expect(parsePetState(JSON.parse(JSON.stringify(saved))).owner).toBe('octocat');
  });
});
