// Decks a player has built: which cards a hero may use, and the saved form of a deck. No DOM in here;
// the UI does the reading and writing of storage.
import { colorsOf, DECK_SIZE, MAX_COPIES } from './colors';
import { CARDS, DECKS, HEROES } from './content';
import type { CardDef, DeckDef, HeroDef } from './types';

/** Raised when the saved form changes; an older save is then converted in `parseSavedDecks`. */
export const SAVED_DECKS_VERSION = 1;
export const DECK_NAME_MAX = 30;
const CUSTOM_PREFIX = 'custom-';

/** Every card this hero's decks may hold, cheapest first. */
export function legalCards(heroDef: HeroDef): CardDef[] {
  const heroColors = colorsOf(heroDef);
  return Object.values(CARDS)
    .filter((def) => !def.token && colorsOf(def).every((c) => heroColors.includes(c)))
    .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
}

export const deckSize = (deck: DeckDef): number => deck.cards.reduce((n, entry) => n + entry.count, 0);

/**
 * A new deck for the hero, starting from that hero's ready-made deck when there is one. With `owned`, it
 * holds no more copies of a card than the player has, so it may start short.
 */
export function newDeck(heroDef: HeroDef, existing: DeckDef[], owned?: (cardId: string) => number): DeckDef {
  const starter = Object.values(DECKS).find((d) => d.heroId === heroDef.id);
  const taken = existing.map((d) => Number(d.id.slice(CUSTOM_PREFIX.length))).filter(Number.isFinite);
  return {
    id: `${CUSTOM_PREFIX}${Math.max(0, ...taken) + 1}`,
    name: `${heroDef.name} deck`,
    heroId: heroDef.id,
    blurb: '',
    cards: (starter?.cards ?? [])
      .map((entry) => ({ id: entry.id, count: owned ? Math.min(entry.count, owned(entry.id)) : entry.count }))
      .filter((entry) => entry.count > 0),
  };
}

/**
 * Adds one copy (or takes one away, with -1) within the deck size and `limit`: the copy limit, or fewer when
 * the player owns fewer. Returns whether it changed.
 */
export function changeCount(deck: DeckDef, cardId: string, by: 1 | -1, limit = MAX_COPIES): boolean {
  const entry = deck.cards.find((e) => e.id === cardId);
  const count = entry?.count ?? 0;
  if (by === 1 && (count >= Math.min(limit, MAX_COPIES) || deckSize(deck) >= DECK_SIZE)) return false;
  if (by === -1 && count === 0) return false;
  if (!entry) deck.cards.push({ id: cardId, count: 1 });
  else entry.count += by;
  deck.cards = deck.cards.filter((e) => e.count > 0);
  return true;
}

export function serializeSavedDecks(decks: DeckDef[]): string {
  return JSON.stringify({ version: SAVED_DECKS_VERSION, decks });
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * Reads saved decks back. Anything it can't trust is dropped, not repaired by guessing: a deck whose hero is
 * gone, a card that no longer exists or that the hero can't use, a copy count out of range. A deck left
 * short by that still loads, so the player can finish it in the builder.
 */
export function parseSavedDecks(text: string | null): DeckDef[] {
  if (!text) return [];
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isRecord(saved) || saved.version !== SAVED_DECKS_VERSION || !Array.isArray(saved.decks)) return [];
  const decks: DeckDef[] = [];
  for (const raw of saved.decks as unknown[]) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.heroId !== 'string' || !Array.isArray(raw.cards)) continue;
    const heroDef = HEROES[raw.heroId];
    if (!heroDef || !raw.id.startsWith(CUSTOM_PREFIX) || decks.some((d) => d.id === raw.id)) continue;
    const allowed = new Set(legalCards(heroDef).map((def) => def.id));
    const cards: DeckDef['cards'] = [];
    for (const entry of raw.cards as unknown[]) {
      if (!isRecord(entry) || typeof entry.id !== 'string' || !allowed.has(entry.id)) continue;
      const count = entry.count;
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > MAX_COPIES) continue;
      if (cards.some((c) => c.id === entry.id)) continue;
      cards.push({ id: entry.id, count });
    }
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, DECK_NAME_MAX) : `${heroDef.name} deck`;
    decks.push({ id: raw.id, name, heroId: heroDef.id, blurb: '', cards });
  }
  return decks;
}
