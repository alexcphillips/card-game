// A match against the computer written down as it is played: the decks, the seed and every action, which is enough to
// play it again exactly, and what the log said, which stays readable after the cards have changed. No DOM in here.
import type { Level } from './ai';
import { applyAction, createGame } from './engine';
import type { Action, DeckDef, GameState, LogEntry, PlayerId } from './types';

/** `gave-up` is a loss that was left before it was played out. */
export type RecordResult = 'win' | 'draw' | 'loss' | 'gave-up';

export interface MatchRecord {
  id: string;
  /** When it began. */
  at: number;
  /** Stands for the cards it was played with. `mixed` when they changed before it ended, so it can't be played again. */
  version: string;
  mixed?: boolean;
  level: Level;
  /** Whole decks and not their names, since a ready-made deck may change. The player's own is first. */
  decks: [DeckDef, DeckDef];
  seed: number;
  actions: Action[];
  story: { turn: number; player: PlayerId; text: string }[];
  /** Null until it is over. */
  end: { result: RecordResult; turn: number; health: [number, number] } | null;
}

export const newRecord = (about: Pick<MatchRecord, 'id' | 'at' | 'version' | 'level' | 'decks' | 'seed'>): MatchRecord => ({ ...about, actions: [], story: [], end: null });

/** Writes down an action that has just been done, and the turn it was done in. */
export function writeDown(record: MatchRecord, turn: number, action: Action, news: LogEntry[]): void {
  record.actions.push(action);
  for (const { player, text } of news) record.story.push({ turn, player, text });
}

export function closeRecord(record: MatchRecord, state: GameState): void {
  const { winner } = state;
  const result = winner === null ? 'gave-up' : winner === 'draw' ? 'draw' : winner === 0 ? 'win' : 'loss';
  record.end = { result, turn: state.turn, health: [state.players[0].health, state.players[1].health] };
}

/** Plays it again to where it ended. Throws or ends elsewhere when the rules or cards are no longer the same. */
export function replay(record: MatchRecord): GameState {
  const state = createGame(record.decks, record.seed);
  for (const action of record.actions) applyAction(state, action);
  return state;
}

/** Whether this is a finished record, as far as a reader depends on it. */
export function isRecord(raw: unknown): raw is MatchRecord {
  const r = raw as Partial<MatchRecord> | null;
  return (
    typeof r === 'object' && r !== null &&
    typeof r.id === 'string' && /^[0-9a-f-]{36}$/.test(r.id) &&
    typeof r.at === 'number' && typeof r.seed === 'number' && typeof r.version === 'string' && typeof r.level === 'string' &&
    Array.isArray(r.decks) && r.decks.length === 2 && r.decks.every((d) => typeof d?.id === 'string' && Array.isArray(d.cards)) &&
    Array.isArray(r.actions) && Array.isArray(r.story) &&
    typeof r.end === 'object' && r.end !== null && ['win', 'draw', 'loss', 'gave-up'].includes(r.end.result)
  );
}
