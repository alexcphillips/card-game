// The computer opponent. In its main phase it tries each choice on a copy of the match, scores the
// result, and takes the best; for an attack it also plays out the blocks it expects. It never sees
// the other player's set traps.
import { card, hero } from './content';
import { applyAction, canAttack, canBlock, cloneState, decider, has, legalActions, other } from './engine';
import type { Action, Block, CardDef, GameState, PlayerId, PlayerState, Unit } from './types';

export interface AiStyle {
  /** How much the enemy hero's health is worth next to its own. */
  faceWeight: number;
}

export const AI_STYLES: Record<string, AiStyle> = {
  red: { faceWeight: 1.3 },
  green: { faceWeight: 0.9 },
  blue: { faceWeight: 0.8 },
  white: { faceWeight: 1.1 },
  black: { faceWeight: 1.0 },
};

const WIN = 10_000;
/** Opening-hand cards at or above this cost are sent back. */
const MULLIGAN_COST = 4;

const KEYWORD_VALUE: Partial<Record<Unit['keywords'][number], number>> = {
  flying: 1,
  trample: 1,
  armor: 1.5,
  drain: 1,
  relentless: 2,
  sneak: 0.5,
  ward: 0.5,
};

function unitValue(u: Unit): number {
  // Attack counts for more than health: an enemy's attack hurts every turn it lives.
  let attack = u.attack * 1.5;
  let health = u.health;
  if (has(u, 'cantAttack')) attack *= has(u, 'cantBlock') ? 0 : 0.3;
  if (has(u, 'cantAttack') && has(u, 'cantBlock')) health *= 0.2;
  if (u.stunTurns > 0) attack *= 0.5;
  let value = attack + health;
  if (!u.exhausted) value += u.tempAttack;
  for (const k of u.keywords) value += KEYWORD_VALUE[k] ?? 0;
  return value;
}

/** Health is worth more the less of it is left. */
const healthValue = (h: number): number => 6 * Math.sqrt(Math.max(0, h));

const CARD_VALUE = 0.5;
const OUTGROWN_CARD_VALUE = 0.2;
const DISCARD_CHARGE_VALUE = 0.25;

/** A unit so cheap for the mana its owner now has that it is worth trading for a fresh card. */
const outgrown = (def: CardDef, maxMana: number): boolean => def.type === 'unit' && def.cost * 3 <= maxMana;

/** What one charge of an artifact is worth. A discard artifact's charge is cheap, so the AI spends it on an outgrown unit. */
const chargeValue = (cardId: string): number => (card(cardId).effect?.type === 'discard' ? DISCARD_CHARGE_VALUE : 1);

/** What an unused once-a-game power is worth, so the AI keeps it until using it gains more than this. */
const ONCE_POWER_VALUE = 7;

function holdsOncePower(player: PlayerState): boolean {
  const ability = hero(player.heroId).ability;
  return ability.kind === 'power' && ability.oncePerGame === true && !player.powerUsed;
}

function score(state: GameState, me: PlayerId, style: AiStyle): number {
  if (state.winner === me) return WIN;
  if (state.winner !== null) return -WIN;
  const mine = state.players[me];
  const theirs = state.players[other(me)];
  let total = healthValue(mine.health) - healthValue(theirs.health) * style.faceWeight;
  for (const u of mine.board) total += unitValue(u);
  // Enemy units weigh a little more, so an even trade is worth taking.
  for (const u of theirs.board) total -= unitValue(u) * 1.1;
  for (const id of mine.hand) total += outgrown(card(id), mine.maxMana) ? OUTGROWN_CARD_VALUE : CARD_VALUE;
  total += mine.maxMana * 1.5 - theirs.deck.length * 0.05;
  for (const id of mine.traps) total += 1 + card(id).cost * 0.5;
  if (holdsOncePower(mine)) total += ONCE_POWER_VALUE;
  for (const a of mine.artifacts) total += a.charges * chargeValue(a.cardId);
  for (const a of theirs.artifacts) total -= a.charges * chargeValue(a.cardId);
  return total;
}

