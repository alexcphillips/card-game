// What a player owns: cards and gold, card packs, and what a match pays. No DOM in here; the UI reads and
// writes storage and supplies the random numbers.
import { LEVELS } from './ai';
import type { Level } from './ai';
import { copyLimit } from './colors';
import { CARDS, DECKS } from './content';
import { countMatch, goalDef, goalsFor } from './goals';
import type { DailyGoals, MatchReport } from './goals';
import type { CardDef, DeckDef, Rarity } from './types';

/**
 * Raised when the saved form changes; an older save is then converted in `parseProfile`.
 * 2: adds the difficulty and the daily goals. A version 1 profile gets Normal and that day's goals.
 */
export const PROFILE_VERSION = 2;

export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'epic'];
export const RARITY_NAMES: Record<Rarity, string> = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', epic: 'Epic' };

export const PACK_PRICE = 100;
export const PACK_SIZE = 5;
/** Out of 100, for every card of a pack but the last. */
const PACK_ODDS: Record<Rarity, number> = { common: 60, uncommon: 27, rare: 10, epic: 3 };
/** The last card of a pack is always rare or better. */
const LAST_CARD_ODDS: Record<Rarity, number> = { common: 0, uncommon: 0, rare: 85, epic: 15 };
/** Gold paid back for a card the player already has every copy of. */
export const DUPLICATE_GOLD: Record<Rarity, number> = { common: 5, uncommon: 10, rare: 25, epic: 60 };

/** A harder opponent pays more for a win. A loss pays the same at every level, so losing on purpose gains nothing. */
export const MATCH_GOLD: Record<Level, { win: number; draw: number; loss: number }> = {
  easy: { win: 35, draw: 25, loss: 20 },
  normal: { win: 50, draw: 30, loss: 20 },
  hard: { win: 80, draw: 40, loss: 20 },
};
export const STARTING_GOLD = 200;
/** A new player owns the cards of these ready-made decks. */
export const STARTER_DECKS = ['red-rush', 'green-growth'];

export interface Profile {
  gold: number;
  /** Copies owned by card id. A card that isn't here isn't owned. */
  owned: Record<string, number>;
  /** The opponent's difficulty, as last chosen. */
  level: Level;
  goals: DailyGoals;
}

/** Every card a player can own: all but the tokens. */
export const collectible = (): CardDef[] => Object.values(CARDS).filter((def) => !def.token);

export const ownedCount = (profile: Profile, cardId: string): number => profile.owned[cardId] ?? 0;

export function newProfile(): Profile {
  const owned: Record<string, number> = {};
  for (const deckId of STARTER_DECKS) {
    for (const entry of DECKS[deckId]?.cards ?? []) owned[entry.id] = Math.max(owned[entry.id] ?? 0, entry.count);
  }
  return { gold: STARTING_GOLD, owned, level: 'normal', goals: goalsFor('') };
}

/** Whether the player has every copy the deck asks for. */
export const ownsDeck = (profile: Profile, deck: DeckDef): boolean => deck.cards.every((entry) => ownedCount(profile, entry.id) >= entry.count);

function rollRarity(odds: Record<Rarity, number>, random: () => number): Rarity {
  let roll = random() * 100;
  for (const rarity of RARITIES) {
    roll -= odds[rarity];
    if (roll < 0) return rarity;
  }
  return 'epic';
}

export interface PackCard {
  cardId: string;
  /** The player already had every copy: the card became this much gold instead. */
  duplicateGold: number;
}

export const canBuyPack = (profile: Profile): boolean => profile.gold >= PACK_PRICE;

/**
 * Buys and opens one pack, changing the profile. Each card's rarity is rolled first; the card is then drawn
 * from the ones of that rarity the player still lacks copies of, so a pack never repeats a finished card
 * while there is another of its rarity to find. Only when a rarity is complete does a card turn into gold.
 */
