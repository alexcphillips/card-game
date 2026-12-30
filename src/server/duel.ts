// A match between two people, as the server runs it: whose move it is, the clock, and what each of them is told.
// Nothing of Cloudflare in here, so tests can play it. Times are in milliseconds and always passed in.
import { card } from '../game/content';
import { applyAction, cloneState, createGame, decider, other } from '../game/engine';
import type { Action, DeckDef, GameState, LogEntry, PlayerId } from '../game/types';
import { logFor, turnAction, viewFor } from '../game/view';
import { TURN_MS } from '../online/protocol';
import type { RoomEvent, RoomState } from '../online/protocol';

/** An attacker gets at least this long after the blocks, however little was left of the turn. */
const AFTER_BLOCK_MS = 10_000;
/** What an action takes to be shown (match.ts and fx.ts). A clock starts once its player has seen what came before. */
const SHOW = { play: 3000, other: 1200, fight: 620, trap: 2000, fired: 600 };
const SHOW_MAX = 20_000;

export interface DuelSave {
  names: [string, string];
  state: GameState;
  /** When whoever must act runs out of time. */
  deadline: number;
  /** What the active player had left when blockers were asked for. */
  rest: number;
  /** The second player's opening hand choice, when made before the first player's. */
  early: number[] | null;
  /** Until when each player is still being shown what happened. */
  shownUntil: [number, number];
}

/** What to send, and to whom. */
export type Outbox = { to: PlayerId; message: RoomEvent | RoomState }[];

export function newDuel(names: [string, string], decks: [string | DeckDef, string | DeckDef], seed: number, now: number): DuelSave {
  return { names, state: createGame(decks, seed), deadline: now + TURN_MS, rest: 0, early: null, shownUntil: [now, now] };
}

const left = (duel: DuelSave, now: number): number => Math.max(0, duel.deadline - now);

export function stateFor(duel: DuelSave, p: PlayerId, here: boolean, now: number): RoomState {
  const view = viewFor(duel.state, p);
  // Having chosen early is having chosen.
  if (p === 1 && duel.early) view.mulliganed[0] = true;
  // The opponent's choice shows only once both are made.
  view.mulliganed[1] = view.phase !== 'mulligan';
  return { type: 'state', view, foe: duel.names[other(p)], here, left: left(duel, now) };
}

/** Does a player's action, or returns null when it isn't theirs to do or isn't legal. The match is then as it was. */
export function act(duel: DuelSave, p: PlayerId, sent: Action, now: number): Outbox | null {
  const { state } = duel;
  if (state.winner !== null) return null;
  if (state.phase === 'mulligan' && sent.type === 'mulligan') return openingHand(duel, p, sent.replace, now);
  if (decider(state) !== p) return null;
  return apply(duel, p, turnAction(sent, p), now);
}

/** Both choose at the same time, though the engine takes the first player's choice first. */
function openingHand(duel: DuelSave, p: PlayerId, replace: number[], now: number): Outbox | null {
  const { state } = duel;
  if (state.mulliganed[p] || (p === 1 && duel.early)) return null;
  if (replace.some((i) => i >= state.players[p].hand.length)) return null;
  if (p === 1 && !state.mulliganed[0]) {
    duel.early = replace;
    return [{ to: 1, message: stateFor(duel, 1, true, now) }];
  }
  if (!attempt(duel, { type: 'mulligan', replace })) return null;
  if (p === 0 && !duel.early) return [{ to: 0, message: stateFor(duel, 0, true, now) }];
  if (p === 0) {
    attempt(duel, { type: 'mulligan', replace: duel.early! });
    duel.early = null;
  }
  // Both are in: the match starts for both at once.
  duel.deadline = now + TURN_MS;
  return ([0, 1] as const).map((to) => ({ to, message: stateFor(duel, to, true, now) }));
}

