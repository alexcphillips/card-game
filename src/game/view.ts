// A match as one of its two players may see it, for a server that knows everything. The player is always player 0 in
// their own view, as on the match screen. Whatever they may not know isn't in it at all.
import { card } from './content';
import { cloneState, other } from './engine';
import type { Action, Block, GameState, LogEntry, PlayerId, PlayerState } from './types';

/** Stands for a card the player can't see. There is no such card. */
export const HIDDEN = 'hidden';

const hide = (count: number): string[] => Array.from({ length: count }, () => HIDDEN);
/** This player as the viewer numbers them. */
const seat = (p: PlayerId, me: PlayerId): PlayerId => (p === me ? 0 : 1);

/** The opponent: a set trap looks like a card in the hand and unspent mana, and nothing counts it as played. */
function outside(foe: PlayerState): PlayerState {
  return {
    ...foe,
    mana: foe.mana + foe.traps.reduce((n, id) => n + card(id).cost, 0),
    deck: hide(foe.deck.length),
    hand: hide(foe.hand.length + foe.traps.length),
    traps: [],
    // An upgrade on a card in the hand names the card.
    ...(foe.lasting ? { lasting: foe.lasting.filter((b) => b.upgrade === undefined) } : {}),
    played: { ...foe.played, trap: 0 },
    tally: { ...foe.tally, trap: 0 },
  };
}

export const logFor = (log: LogEntry[], me: PlayerId): LogEntry[] =>
  log.filter((e) => e.player === me || !e.secret).map((e) => ({ ...e, player: seat(e.player, me) }));

export function viewFor(state: GameState, me: PlayerId): GameState {
  const copy = cloneState(state);
  const foe = other(me);
  return {
    ...copy,
    players: [{ ...copy.players[me], deck: hide(copy.players[me].deck.length) }, outside(copy.players[foe])],
    active: seat(state.active, me),
    mulliganed: [state.mulliganed[me], state.mulliganed[foe]],
    draft: state.active === me ? copy.draft : null,
    winner: typeof state.winner === 'number' ? seat(state.winner, me) : state.winner,
    // The coming shuffles and draws could be worked out from it.
    rng: 0,
    fights: state.fights.map((f) => ({ ...f, health: [f.health[me], f.health[foe]] })),
    sprung: state.sprung.map((t) => ({ ...t, player: seat(t.player, me) })),
    // A match begun before this was kept has none until its next action.
    fired: (state.fired ?? []).map((f) => ({ ...f, player: seat(f.player, me) })),
    log: logFor(state.log, me),
  };
}

/** An action with its players numbered the other way round, for the second player. It is its own opposite. */
export function turnAction(action: Action, me: PlayerId): Action {
  if (me === 0 || !('target' in action) || action.target?.kind !== 'hero') return action;
  return { ...action, target: { kind: 'hero', player: other(action.target.player) } };
}

const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const wholes = (list: unknown): list is number[] => Array.isArray(list) && list.length <= 20 && list.every(whole);

/** An action sent by a player, rebuilt from the parts it may have, or null when it isn't one. Whether it is legal is for the engine. */
export function readAction(raw: unknown): Action | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const a = raw as Record<string, unknown>;
  let target: { target?: Extract<Action, { type: 'power' }>['target'] } = {};
  if (a.target !== undefined) {
    const t = a.target as Record<string, unknown> | null;
    if (t?.kind === 'hero' && (t.player === 0 || t.player === 1)) target = { target: { kind: 'hero', player: t.player } };
    else if ((t?.kind === 'unit' || t?.kind === 'artifact') && whole(t.uid)) target = { target: { kind: t.kind, uid: t.uid } };
    else return null;
  }
  switch (a.type) {
    case 'mulligan':
      return wholes(a.replace) ? { type: 'mulligan', replace: a.replace } : null;
    case 'play':
      return whole(a.handIndex) ? { type: 'play', handIndex: a.handIndex, ...target } : null;
    case 'disarm':
      return whole(a.trapIndex) ? { type: 'disarm', trapIndex: a.trapIndex } : null;
    case 'activate':
      return whole(a.artifact) ? { type: 'activate', artifact: a.artifact, ...target } : null;
    case 'power':
      return { type: 'power', ...target };
    case 'attack':
      return wholes(a.attackers) ? { type: 'attack', attackers: a.attackers } : null;
    case 'draft':
      return whole(a.index) ? { type: 'draft', index: a.index } : null;
    case 'end':
      return { type: 'end' };
    case 'block': {
      if (!Array.isArray(a.blocks) || a.blocks.length > 20) return null;
      const blocks = (a.blocks as Partial<Block>[]).map((b) => ({ blocker: b?.blocker, attacker: b?.attacker }));
      return blocks.every((b): b is Block => whole(b.blocker) && whole(b.attacker)) ? { type: 'block', blocks } : null;
    }
  }
  return null;
}
