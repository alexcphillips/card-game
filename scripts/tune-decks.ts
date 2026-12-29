// Finds a stronger version of each hero's ready-made deck, for the hard opponent (content/hard-decks.json).
// For one deck it plays variants with some cards swapped, works out how much each card moves the win rate, swaps
// the weakest for the strongest, and keeps the result only if it wins more against every ready-made deck.
// Usage: npx tsx scripts/tune-decks.ts <out file> <deckId...>    (about two minutes a deck)
import { writeFileSync } from 'node:fs';
import { AI_STYLES, playOut } from '../src/game/ai';
import { DECK_SIZE, copyLimit, deckBreaks } from '../src/game/colors';
import { DECKS, card, deck, hero } from '../src/game/content';
import { createGame } from '../src/game/engine';
import { legalCards } from '../src/game/saved-decks';
import type { DeckDef } from '../src/game/types';

const ROUNDS = 2;
const VARIANTS = 1200;
const SWAPS_IN_A_VARIANT = 9;
/** Matches a changed deck plays before it is believed. */
const PROOF = 312;
const PROOF_MARGIN = 0.02;
/** Pulls a card's measured worth toward zero, so a card seen in few matches isn't trusted. */
const RIDGE = 40;
/** A deck keeps enough cheap cards, whatever the numbers say. */
const CHEAP_COST = 3;
const MIN_CHEAP = 14;
const TRY_SWAPS = [2, 4, 7, 11];

type Counts = Map<string, number>;
const field = Object.keys(DECKS);
const styleOf = (d: DeckDef) => AI_STYLES[hero(d.heroId).faction]!;

let seed = 1;
const random = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296;
};
const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!;

const toDeck = (base: DeckDef, counts: Counts): DeckDef => ({
  ...base,
  cards: [...counts].filter(([, n]) => n > 0).map(([id, count]) => ({ id, count })).sort((a, b) => card(a.id).cost - card(b.id).cost || a.id.localeCompare(b.id)),
});
const toCounts = (d: DeckDef): Counts => new Map(d.cards.map((e) => [e.id, e.count]));
const cheap = (counts: Counts): number => [...counts].reduce((n, [id, c]) => n + (card(id).cost <= CHEAP_COST ? c : 0), 0);

/** 1 for a win, a half for a draw. `first` puts the deck on side 0. */
function result(mine: DeckDef, foeId: string, s: number, first: boolean): number {
  const foe = deck(foeId);
  const end = playOut(createGame(first ? [mine, foe] : [foe, mine], s), first ? [styleOf(mine), styleOf(foe)] : [styleOf(foe), styleOf(mine)]);
  return end.winner === 'draw' || end.winner === null ? 0.5 : (end.winner === 0) === first ? 1 : 0;
}

const winRate = (d: DeckDef, from: number): number => {
  let won = 0;
  for (let i = 0; i < PROOF; i++) won += result(d, field[i % field.length]!, from + i, Math.floor(i / field.length) % 2 === 0);
  return won / PROOF;
};

/** Each card's worth: how much one more copy moves the win rate, by ridge regression solved a card at a time. */
function worth(samples: { counts: Counts; won: number }[], ids: string[]): Map<string, number> {
  const mean = samples.reduce((n, s) => n + s.won, 0) / samples.length;
  const means = ids.map((id) => samples.reduce((n, s) => n + (s.counts.get(id) ?? 0), 0) / samples.length);
  const weight = ids.map(() => 0);
  const left = samples.map((s) => s.won - mean);
  const columns = ids.map((id, i) => samples.map((s) => (s.counts.get(id) ?? 0) - means[i]!));
  for (let pass = 0; pass < 30; pass++) {
    columns.forEach((column, i) => {
      let along = 0;
      let square = 0;
      column.forEach((x, k) => {
        along += x * (left[k]! + x * weight[i]!);
        square += x * x;
      });
      const next = along / (square + RIDGE);
      column.forEach((x, k) => (left[k]! += x * (weight[i]! - next)));
      weight[i] = next;
    });
  }
  return new Map(ids.map((id, i) => [id, weight[i]!]));
}

function tune(base: DeckDef): { deck: DeckDef; before: number; after: number } {
  const ids = legalCards(hero(base.heroId)).map((def) => def.id);
  let best = base;
  let before = 0;
  let after = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const samples = Array.from({ length: VARIANTS }, (_, i) => {
      const counts = toCounts(best);
      for (let k = 0; k < SWAPS_IN_A_VARIANT; k++) {
        const out = pick([...counts].filter(([, n]) => n > 0))[0];
        const into = pick(ids.filter((id) => id !== out && (counts.get(id) ?? 0) < copyLimit(card(id))));
        counts.set(out, counts.get(out)! - 1);
        counts.set(into, (counts.get(into) ?? 0) + 1);
      }
      return { counts, won: result(toDeck(base, counts), pick(field), 10_000 * (round + 1) + i, i % 2 === 0) };
    });
    const value = worth(samples, ids);
    const proof = 500_000 * (round + 1);
    let score = winRate(best, proof);
    if (round === 0) before = score;
    for (const swaps of TRY_SWAPS) {
      const counts = toCounts(best);
      for (let k = 0; k < swaps; k++) {
        const out = [...counts].filter(([, n]) => n > 0).sort((a, b) => value.get(a[0])! - value.get(b[0])!)[0]![0];
        const mustBeCheap = cheap(counts) - (card(out).cost <= CHEAP_COST ? 1 : 0) < MIN_CHEAP;
        const into = ids
          .filter((id) => id !== out && (counts.get(id) ?? 0) < copyLimit(card(id)) && (!mustBeCheap || card(id).cost <= CHEAP_COST))
          .sort((a, b) => value.get(b)! - value.get(a)!)[0];
        if (!into || value.get(into)! <= value.get(out)!) break;
        counts.set(out, counts.get(out)! - 1);
        counts.set(into, (counts.get(into) ?? 0) + 1);
      }
      const candidate = toDeck(base, counts);
      const wins = winRate(candidate, proof);
      if (wins > score + PROOF_MARGIN) [best, score] = [candidate, wins];
    }
    after = score;
  }
  const size = best.cards.reduce((n, e) => n + e.count, 0);
  if (size !== DECK_SIZE || deckBreaks(hero(best.heroId), best.cards, card).length > 0) throw new Error(`${base.id} came out illegal`);
  return { deck: { ...best, id: `hard-${base.id}` }, before, after };
}

const [out, ...names] = process.argv.slice(2);
if (!out || names.length === 0) throw new Error('Usage: tune-decks.ts <out file> <deckId...>');
const done: DeckDef[] = [];
for (const id of names) {
  const { deck: tuned, before, after } = tune(deck(id));
  done.push(tuned);
  writeFileSync(out, JSON.stringify(done));
  console.log(`${id}: ${(before * 100).toFixed(0)}% to ${(after * 100).toFixed(0)}% against the ready-made decks`);
}