/** Applies to a copy, so an action that turns out not to be legal leaves nothing half done. Returns what it added to the log. */
function attempt(duel: DuelSave, action: Action): LogEntry[] | null {
  const next = cloneState(duel.state);
  const last = next.log.at(-1);
  try {
    applyAction(next, action);
  } catch {
    return null;
  }
  duel.state = next;
  return next.log.slice(last ? next.log.lastIndexOf(last) + 1 : 0);
}

function apply(duel: DuelSave, p: PlayerId, action: Action, now: number): Outbox | null {
  const old = duel.state;
  const fresh = attempt(duel, action);
  if (!fresh) return null;
  const { state } = duel;
  const cardId = action.type === 'play' ? old.players[p].hand[action.handIndex] : undefined;
  // A trap being set or taken back is told to nobody, unless it was countered.
  const secret = action.type === 'disarm' || (cardId !== undefined && card(cardId).type === 'trap' && state.sprung.length === 0);
  const showMs = (action.type === 'play' ? SHOW.play : SHOW.other) + state.fights.length * SHOW.fight + state.sprung.length * SHOW.trap + state.fired.length * SHOW.fired;
  for (const to of [0, 1] as const) if (to !== p && !secret) duel.shownUntil[to] = Math.min(Math.max(now, duel.shownUntil[to]) + showMs, now + SHOW_MAX);
  if (state.fights.length > 0) duel.shownUntil[p] = now + showMs;
  setClock(duel, old, now);

  const out: Outbox = [];
  for (const to of [0, 1] as const) {
    if (to !== p && secret) continue;
    out.push({
      to,
      message: {
        type: 'event',
        // Which of three cards was drafted is not for the opponent.
        action: to !== p && action.type === 'draft' ? { type: 'draft', index: 0 } : turnAction(action, to),
        who: to === p ? 0 : 1,
        ...(to !== p && cardId !== undefined ? { cardId } : {}),
        view: stateFor(duel, to, true, now).view,
        news: logFor(fresh, to),
        left: left(duel, now),
      },
    });
  }
  return out;
}

function setClock(duel: DuelSave, old: GameState, now: number): void {
  const { state } = duel;
  if (state.winner !== null) return;
  const seen = (ms: number): number => Math.max(now, duel.shownUntil[decider(state)]) + ms;
  if (state.turn !== old.turn || state.active !== old.active) duel.deadline = seen(TURN_MS);
  else if (state.phase === 'block' && old.phase !== 'block') {
    duel.rest = left(duel, now);
    duel.deadline = seen(TURN_MS);
  } else if (old.phase === 'block' && state.phase !== 'block') duel.deadline = seen(Math.min(TURN_MS, Math.max(duel.rest, AFTER_BLOCK_MS)));
}

/** Plays for whoever ran out of time: the turn ends, nothing blocks, the hand is kept. */
export function timeUp(duel: DuelSave, now: number): Outbox {
  const { state } = duel;
  if (state.winner !== null || now < duel.deadline) return [];
  if (state.phase === 'mulligan') return [...(state.mulliganed[0] ? [] : (openingHand(duel, 0, [], now) ?? [])), ...(duel.state.phase === 'mulligan' ? (openingHand(duel, 1, [], now) ?? []) : [])];
  const p = decider(state);
  if (state.phase === 'block') return apply(duel, p, { type: 'block', blocks: [] }, now) ?? [];
  const drafted = state.phase === 'draft' ? (apply(duel, p, { type: 'draft', index: 0 }, now) ?? []) : [];
  return [...drafted, ...(apply(duel, p, { type: 'end' }, now) ?? [])];
}

/** Gives the match to the other player. */
export function concede(duel: DuelSave, p: PlayerId, now: number): Outbox {
  if (duel.state.winner !== null) return [];
  duel.state = { ...duel.state, winner: other(p), fights: [], sprung: [], fired: [] };
  return ([0, 1] as const).map((to) => ({ to, message: stateFor(duel, to, true, now) }));
}
