// The computer opponent. In its main phase it tries each choice on a copy of the match, scores the result,
// and takes the best; for an attack it also plays out the blocks it expects. Three levels:
//   easy    judges each choice carelessly and often doesn't block
//   normal  takes the best single choice each time
//   hard    plans several choices ahead, then checks what the opponent's attack would do to each plan
// No level sees what a player couldn't: set traps, the other hand, the order of a deck and coming random
// results are all shuffled in the copy it thinks with.
import { card, hero, upgrade } from './content';
import { applyAction, canAttack, canBlock, cloneState, decider, has, legalActions, other } from './engine';
import type { Action, Block, CardDef, GameState, PlayerId, PlayerState, Unit } from './types';

export type Level = 'easy' | 'normal' | 'hard';
export const LEVELS: Level[] = ['easy', 'normal', 'hard'];
export const LEVEL_NAMES: Record<Level, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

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
  const def = card(u.cardId);
  if (def.evolves) value += EVOLVER_VALUE;
  if (def.trigger) value += TRIGGER_VALUE;
  for (const k of u.keywords) value += KEYWORD_VALUE[k] ?? 0;
  return value;
}

/** Health is worth more the less of it is left. */
const healthValue = (h: number): number => 6 * Math.sqrt(Math.max(0, h));

const CARD_VALUE = 0.5;
const OUTGROWN_CARD_VALUE = 0.2;
/** A unit that spends all the mana is worth holding for a turn with plenty, the more so the more mana its owner has. */
const heldValue = (def: CardDef, maxMana: number): number =>
  def.effect?.type === 'spendAll' ? 2 + maxMana * 1.2 : outgrown(def, maxMana) ? OUTGROWN_CARD_VALUE : CARD_VALUE;
/** A draft waiting to be picked: a card, and better than a random one. */
const DRAFT_VALUE = 1;
/** An upgrade waiting to be picked: about what the pick will add, so a plan isn't dropped halfway through one. */
const UPGRADE_DRAFT_VALUE = 3;
const EVOLVER_VALUE = 3;
/** A unit that keeps doing something each turn is worth more than its stats. */
const TRIGGER_VALUE = 2.5;
const CARD_CHARGE_VALUE = 0.4;
const DISCARD_CHARGE_VALUE = 0.25;
const UPGRADE_CHARGE_VALUE = 2;

/** A unit so cheap for the mana its owner now has that it is worth trading for a fresh card. */
const outgrown = (def: CardDef, maxMana: number): boolean => def.type === 'unit' && def.cost * 3 <= maxMana;

/**
 * What one charge of an artifact is worth. A charge that gives a card is worth less than the card, or the AI
 * would never use it; a discard's is cheaper still, so the AI spends it on an outgrown unit.
 */
function chargeValue(cardId: string): number {
  const type = card(cardId).effect?.type;
  if (type === 'discard') return DISCARD_CHARGE_VALUE;
  if (type === 'upgrade') return UPGRADE_CHARGE_VALUE;
  return type === 'draw' || type === 'draft' ? CARD_CHARGE_VALUE : 1;
}

/** What an unused once-a-game power is worth, so the AI keeps it until using it gains more than this. */
const ONCE_POWER_VALUE = 7;

function holdsOncePower(player: PlayerState): boolean {
  const ability = hero(player.heroId).ability;
  return ability.kind === 'power' && ability.oncePerGame === true && !player.powerUsed;
}

/** An upgrade kept, or on a card in the hand, is worth a little less than one on a unit: it still needs a unit to go to. */
const WAITING_UPGRADE_SHARE = 0.8;

const waitingUpgrades = (player: PlayerState): string[] => [player.keptUpgrade, ...(player.lasting ?? []).map((b) => b.upgrade)].filter((id) => id !== undefined);

function upgradeValue(id: string): number {
  const { attack, health, keywords = [] } = upgrade(id);
  return WAITING_UPGRADE_SHARE * keywords.reduce((sum, k) => sum + (KEYWORD_VALUE[k] ?? 0), attack * 1.5 + health);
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
  for (const id of mine.hand) total += heldValue(card(id), mine.maxMana);
  if (state.draft && state.active === me) total += state.draft.kind === 'upgrade' ? UPGRADE_DRAFT_VALUE : DRAFT_VALUE;
  for (const id of waitingUpgrades(mine)) total += upgradeValue(id);
  total += mine.maxMana * 1.5 - theirs.deck.length * 0.05;
  for (const id of mine.traps) total += 1 + card(id).cost * 0.5;
  if (holdsOncePower(mine)) total += ONCE_POWER_VALUE;
  for (const a of mine.artifacts) total += a.charges * chargeValue(a.cardId);
  for (const a of theirs.artifacts) total -= a.charges * chargeValue(a.cardId);
  return total;
}

/** A cheap random number source for the AI's own use. The match's own numbers stay untouched, so a seed still replays. */
function dice(seed: number): () => number {
  let x = seed | 0;
  return () => {
    x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0;
    return ((x ^ (x >>> 12)) >>> 0) / 4294967296;
  };
}

