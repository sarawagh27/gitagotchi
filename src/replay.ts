import { addDays, dayKey, daysBetween } from './dates.js';
import { createPet } from './pet/pet.js';
import type { ActivityEvent, PetState } from './pet/types.js';
import { simulate, type SimulationOptions } from './simulation.js';

const DAY_MS = 86_400_000;

/** Relive the last `days` days: the pet as it was at the end of each day, oldest first. */
export function replay(
  name: string,
  events: ActivityEvent[],
  days: number,
  { now, timeZone }: SimulationOptions,
): PetState[] {
  const today = dayKey(now, timeZone);
  const start = addDays(today, 1 - days);
  let left = events.filter((e) => {
    const day = dayKey(e.at, timeZone);
    return day >= start && day <= today;
  });

  let pet = createPet(name, start);
  const history: PetState[] = [];
  for (let daysAgo = days - 1; daysAgo >= 0; daysAgo--) {
    const then = new Date(now.getTime() - daysAgo * DAY_MS);
    const day = dayKey(then, timeZone);
    const due = left.filter((e) => daysBetween(dayKey(e.at, timeZone), day) >= 0);
    left = left.filter((e) => !due.includes(e));
    pet = simulate(pet, due, { now: then, timeZone }).state;
    history.push(pet);
  }
  return history;
}
