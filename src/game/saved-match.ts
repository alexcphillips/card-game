// The match in progress in its saved form, so closing the page doesn't lose it. No DOM in here.
import { LEVELS } from './ai';
import type { Level } from './ai';
import { CARDS, HEROES, LANDS, UPGRADES } from './content';
import type { MatchRecord } from './record';
import type { GameState } from './types';

/** Raised when what a match holds changes. A match saved in another version is dropped: it is one match, not progress. */
export const SAVED_MATCH_VERSION = 2;

export interface SavedMatch {
  state: GameState;
  level: Level;
  /** The match written down so far. One begun before there were any has none. */
  record?: MatchRecord;
}

export const serializeMatch = (match: SavedMatch): string => JSON.stringify({ version: SAVED_MATCH_VERSION, ...match });

/** Whether everything the match names still exists, so a content change can't leave a match that breaks later. */
function known(state: GameState): boolean {
  const cards = (ids: string[]): boolean => ids.every((id) => CARDS[id] !== undefined);
  const drafted = state.draft?.options ?? [];
  return (
    state.players.length === 2 &&
    state.players.every(
      (p) =>
        HEROES[p.heroId] !== undefined &&
        LANDS[p.landId] !== undefined &&
        [p.deck, p.hand, p.traps, p.graveyard].every(cards) &&
        cards(p.board.map((u) => u.cardId)) &&
        cards(p.artifacts.map((a) => a.cardId)) &&
        (p.keptUpgrade === undefined || UPGRADES[p.keptUpgrade] !== undefined) &&
        (p.lasting ?? []).every((b) => CARDS[b.cardId] !== undefined && (b.upgrade === undefined || UPGRADES[b.upgrade] !== undefined)) &&
        typeof p.tally.sprung === 'number',
    ) &&
    (state.draft?.kind === 'upgrade' ? drafted.every((id) => UPGRADES[id] !== undefined) : cards(drafted)) &&
    Array.isArray(state.log)
  );
}

export function parseMatch(text: string | null): SavedMatch | null {
  if (!text) return null;
  try {
    const { version, state, level, record } = JSON.parse(text) as { version: number } & SavedMatch;
    if (version !== SAVED_MATCH_VERSION || !LEVELS.includes(level) || state.winner !== null || !known(state)) return null;
    return { state, level, ...(record ? { record } : {}) };
  } catch {
    return null;
  }
}