function shuffled(list: string[], random: () => number): string[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** The match as this player may know it: the opponent's set traps look like cards in hand, and everything hidden is shuffled. */
function viewFor(state: GameState, me: PlayerId, random: () => number): GameState {
  const view = cloneState(state, false);
  const foe = view.players[other(me)];
  for (const id of foe.traps) foe.mana += card(id).cost;
  const handSize = foe.hand.length + foe.traps.length;
  const unseen = shuffled([...foe.deck, ...foe.hand, ...foe.traps], random);
  foe.traps = [];
  foe.hand = unseen.splice(0, handSize);
  foe.deck = unseen;
  view.players[me].deck = shuffled(view.players[me].deck, random);
  view.rng = Math.floor(random() * 2 ** 31);
  return view;
}

const CROWDED = 12;

/** The two blockers worth trying first: the cheapest that kills the attacker, and the one that best survives it. */
function likeliest(blockers: Unit[], attacker: Unit): Unit[] {
  const power = attacker.attack + attacker.tempAttack;
  const killer = blockers.filter((b) => b.attack >= attacker.health).sort((a, b) => unitValue(a) - unitValue(b))[0];
  const wall = [...blockers].sort((a, b) => b.health - power - (a.health - power) || unitValue(a) - unitValue(b))[0];
  return [...new Set([killer, wall])].filter((u) => u !== undefined);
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
  // A full board against a full board has over a thousand ways to block, so past this many only the likeliest blockers are tried.
  const crowded = attackers.length * blockers.length > CROWDED;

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
    const able = blockers.filter((b) => !used.has(b.uid) && canBlock(b, attacker));
    for (const blocker of crowded ? likeliest(able, attacker) : able) {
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

/** How well a card's cost fits the mana its owner has: the dearest card they can pay for is best, and one far out of reach is worst. */
const costFit = (cost: number, maxMana: number): number => (cost <= maxMana ? cost : maxMana - (cost - maxMana));

/** The drafted card that does the most if played right away, with how well it fits their mana to settle the rest. */
function bestDraft(state: GameState, me: PlayerId, style: AiStyle): Action {
  let best = 0;
  let bestValue = -Infinity;
  const draft = state.draft;
  draft?.options.forEach((id, index) => {
    const picked = applyAction(cloneState(state, false), { type: 'draft', index });
    if (draft.kind === 'upgrade') {
      const value = score(picked, me, style);
      if (value > bestValue) {
        bestValue = value;
        best = index;
      }
      return;
    }
    const handIndex = picked.players[me].hand.length - 1;
    let value = score(picked, me, style);
    // legalActions lists only the first copy of a card, so look for the card rather than its place in hand.
    for (const action of legalActions(picked)) {
      if (action.type !== 'play' || picked.players[me].hand[action.handIndex] !== picked.players[me].hand[handIndex]) continue;
      value = Math.max(value, score(applyAction(cloneState(picked, false), action), me, style));
    }
    value += costFit(card(id).cost, picked.players[me].maxMana) * 0.3;
    if (value > bestValue) {
      bestValue = value;
      best = index;
    }
  });
  return { type: 'draft', index: best };
}

/** How far off an easy opponent's judgment of a choice can be, in points of score. */
const EASY_ERROR = 9;
const EASY_SKIPS_BLOCKS = 0.6;

/** The best single choice. `error` blurs the judgment of each, for an opponent that makes mistakes. */
function bestSingle(view: GameState, me: PlayerId, style: AiStyle, error: number, random: () => number): Action {
  const blur = (): number => (error > 0 ? (random() - 0.5) * 2 * error : 0);
  let best: Action = { type: 'end' };
  let bestValue = score(view, me, style);
  for (const action of legalActions(view)) {
    if (action.type === 'end') continue;
    const value = score(applyAction(cloneState(view, false), action), me, style) + blur();
    if (value > bestValue + 1e-9) {
      best = action;
      bestValue = value;
    }
  }
  const attack = bestAttack(view, me, style);
  if (attack && attack.value + blur() > bestValue + 1e-9) best = attack.action;
  return best;
}

/** How many unfinished plans are carried from each step to the next, how many steps, and how many finished ones get the last check. */
const BEAM_WIDTH = 5;
const BEAM_DEPTH = 7;
const PLANS_CHECKED = 6;

interface Plan {
  state: GameState;
  /** The plan's first action; the AI thinks again after taking it. Ending the turn when the plan is to do nothing. */
  first: Action;
  value: number;
}

/** What both boards look like, for telling two plans that got to the same place by different orders. */
const boardKey = (state: GameState): string =>
  state.players
    .map((p) => `${p.health}:${p.board.map((u) => `${u.uid},${u.attack},${u.tempAttack},${u.health},${u.exhausted ? 1 : 0},${u.stunTurns},${u.keywords.join('')}`).join(';')}`)
    .join('|') + (state.attacked ? 'A' : '');

const planKey = (state: GameState): string =>
  `${boardKey(state)}#${state.players
    .map((p) => `${p.mana},${p.maxMana},${p.gem},${p.discount},${p.powerUsed},${waitingUpgrades(p).join()},${p.traps.length},${[...p.hand].sort().join()},${p.artifacts.map((a) => `${a.uid}${a.charges}${a.used}`).join()}`)
    .join('#')}#${state.draft?.options.join() ?? ''}`;

/** How the opponent is taken to weigh things when the AI guesses at their moves. */
const REPLY_STYLE: AiStyle = { faceWeight: 1.1 };

/** How good a plan looks once the opponent has attacked back with what is on their board. Their hand is unknown, so it is left out. */
function afterReply(state: GameState, me: PlayerId, style: AiStyle): number {
  if (state.winner !== null) return score(state, me, style);
  const next = applyAction(cloneState(state, false), { type: 'end' });
  if (next.winner !== null) return score(next, me, style);
  const reply = bestAttack(next, other(me), REPLY_STYLE);
  if (reply) {
    applyAction(next, reply.action);
    if (next.phase === 'block') applyAction(next, bestBlock(next, style).action);
  }
  return score(next, me, style);
}
/** Plans the turn: tries choices in sequence, keeps the best few at each step, then judges the finished plans by the opponent's reply. */
function bestPlan(view: GameState, me: PlayerId, style: AiStyle): Action {
  const start: Plan = { state: view, first: { type: 'end' }, value: score(view, me, style) };
  const plans: Plan[] = [start];
  const seen = new Set([planKey(view)]);
  // Playing a card that changes no unit leaves the best attack as it was.
  const attacks = new Map<string, Action | null>();
  let step: Plan[] = [start];
  for (let depth = 0; depth < BEAM_DEPTH && step.length > 0; depth++) {
    const found: Plan[] = [];
    for (const plan of step) {
      const choices: Action[] = legalActions(plan.state).filter((a) => a.type !== 'end');
      if (plan.state.phase === 'main' && !plan.state.attacked) {
        const key = boardKey(plan.state);
        let attack = attacks.get(key);
        if (attack === undefined) attacks.set(key, (attack = bestAttack(plan.state, me, style)?.action ?? null));
        if (attack) choices.push(attack);
      }
      for (const action of choices) {
        const state = applyAction(cloneState(plan.state, false), action);
        if (state.phase === 'block') applyAction(state, bestBlock(state, REPLY_STYLE).action);
        const key = planKey(state);
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ state, first: plan === start ? action : plan.first, value: score(state, me, style) });
      }
    }
    found.sort((a, b) => b.value - a.value);
    step = found.filter((plan) => plan.state.winner === null).slice(0, BEAM_WIDTH);
    if (found[0]?.state.winner === me) return found[0].first;
    // A draft has to be picked before the turn can end, so it is never where a plan stops.
    plans.push(...found.filter((plan) => plan.state.phase === 'main').slice(0, BEAM_WIDTH));
  }
  plans.sort((a, b) => b.value - a.value);
  const checked = plans.slice(0, PLANS_CHECKED);
  // Doing nothing is always worth checking: holding back can be the best answer to a counterattack.
  if (!checked.includes(start)) checked.push(start);
  let best = start;
  let bestValue = -Infinity;
  for (const plan of checked) {
    const value = afterReply(plan.state, me, style);
    if (value > bestValue + 1e-9) {
      best = plan;
      bestValue = value;
    }
  }
  return best.first;
}

/** The action the AI takes for whoever must act next. */
export function chooseAction(state: GameState, style: AiStyle, level: Level = 'normal'): Action {
  const me = decider(state);
  if (state.phase === 'mulligan') {
    const replace = state.players[me].hand.flatMap((id, i) => (card(id).cost >= MULLIGAN_COST ? [i] : []));
    return { type: 'mulligan', replace: level === 'easy' ? [] : replace };
  }
  const random = dice(state.rng ^ Math.imul(state.turn + state.nextUid * 31 + state.players[me].hand.length * 977, 0x9e3779b1));
  const view = viewFor(state, me, random);
  if (state.phase === 'block') {
    if (level === 'easy' && random() < EASY_SKIPS_BLOCKS) return { type: 'block', blocks: [] };
    return bestBlock(view, style).action;
  }
  if (state.phase === 'draft') return bestDraft(view, me, style);
  if (level === 'hard') return bestPlan(view, me, style);
  return bestSingle(view, me, style, level === 'easy' ? EASY_ERROR : 0, random);
}

/** Plays a whole match between two AIs; used by the balance script and tests. */
export function playOut(state: GameState, styles: [AiStyle, AiStyle], maxTurns = 200, levels: [Level, Level] = ['normal', 'normal']): GameState {
  while (state.winner === null && state.turn <= maxTurns) {
    const who = decider(state);
    applyAction(state, chooseAction(state, styles[who], levels[who]));
  }
  return state;
}
