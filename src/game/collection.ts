// What a player owns: cards, gold and shards; card packs, chests and crafting; and what a match pays. No DOM in here; the UI reads and
// writes storage and supplies the random numbers.
import { LEVELS } from './ai';
import type { Level } from './ai';
import { MAX_COPIES, copyLimit } from './colors';
import { CARDS, DECKS, HEROES, currentHeroId } from './content';
import { countMatch, goalDef, goalsFor } from './goals';
import type { DailyGoals, MatchReport } from './goals';
import type { CardDef, DeckDef, Rarity } from './types';

/**
 * Raised when the saved form changes; an older save is then converted in `parseProfile`.
 * 2: adds the difficulty and the daily goals. A version 1 profile gets Normal and that day's goals.
 * 3: adds the unlocked heroes. An older profile gets the free ones and any hero the player had built a deck for.
 * 4: adds shards, the wins toward the next chest and the chests waiting. An older profile starts with none.
 */
export const PROFILE_VERSION = 4;
/** The first version that says which heroes are unlocked. */
const HEROES_SINCE = 3;
/** Free in the versions before that, and priced since: a profile that old keeps them. */
const ONCE_FREE = ['grave-warden'];
const readable = (version: unknown): version is number => typeof version === 'number' && Number.isInteger(version) && version >= 1 && version <= PROFILE_VERSION;

export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'epic'];
export const RARITY_NAMES: Record<Rarity, string> = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', epic: 'Epic' };

export const PACK_PRICE = 100;
export const PACK_SIZE = 5;
/** Out of 100, for every card of a pack but the last. */
const PACK_ODDS: Record<Rarity, number> = { common: 60, uncommon: 27, rare: 10, epic: 3 };
/** The last card of a pack is always rare or better. */
const LAST_CARD_ODDS: Record<Rarity, number> = { common: 0, uncommon: 0, rare: 85, epic: 15 };
/** Shards to craft one copy of a card. A legendary costs what its rarity does. */
export const CRAFT_COST: Record<Rarity, number> = { common: 25, uncommon: 50, rare: 125, epic: 500 };
/** Shards for a card found when every card of its rarity is complete: 40% of what crafting one costs. */
export const DUPLICATE_SHARDS: Record<Rarity, number> = { common: 10, uncommon: 20, rare: 50, epic: 200 };

/** Wins that earn a chest. They don't have to be in a row. */
export const WINS_PER_CHEST = 5;
/** Shards in every chest, beside its card: enough that crafting starts long before a rarity is complete. */
export const CHEST_SHARDS = 50;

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
  /** What crafting costs. One kind for every color. */
  shards: number;
  /** Wins toward the next chest, always fewer than a chest takes. */
  chestWins: number;
  /** Chests earned and not opened yet. */
  chests: number;
  /** Copies owned by card id. A card that isn't here isn't owned. */
  owned: Record<string, number>;
  /** The heroes the player can play as, by id. */
  heroes: string[];
  /** The opponent's difficulty, as last chosen. */
  level: Level;
  goals: DailyGoals;
}

/** Every card a player can own: all but the tokens. */
export const collectible = (): CardDef[] => Object.values(CARDS).filter((def) => !def.token);

export const ownedCount = (profile: Profile, cardId: string): number => profile.owned[cardId] ?? 0;

/** The heroes everyone has: one for each color, with its simplest ability. */
export const freeHeroes = (): string[] => Object.values(HEROES).filter((h) => h.price === undefined).map((h) => h.id);

export const heroUnlocked = (profile: Profile, heroId: string): boolean => profile.heroes.includes(heroId);

export function canUnlock(profile: Profile, heroId: string): boolean {
  const price = HEROES[heroId]?.price;
  return price !== undefined && !heroUnlocked(profile, heroId) && profile.gold >= price;
}

/** Pays for a hero and adds them to the profile. */
export function unlockHero(profile: Profile, heroId: string): void {
  if (!canUnlock(profile, heroId)) throw new Error(`Can't unlock ${heroId}`);
  profile.gold -= HEROES[heroId]!.price!;
  profile.heroes.push(heroId);
}

export function newProfile(): Profile {
  const owned: Record<string, number> = {};
  for (const deckId of STARTER_DECKS) {
    for (const entry of DECKS[deckId]?.cards ?? []) owned[entry.id] = Math.max(owned[entry.id] ?? 0, entry.count);
  }
  return { gold: STARTING_GOLD, shards: 0, chestWins: 0, chests: 0, owned, heroes: freeHeroes(), level: 'normal', goals: goalsFor('') };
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
  /** Every card of its rarity was complete: the card became this many shards instead. */
  duplicateShards: number;
}

export const canBuyPack = (profile: Profile): boolean => profile.gold >= PACK_PRICE;

/**
 * Finds one card and adds it to the profile. Its rarity is rolled first; the card is then drawn from the ones of
 * that rarity the player still lacks copies of, so a finished card never comes up while there is another of its
 * rarity to find. Only when a rarity is complete does a card turn into shards.
 */
