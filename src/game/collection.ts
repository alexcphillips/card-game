// What a player owns: cards and gold, card packs, and what a match pays. No DOM in here; the UI reads and
// writes storage and supplies the random numbers.
import { MAX_COPIES } from './colors';
import { CARDS, DECKS } from './content';
import type { CardDef, DeckDef, Rarity } from './types';

/** Raised when the saved form changes; an older save is then converted in `parseProfile`. */
export const PROFILE_VERSION = 1;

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

export const MATCH_GOLD = { win: 50, draw: 30, loss: 20 } as const;
export const STARTING_GOLD = 200;
/** A new player owns the cards of these ready-made decks. */
export const STARTER_DECKS = ['red-rush', 'green-growth'];

export interface Profile {
  gold: number;
  /** Copies owned by card id. A card that isn't here isn't owned. */
  owned: Record<string, number>;
}

/** Every card a player can own: all but the tokens. */
export const collectible = (): CardDef[] => Object.values(CARDS).filter((def) => !def.token);

export const ownedCount = (profile: Profile, cardId: string): number => profile.owned[cardId] ?? 0;

export function newProfile(): Profile {
  const owned: Record<string, number> = {};
  for (const deckId of STARTER_DECKS) {
    for (const entry of DECKS[deckId]?.cards ?? []) owned[entry.id] = Math.max(owned[entry.id] ?? 0, entry.count);
  }
  return { gold: STARTING_GOLD, owned };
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
    const wanted = ofRarity.filter((def) => ownedCount(profile, def.id) < MAX_COPIES);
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

/** Pays the player for a finished match and returns the gold added. */
export function payMatch(profile: Profile, result: keyof typeof MATCH_GOLD): number {
  profile.gold += MATCH_GOLD[result];
  return MATCH_GOLD[result];
}

/** Cards owned out of all there are, counting each card once. */
export function collectionProgress(profile: Profile): { owned: number; total: number } {
  const all = collectible();
  return { owned: all.filter((def) => ownedCount(profile, def.id) > 0).length, total: all.length };
}

export function serializeProfile(profile: Profile): string {
  return JSON.stringify({ version: PROFILE_VERSION, gold: profile.gold, owned: profile.owned });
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
  const { version, gold, owned } = saved as Record<string, unknown>;
  if (version !== PROFILE_VERSION || typeof gold !== 'number' || !Number.isFinite(gold) || typeof owned !== 'object' || owned === null) {
    return newProfile();
  }
  const kept: Record<string, number> = {};
  for (const [id, count] of Object.entries(owned as Record<string, unknown>)) {
    const def = CARDS[id];
    if (!def || def.token || typeof count !== 'number' || !Number.isInteger(count) || count < 1) continue;
    kept[id] = Math.min(count, MAX_COPIES);
  }
  return { gold: Math.max(0, Math.floor(gold)), owned: kept };
}