/** The match as this player may know it: the opponent's set traps look like cards in hand. */
function viewFor(state: GameState, me: PlayerId): GameState {
  const view = cloneState(state, false);
  const foe = view.players[other(me)];
  for (const id of foe.traps) {
    foe.hand.push(id);
    foe.mana += card(id).cost;
  }
  foe.traps = [];
  return view;
}

/** The defender's best set of blocks for the attack waiting in this state, with its score for the defender. */
function bestBlock(state: GameState, style: AiStyle): { action: Action; value: number } {
  const me = other(state.active);
  const attackers = (state.combat?.attackers ?? [])
    .map((uid) => state.players[state.active].board.find((u) => u.uid === uid))
    .filter((u) => u !== undefined);
  const blockers = state.players[me].board;
  let best: Block[] = [];
  let bestValue = -Infinity;
  const blocks: Block[] = [];
  const used = new Set<number>();

  const tryAll = (i: number): void => {
    if (i === attackers.length) {
      const after = applyAction(cloneState(state, false), { type: 'block', blocks });
      const value = score(after, me, style);
      if (value > bestValue) {
        bestValue = value;
        best = blocks.map((b) => ({ ...b }));
      }
      return;
    }
    const attacker = attackers[i]!;
    tryAll(i + 1);
    for (const blocker of blockers) {
      if (used.has(blocker.uid) || !canBlock(blocker, attacker)) continue;
      used.add(blocker.uid);
      blocks.push({ blocker: blocker.uid, attacker: attacker.uid });
      tryAll(i + 1);
      blocks.pop();
      used.delete(blocker.uid);
    }
  };
  tryAll(0);
  return { action: { type: 'block', blocks: best }, value: bestValue };
}

/** The best group to attack with, judged after the blocks the defender is expected to make. */
function bestAttack(state: GameState, me: PlayerId, style: AiStyle): { action: Action; value: number } | null {
  const ready = state.players[me].board.filter((u) => canAttack(state, u));
  if (ready.length === 0) return null;
  let best: { action: Action; value: number } | null = null;
  for (let mask = 1; mask < 1 << ready.length; mask++) {
    const attackers = ready.filter((_, i) => mask & (1 << i)).map((u) => u.uid);
    const action: Action = { type: 'attack', attackers };
    const after = applyAction(cloneState(state, false), action);
    if (after.phase === 'block') applyAction(after, bestBlock(after, style).action);
    const value = score(after, me, style);
    if (!best || value > best.value) best = { action, value };
  }
  return best;
}

/** The action the AI takes for whoever must act next. */
export function chooseAction(state: GameState, style: AiStyle): Action {
  const me = decider(state);
  if (state.phase === 'mulligan') {
    const replace = state.players[me].hand.flatMap((id, i) => (card(id).cost >= MULLIGAN_COST ? [i] : []));
    return { type: 'mulligan', replace };
  }
  const view = viewFor(state, me);
  if (state.phase === 'block') return bestBlock(view, style).action;

  let best: Action = { type: 'end' };
  let bestValue = score(view, me, style);
  for (const action of legalActions(view)) {
    if (action.type === 'end') continue;
    const value = score(applyAction(cloneState(view, false), action), me, style);
    if (value > bestValue + 1e-9) {
      best = action;
      bestValue = value;
    }
  }
  const attack = bestAttack(view, me, style);
  if (attack && attack.value > bestValue + 1e-9) best = attack.action;
  return best;
}

/** Plays a whole match between two AIs; used by the balance script and tests. */
export function playOut(state: GameState, styles: [AiStyle, AiStyle], maxTurns = 200): GameState {
  while (state.winner === null && state.turn <= maxTurns) {
    applyAction(state, chooseAction(state, styles[decider(state)]));
  }
  return state;
}