export function openPack(profile: Profile, random: () => number): PackCard[] {
  if (!canBuyPack(profile)) throw new Error('Not enough gold for a pack');
  profile.gold -= PACK_PRICE;
  const all = collectible();
  const pack: PackCard[] = [];
  for (let slot = 0; slot < PACK_SIZE; slot++) {
    const rarity = rollRarity(slot === PACK_SIZE - 1 ? LAST_CARD_ODDS : PACK_ODDS, random);
    const ofRarity = all.filter((def) => def.rarity === rarity);
    const wanted = ofRarity.filter((def) => ownedCount(profile, def.id) < copyLimit(def));
    const from = wanted.length > 0 ? wanted : ofRarity;
    const def = from[Math.min(from.length - 1, Math.floor(random() * from.length))]!;
    if (wanted.length > 0) {
      profile.owned[def.id] = ownedCount(profile, def.id) + 1;
      pack.push({ cardId: def.id, duplicateGold: 0 });
    } else {
      profile.gold += DUPLICATE_GOLD[rarity];
      pack.push({ cardId: def.id, duplicateGold: DUPLICATE_GOLD[rarity] });
    }
  }
  return pack;
}

/** Gives the player the day's goals if they still have another day's. Returns whether it changed them. */
export function refreshGoals(profile: Profile, day: string): boolean {
  if (profile.goals.day === day) return false;
  profile.goals = goalsFor(day);
  return true;
}

export interface MatchPay {
  gold: number;
  /** Goals the match completed, each with its own gold on top. */
  goals: { text: string; gold: number }[];
}

/** Pays the player for a finished match and for any goal it completed. */
export function payMatch(profile: Profile, report: MatchReport, level: Level, day: string): MatchPay {
  refreshGoals(profile, day);
  const gold = MATCH_GOLD[level][report.result];
  const goals = countMatch(profile.goals, report).map((goal) => ({ text: goal.text, gold: goal.gold }));
  profile.gold += gold + goals.reduce((n, goal) => n + goal.gold, 0);
  return { gold, goals };
}

/** Cards owned out of all there are, counting each card once. */
export function collectionProgress(profile: Profile): { owned: number; total: number } {
  const all = collectible();
  return { owned: all.filter((def) => ownedCount(profile, def.id) > 0).length, total: all.length };
}

export function serializeProfile(profile: Profile): string {
  return JSON.stringify({ version: PROFILE_VERSION, ...profile });
}

/** Whether the text is a profile this game can read, for when starting fresh instead would be wrong. */
export function isProfileSave(text: unknown): text is string {
  if (typeof text !== 'string') return false;
  const { version, gold, owned } = JSON.parse(text) as Record<string, unknown>;
  return (version === PROFILE_VERSION || version === 1) && typeof gold === 'number' && typeof owned === 'object' && owned !== null;
}

/** The saved goals, or none for a day that never comes when they can't be read; the day's own then replace them. */
function parseGoals(saved: unknown): DailyGoals {
  const { day, list } = (typeof saved === 'object' && saved !== null ? saved : {}) as { day?: unknown; list?: unknown };
  if (typeof day !== 'string' || !Array.isArray(list)) return goalsFor('');
  const kept: DailyGoals['list'] = [];
  for (const entry of list as { id?: unknown; progress?: unknown }[]) {
    const goal = typeof entry?.id === 'string' ? goalDef(entry.id) : undefined;
    if (!goal || typeof entry.progress !== 'number' || !Number.isFinite(entry.progress)) continue;
    kept.push({ id: goal.id, progress: Math.max(0, Math.min(goal.need, entry.progress)) });
  }
  return { day, list: kept };
}

/**
 * Reads a saved profile back. With nothing saved, or a save it can't read, the player starts fresh. Cards
 * that no longer exist are dropped and counts are held to the copy limit.
 */
export function parseProfile(text: string | null): Profile {
  if (!text) return newProfile();
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    return newProfile();
  }
  if (typeof saved !== 'object' || saved === null) return newProfile();
  const { version, gold, owned, level, goals } = saved as Record<string, unknown>;
  if ((version !== PROFILE_VERSION && version !== 1) || typeof gold !== 'number' || !Number.isFinite(gold) || typeof owned !== 'object' || owned === null) {
    return newProfile();
  }
  const kept: Record<string, number> = {};
  for (const [id, count] of Object.entries(owned as Record<string, unknown>)) {
    const def = CARDS[id];
    if (!def || def.token || typeof count !== 'number' || !Number.isInteger(count) || count < 1) continue;
    kept[id] = Math.min(count, copyLimit(def));
  }
  return {
    gold: Math.max(0, Math.floor(gold)),
    owned: kept,
    level: LEVELS.find((l) => l === level) ?? 'normal',
    goals: parseGoals(goals),
  };
}