function findCard(profile: Profile, odds: Record<Rarity, number>, random: () => number): PackCard {
  const rarity = rollRarity(odds, random);
  const ofRarity = collectible().filter((def) => def.rarity === rarity);
  const wanted = ofRarity.filter((def) => ownedCount(profile, def.id) < copyLimit(def));
  const from = wanted.length > 0 ? wanted : ofRarity;
  const def = from[Math.min(from.length - 1, Math.floor(random() * from.length))]!;
  if (wanted.length > 0) {
    profile.owned[def.id] = ownedCount(profile, def.id) + 1;
    return { cardId: def.id, duplicateShards: 0 };
  }
  profile.shards += DUPLICATE_SHARDS[rarity];
  return { cardId: def.id, duplicateShards: DUPLICATE_SHARDS[rarity] };
}

/** Buys and opens one pack, changing the profile. */
export function openPack(profile: Profile, random: () => number): PackCard[] {
  if (!canBuyPack(profile)) throw new Error('Not enough gold for a pack');
  profile.gold -= PACK_PRICE;
  return Array.from({ length: PACK_SIZE }, (_, slot) => findCard(profile, slot === PACK_SIZE - 1 ? LAST_CARD_ODDS : PACK_ODDS, random));
}

/** Opens one of the chests waiting, changing the profile: a card at a pack's normal odds, and shards. Returns the card. */
export function openChest(profile: Profile, random: () => number): PackCard {
  if (profile.chests < 1) throw new Error('No chest to open');
  profile.chests -= 1;
  profile.shards += CHEST_SHARDS;
  return findCard(profile, PACK_ODDS, random);
}

/** The shards one more copy of the card costs, or null when it can't be crafted: a token, or every copy is owned. */
export function craftCost(profile: Profile, cardId: string): number | null {
  const def = CARDS[cardId];
  if (!def || def.token || !def.rarity || ownedCount(profile, cardId) >= copyLimit(def)) return null;
  return CRAFT_COST[def.rarity];
}

export function canCraft(profile: Profile, cardId: string): boolean {
  const cost = craftCost(profile, cardId);
  return cost !== null && profile.shards >= cost;
}

/** Pays for one copy of the card and adds it to the profile. */
export function craftCard(profile: Profile, cardId: string): void {
  if (!canCraft(profile, cardId)) throw new Error(`Can't craft ${cardId}`);
  profile.shards -= craftCost(profile, cardId)!;
  profile.owned[cardId] = ownedCount(profile, cardId) + 1;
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
  /** After a win, the wins toward the chest with this one counted; all of them when it earned the chest. */
  chestWins: number | null;
}

/** Counts a win toward the next chest. Returns the count the win reached. */
function countWin(profile: Profile): number {
  const wins = profile.chestWins + 1;
  profile.chestWins = wins % WINS_PER_CHEST;
  if (wins === WINS_PER_CHEST) profile.chests += 1;
  return wins;
}

/** Pays the player for a finished match and for any goal it completed, and counts a win toward a chest. */
export function payMatch(profile: Profile, report: MatchReport, level: Level, day: string): MatchPay {
  refreshGoals(profile, day);
  const gold = MATCH_GOLD[level][report.result];
  const goals = countMatch(profile.goals, report).map((goal) => ({ text: goal.text, gold: goal.gold }));
  profile.gold += gold + goals.reduce((n, goal) => n + goal.gold, 0);
  return { gold, goals, chestWins: report.result === 'win' ? countWin(profile) : null };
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
  return readable(version) && typeof gold === 'number' && typeof owned === 'object' && owned !== null;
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

/** A saved whole number, or 0 for anything else. */
const savedCount = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);

/**
 * Reads a saved profile back. With nothing saved, or a save it can't read, the player starts fresh. Cards
 * that no longer exist are dropped and counts are held to the copy limit. `deckHeroes` are the heroes of the saved
 * decks, which a profile from before heroes were unlocked keeps.
 */
export function parseProfile(text: string | null, deckHeroes: string[] = []): Profile {
  if (!text) return newProfile();
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    return newProfile();
  }
  if (typeof saved !== 'object' || saved === null) return newProfile();
  const { version, gold, shards, chestWins, chests, owned, heroes, level, goals } = saved as Record<string, unknown>;
  if (!readable(version) || typeof gold !== 'number' || !Number.isFinite(gold) || typeof owned !== 'object' || owned === null) {
    return newProfile();
  }
  const kept: Record<string, number> = {};
  /** For copies over the limit of a card that has become legendary since. */
  let repaid = 0;
  for (const [id, count] of Object.entries(owned as Record<string, unknown>)) {
    const def = CARDS[id];
    if (!def || def.token || typeof count !== 'number' || !Number.isInteger(count) || count < 1) continue;
    kept[id] = Math.min(count, copyLimit(def));
    repaid += (Math.min(count, MAX_COPIES) - kept[id]) * DUPLICATE_SHARDS[def.rarity ?? 'common'];
  }
  const had: unknown[] = version < HEROES_SINCE ? [...ONCE_FREE, ...deckHeroes] : Array.isArray(heroes) ? heroes : [];
  return {
    gold: savedCount(gold),
    shards: savedCount(shards) + repaid,
    chestWins: Math.min(savedCount(chestWins), WINS_PER_CHEST - 1),
    chests: savedCount(chests),
    owned: kept,
    heroes: [...new Set([...freeHeroes(), ...had.filter((id) => typeof id === 'string').map(currentHeroId).filter((id) => HEROES[id] !== undefined)])],
    level: LEVELS.find((l) => l === level) ?? 'normal',
    goals: parseGoals(goals),
  };
}
