import { describe, expect, it } from 'vitest';
import { AI_STYLES, playOut } from './ai';
import { DECKS, hero } from './content';
import { createGame } from './engine';

const AI_MATCHES_TIMEOUT_MS = 60_000;
const styleOf = (deckId: string) => AI_STYLES[hero(DECKS[deckId]!.heroId).faction]!;

describe('ai levels', () => {
  it('gets stronger with each level', () => {
    const ids = Object.keys(DECKS);
    const wins = (a: 'normal' | 'hard', b: 'easy' | 'normal', games: number): number => {
      let won = 0;
      for (let i = 0; i < games; i++) {
        // Each deck meets itself, so the level is the only difference.
        const id = ids[i % ids.length]!;
        if (playOut(createGame([id, id], i + 1), [styleOf(id), styleOf(id)], 200, [a, b]).winner === 0) won++;
      }
      return won / games;
    };
    expect(wins('normal', 'easy', 48)).toBeGreaterThan(0.6);
    expect(wins('hard', 'normal', 60)).toBeGreaterThan(0.5);
  }, AI_MATCHES_TIMEOUT_MS);
});
