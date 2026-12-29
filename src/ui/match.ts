// One match on screen: the opening hand, the table, and the result. The player is always player 0. The screen is
// redrawn from the game state after every action, and taps are read from data-act.
import { AI_STYLES, LEVEL_NAMES, chooseAction } from '../game/ai';
import type { Level } from '../game/ai';
import type { MatchPay } from '../game/collection';
import { colorsOf } from '../game/colors';
import { DECKS, HARD_DECKS, KEYWORD_NAMES, KEYWORD_RULES, STUN_RULE, abilityText, card, cardText, effectsText, hero, land, landText, upgrade, upgradeText } from '../game/content';
import {
  activateTargets, applyAction, blockersFor, canActivate, canAttack, canPlay, canUsePower, cloneState, costOf, createGame, decider, legalActions,
  playTargets, powerTargets, reserved, sameTarget, spendable, unitAttack,
} from '../game/engine';
import { parseMatch, serializeMatch } from '../game/saved-match';
import type { Action, Artifact, DeckDef, GameState, PlayerId, Target, Unit } from '../game/types';
import { picture, ui } from './art';
import { cardFace, typeLine } from './card-view';
import { colorClasses, esc } from './common';
import type { Grab } from './drag';
import { clearFx, lookBefore, pilePlace, showAction } from './fx';
import { REVEAL_MS, fade, putBack, reveal } from './motion';
import type { Held } from './motion';
import { getProfile, rewardMatch } from './profile';
import { placeOf } from './stage';
import { readStored, writeStored } from './storage';

const ME: PlayerId = 0;
const AI: PlayerId = 1;
const AI_STEP_MS = 700;
const MATCH_KEY = 'card-game.match';

type Selection =
  | { kind: 'hand'; index: number }
  | { kind: 'trap'; index: number }
  | { kind: 'draft'; index: number }
  | { kind: 'artifact'; uid: number }
  | { kind: 'inspect'; uid: number }
  | { kind: 'ability'; player: PlayerId }
  | { kind: 'land'; player: PlayerId };

let game: GameState | null = null;
let selection: Selection | null = null;
let aiStyle = AI_STYLES.red!;
/** The opponent's difficulty for this match, fixed when it starts. */
let level: Level = 'normal';
/** The match menu: the whole log, and giving up. */
let menuOpen = false;
let confirmConcede = false;
/** Gold paid for the match on screen, once it has ended. Null until then, so it is paid once. */
let reward: MatchPay | null = null;
/** My units picked to attack with, before the attack is declared. */
const attackPick = new Set<number>();
/** My blocks so far: blocker uid to attacker uid. */
const blockPick = new Map<number, number>();
/** My unit waiting to be given an attacker to block. */
let blockFrom: number | null = null;
const mulliganPick = new Set<number>();


/** Redraws the screen; set once by main.ts. */
let redraw: () => void = () => undefined;
export const onRedraw = (fn: () => void): void => {
  redraw = fn;
};

export const matchIsOn = (): boolean => game !== null;

const myMain = () => game !== null && game.winner === null && game.phase === 'main' && game.active === ME;
const myDraft = () => game !== null && game.winner === null && game.phase === 'draft' && game.active === ME;
const myBlock = () => game !== null && game.winner === null && game.phase === 'block' && decider(game) === ME;

function clearPicks(): void {
  selection = null;
  attackPick.clear();
  blockPick.clear();
  blockFrom = null;
  mulliganPick.clear();
}

export function startMatch(myDeck: string | DeckDef): void {
  level = getProfile().level;
  // The deck picked by the player is left out, in its hard version too, so a match is never a deck against itself.
  const others = Object.values(level === 'hard' ? HARD_DECKS : DECKS).filter((d) => d.id !== myDeck && d.id !== `hard-${String(myDeck)}`);
  const theirDeck = others[Math.floor(Math.random() * others.length)] ?? myDeck;
  game = createGame([myDeck, theirDeck], (Math.random() * 2 ** 31) | 0);
  enterMatch();
}

/** Shows the match now in `game`, new or picked up where it was left. */
function enterMatch(): void {
  aiStyle = AI_STYLES[hero(game!.players[AI].heroId).faction] ?? AI_STYLES.red!;
  reward = null;
  menuOpen = confirmConcede = false;
  clearPicks();
  saveMatch();
  redraw();
  if (decider(game!) === AI) scheduleAi();
}

/** Keeps the match in progress, so closing the page doesn't lose it. A finished one is not kept: it has been paid. */
function saveMatch(): void {
  writeStored(MATCH_KEY, game && game.winner === null ? serializeMatch({ state: game, level }) : null);
}

function leaveMatch(): void {
  clearTimeout(aiTimer);
  game = null;
  menuOpen = confirmConcede = false;
  clearPicks();
  clearFx();
  saveMatch();
}

const wholeCard = (id: string): string => `<div class="card ${colorClasses(card(id))}">${cardFace(card(id))}</div>`;

/**
 * Does an action for either player, redraws, shows what it did, and hands on to the opponent if they are next.
 * `held` is the card being played, when it is in the air over the table.
 */
function step(action: Action, who: PlayerId, held: Held | null = null): void {
  if (!game) return;
  const before = lookBefore(cloneState(game));
  applyAction(game, action);
  if (who === ME) clearPicks();
  // Pay before the save is cleared, so a match can't end unpaid.
  payIfOver();
  saveMatch();
  redraw();
  const busy = showAction(before, game, action, who, ME, wholeCard, held);
  if (game.winner === null && decider(game) === AI) scheduleAi(Math.max(busy, AI_STEP_MS));
}

function payIfOver(): void {
  if (!game || game.winner === null || reward) return;
  const player = game.players[ME];
  const result = game.winner === 'draw' ? 'draw' : game.winner === ME ? 'win' : 'loss';
  reward = rewardMatch({ result, colors: colorsOf(hero(player.heroId)), tally: player.tally }, level);
}

/** Set while the opponent's next move is on its way, so a match never has two on the way at once. */
let aiTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleAi(wait = AI_STEP_MS): void {
  clearTimeout(aiTimer);
  aiTimer = setTimeout(() => {
    if (!game || game.winner !== null || decider(game) !== AI) return;
    const action = chooseAction(game, aiStyle, level);
    const played = action.type === 'play' ? game.players[AI].hand[action.handIndex] : undefined;
    // A trap being set is a secret, so nothing is held up.
    if (played === undefined || card(played).type === 'trap') return step(action, AI);
    const held = reveal(wholeCard(played), pilePlace(AI, 'hand') ?? { left: 0, top: 0, width: 40, height: 40 });
    aiTimer = setTimeout(() => step(action, AI, held), REVEAL_MS);
  }, wait);
}

function act(action: Action, held: Held | null = null): void {
  step(action, ME, held);
}

function findUnit(uid: number): { unit: Unit; owner: PlayerId } | null {
  if (!game) return null;
  for (const owner of [ME, AI]) {
    const unit = game.players[owner].board.find((u) => u.uid === uid);
    if (unit) return { unit, owner };
  }
  return null;
}

/** What the current selection may be aimed at. */
function currentTargets(): Target[] {
  if (!game || !myMain() || !selection) return [];
  if (selection.kind === 'hand') return canPlay(game, selection.index) ? playTargets(game, selection.index) : [];
  if (selection.kind === 'artifact') return canActivate(game, selection.uid) ? activateTargets(game, selection.uid) : [];
  if (selection.kind === 'ability' && selection.player === ME) return canUsePower(game) ? powerTargets(game) : [];
  return [];
}

function aim(target: Target, held: Held | null = null): boolean {
  if (!selection || !currentTargets().some((t) => sameTarget(t, target))) return false;
  if (selection.kind === 'hand') act({ type: 'play', handIndex: selection.index, target }, held);
  else if (selection.kind === 'artifact') act({ type: 'activate', artifact: selection.uid, target });
  else if (selection.kind === 'ability') act({ type: 'power', target });
  return true;
}

/** One blocker to an attacker: the last one given takes the place of the one before. */
function setBlock(blocker: number, attacker: number): void {
  for (const [other, blocked] of blockPick) if (blocked === attacker) blockPick.delete(other);
  blockPick.set(blocker, attacker);
  blockFrom = null;
}

const targetEl = (t: Target): HTMLElement | null =>
  document.querySelector(t.kind === 'hero' ? `.hero[data-p="${t.player}"]` : `${t.kind === 'unit' ? '.unit' : '.relic:not(.land)'}[data-uid="${t.uid}"]`);

/**
 * What picking this up would do, or null when it can't be picked up. Called as a drag begins. The screen isn't
 * redrawn until it ends, so where it may go is marked on the elements themselves.
 */
export function matchGrab(from: HTMLElement): Grab | null {
  // The panel about a card lies over the hand, so dragging it drags the card.
  const el = from.closest('.inspect-text, .say') ? document.querySelector<HTMLElement>('.hand .selected') : from.closest<HTMLElement>('[data-act]');
  const table = document.querySelector<HTMLElement>('.table');
  if (!game || !el || !table || menuOpen) return null;
  const { act: what, i, uid } = el.dataset;
  const top = (selector: string): number => placeOf(document.querySelector<HTMLElement>(selector)!).top;
  const again = `[data-act="${what}"]${i !== undefined ? `[data-i="${i}"]` : `[data-uid="${uid}"]`}`;
  /** Redraws, with what was held going back to its place. */
  const back = (held: Held | null): void => {
    redraw();
    const at = document.querySelector<HTMLElement>(again);
    putBack(held, at, at && placeOf(at));
  };
  const mark = (targets: HTMLElement[]): HTMLElement[] => {
    // Hidden and not removed: a touch that began on it would be lost with it.
    document.querySelector('.inspect')?.classList.add('away');
    document.querySelectorAll('.target').forEach((t) => t.classList.remove('target'));
    targets.forEach((t) => t.classList.add('target'));
    table.classList.toggle('is-aiming', targets.length > 0);
    return targets;
  };
  /** For what is aimed by the current selection. Let go over nothing, it stays chosen and a tap can aim it. */
  const aimed = (lifts: boolean, line: number): Grab => {
    const goals = currentTargets().map((target) => ({ target, el: targetEl(target) })).filter((g): g is { target: Target; el: HTMLElement } => g.el !== null);
    return {
      el, lifts, line, aims: true, targets: mark(goals.map((g) => g.el)),
      drop: (over, out, held) => {
        const goal = goals.find((g) => g.el === over);
        if (goal && aim(goal.target, held)) return;
        if (!out) selection = null;
        back(held);
      },
    };
  };

  if (what === 'hand' && myMain()) {
    const index = Number(i);
    const line = top('.hand') - 6;
    selection = { kind: 'hand', index };
    if (currentTargets().length > 0) return aimed(true, line);
    mark([]);
    const playable = canPlay(game, index);
    if (playable) table.classList.add(card(game.players[ME].hand[index]!).type === 'unit' ? 'drop-mine' : 'drop-all');
    return {
      el, line, lifts: true, aims: false, targets: [],
      drop: (_, out, held) => {
        if (out && playable) return act({ type: 'play', handIndex: index }, held);
        // Dragged out but not playable: it stays chosen, so the panel says why.
        if (!out) selection = null;
        back(held);
      },
    };
  }
  if (what === 'draft' && myDraft()) {
    mark([]);
    selection = null;
    return {
      el, line: top('.hand') - 6, lifts: true, aims: false, targets: [],
      drop: (_, out, held) => {
        if (!out) return back(held);
        if (held) fade(held, 150);
        act({ type: 'draft', index: Number(i) });
      },
    };
  }
  if (what === 'artifact' && myMain() && canActivate(game, Number(uid))) {
    selection = { kind: 'artifact', uid: Number(uid) };
    return currentTargets().length > 0 ? aimed(false, Infinity) : null;
  }
  if (what === 'ability' && Number(el.dataset.p) === ME && myMain() && canUsePower(game)) {
    selection = { kind: 'ability', player: ME };
    return currentTargets().length > 0 ? aimed(false, Infinity) : null;
  }
  const mine = what === 'unit' ? game.players[ME].board.find((u) => u.uid === Number(uid)) : undefined;
  if (!mine) return null;
  if (myMain() && canAttack(game, mine)) {
    selection = null;
    mark([]);
    table.classList.add('drop-theirs');
    return {
      el, line: top('.board.mine'), lifts: true, aims: false, targets: [],
      drop: (_, out, held) => {
        if (out) attackPick.add(mine.uid);
        else attackPick.delete(mine.uid);
        back(held);
      },
    };
  }
  if (myBlock()) {
    const attackers = game.combat!.attackers.filter((a) => blockersFor(game!, a).some((u) => u.uid === mine.uid));
    if (attackers.length === 0) return null;
    selection = null;
    blockFrom = null;
    const targets = mark(attackers.map((a) => targetEl({ kind: 'unit', uid: a })).filter((t) => t !== null));
    return {
      // A line, so both units and their numbers stay in view while choosing.
      el, targets, line: Infinity, lifts: false, aims: true,
      drop: (over) => {
        blockPick.delete(mine.uid);
        if (over) setBlock(mine.uid, Number(over.dataset.uid));
        redraw();
      },
    };
  }
  return null;
}

function tapUnit(uid: number): void {
  if (!game || aim({ kind: 'unit', uid })) return;
  const found = findUnit(uid);
  if (!found) return;
  selection = { kind: 'inspect', uid };
  if (myBlock()) {
    if (found.owner === ME) {
      const canBlockSomething = game.combat!.attackers.some((a) => blockersFor(game!, a).some((u) => u.uid === uid));
      if (blockPick.has(uid)) blockPick.delete(uid);
      else if (canBlockSomething) blockFrom = blockFrom === uid ? null : uid;
    } else if (blockFrom !== null && blockersFor(game, uid).some((u) => u.uid === blockFrom)) {
      setBlock(blockFrom, uid);
    }
  } else if (myMain() && found.owner === ME && canAttack(game, found.unit)) {
    if (attackPick.has(uid)) attackPick.delete(uid);
    else attackPick.add(uid);
  }
}

/** The big button: confirm blocks, declare the picked attack, or end the turn. */
function tapGo(): void {
  if (!game) return;
  if (myBlock()) act({ type: 'block', blocks: [...blockPick].map(([blocker, attacker]) => ({ blocker, attacker })) });
  else if (myMain() && attackPick.size > 0) act({ type: 'attack', attackers: [...attackPick] });
  else if (myMain()) act({ type: 'end' });
}


/** Picks up the match left when the page was closed, if there is one. Returns whether there was. */
export function resumeMatch(): boolean {
  const left = parseMatch(readStored(MATCH_KEY));
  if (!left) return false;
  game = left.state;
  level = left.level;
  enterMatch();
  return true;
}

/**
 * Handles a tap while a match is on. Whatever isn't a button lets go of the selection. A tap on a card only reads it:
 * cards are played by dragging. A keyboard can't drag, so there a second press plays it.
 */
export function matchTap(data: DOMStringMap, keyboard = false): void {
  switch (data.act) {
    case 'again':
      leaveMatch();
      break;
    case 'menu':
      menuOpen = !menuOpen;
      confirmConcede = false;
      break;
    case 'concede':
      confirmConcede = true;
      break;
    case 'concede-yes':
      leaveMatch();
      break;
    case 'mull': {
      const i = Number(data.i);
      if (mulliganPick.has(i)) mulliganPick.delete(i);
      else mulliganPick.add(i);
      break;
    }
    case 'mull-go':
      act({ type: 'mulligan', replace: [...mulliganPick] });
      return;
    case 'hand': {
      const index = Number(data.i);
      if (keyboard && game && selection?.kind === 'hand' && selection.index === index && canPlay(game, index) && currentTargets().length === 0) return act({ type: 'play', handIndex: index });
      selection = selection?.kind === 'hand' && selection.index === index ? null : { kind: 'hand', index };
      break;
    }
    case 'trap': {
      const index = Number(data.i);
      selection = selection?.kind === 'trap' && selection.index === index ? null : { kind: 'trap', index };
      break;
    }
    case 'draft': {
      const index = Number(data.i);
      selection = selection?.kind === 'draft' && selection.index === index ? null : { kind: 'draft', index };
      break;
    }
    case 'take':
      if (myDraft() && selection?.kind === 'draft') return act({ type: 'draft', index: selection.index });
      break;
    case 'disarm':
      if (myMain() && selection?.kind === 'trap') return act({ type: 'disarm', trapIndex: selection.index });
      break;
    case 'use':
      if (game && selection?.kind === 'artifact' && canActivate(game, selection.uid)) return act({ type: 'activate', artifact: selection.uid });
      break;
    case 'usepower':
      if (game && myMain() && selection?.kind === 'ability' && selection.player === ME && canUsePower(game)) return act({ type: 'power' });
      break;
    case 'artifact': {
      const uid = Number(data.uid);
      if (aim({ kind: 'artifact', uid })) return;
      selection = selection?.kind === 'artifact' && selection.uid === uid ? null : { kind: 'artifact', uid };
      break;
    }
    case 'unit':
      tapUnit(Number(data.uid));
      if (!game || decider(game) === AI) return;
      break;
    case 'hero': {
      if (aim({ kind: 'hero', player: Number(data.p) as PlayerId })) return;
      // The portrait is where the hero's ability is read.
      const player = Number(data.p) as PlayerId;
      selection = selection?.kind === 'ability' && selection.player === player ? null : { kind: 'ability', player };
      break;
    }
    case 'ability':
      selection = { kind: 'ability', player: Number(data.p) as PlayerId };
      break;
    case 'land':
      selection = { kind: 'land', player: Number(data.p) as PlayerId };
      break;
    case 'go':
      tapGo();
      return;
    default:
      selection = null;
      blockFrom = null;
  }
  redraw();
}

function renderMulligan(): string {
  const g = game!;
  const cards = g.players[ME].hand
    .map((id, i) => {
      const def = card(id);
      const swap = mulliganPick.has(i);
      return `<button class="card ${colorClasses(def)} ${swap ? 'swap' : ''}" data-act="mull" data-i="${i}" aria-pressed="${swap}">${cardFace(def)}${swap ? '<span class="swap-tag">Replace</span>' : ''}</button>`;
    })
    .join('');
  const n = mulliganPick.size;
  const foe = hero(g.players[AI].heroId);
  const mine = hero(g.players[ME].heroId);
  const side = (h: typeof foe, who: string): string => `<div class="versus-side ${colorClasses(h)}"><span class="portrait">${picture('heroes', h.id)}</span><b>${esc(h.name)}</b><small>${who}</small></div>`;
  return `<div class="opening">
    <div class="versus">${side(mine, 'You')}<strong>vs</strong>${side(foe, `${LEVEL_NAMES[level]} opponent`)}</div>
    <h1>Your opening hand</h1>
    <p class="level-note">You go ${g.active === ME ? 'first' : 'second, with one spare mana'}. Tap any card to replace it.</p>
    <div class="opening-cards">${cards}</div>
    <button class="btn primary wide" data-act="mull-go">${n === 0 ? 'Keep all' : `Replace ${n}`}</button>
  </div>`;
}

const isTarget = (targets: Target[], target: Target): boolean => targets.some((t) => sameTarget(t, target));
const letter = (i: number): string => String.fromCharCode(65 + i);

function renderUnit(unit: Unit, owner: PlayerId, targets: Target[]): string {
  const g = game!;
  const def = card(unit.cardId);
  const classes = ['unit', colorClasses(def)];
  let badge = '';
  const attackIndex = g.combat?.attackers.indexOf(unit.uid) ?? -1;
  if (isTarget(targets, { kind: 'unit', uid: unit.uid })) classes.push('target');
  if (owner === ME && myMain() && canAttack(g, unit)) classes.push('ready');
  if (attackPick.has(unit.uid)) {
    classes.push('picked');
    badge = ui('play');
  }
  if (attackIndex >= 0) {
    classes.push('attacking');
    badge = letter(attackIndex);
    if (blockFrom !== null && blockersFor(g, unit.uid).some((u) => u.uid === blockFrom)) classes.push('target');
  }
  if (blockPick.has(unit.uid)) {
    classes.push('picked');
    badge = `▸${letter(g.combat?.attackers.indexOf(blockPick.get(unit.uid)!) ?? 0)}`;
  }
  if (blockFrom === unit.uid) classes.push('selected');
  if (unit.stunTurns > 0) classes.push('stunned');
  if (selection?.kind === 'inspect' && selection.uid === unit.uid) classes.push('looked');
  const marks = unit.keywords.map((k) => picture('keywords', k)).join('') + (unit.stunTurns > 0 ? ui('stunned') : '');
  const attack = unitAttack(unit);
  const words = [...unit.keywords.map((k) => KEYWORD_NAMES[k]), unit.stunTurns > 0 ? 'Stunned' : ''].filter(Boolean).join(', ');
  return `<button class="${classes.join(' ')}" data-act="unit" data-uid="${unit.uid}" aria-label="${esc(def.name)}, ${attack} attack, ${unit.health} health${words ? `, ${words}` : ''}">
    <span class="art">${picture('cards', def.id)}</span>
    ${badge ? `<span class="badge">${badge}</span>` : ''}
    ${marks ? `<span class="unit-keys">${marks}</span>` : ''}
    <b class="atk ${attack > (def.attack ?? 0) ? 'up' : attack < (def.attack ?? 0) ? 'down' : ''}">${attack}</b>
    <b class="hp ${unit.health < unit.maxHealth ? 'hurt' : unit.maxHealth > (def.health ?? 1) ? 'up' : ''}">${unit.health}</b>
  </button>`;
}

/** What a player has besides units, in a row by their portrait: the hero's power, the land, artifacts, and my set traps. */
function renderRelics(owner: PlayerId, targets: Target[]): string {
  const g = game!;
  const { ability, id: heroId } = hero(g.players[owner].heroId);
  const powerOn = selection?.kind === 'ability' && selection.player === owner;
  const power =
    ability.kind === 'power'
      ? `<button class="relic power ${owner === ME && myMain() && canUsePower(g) ? 'ready' : ''} ${powerOn ? 'selected' : ''}" data-act="ability" data-p="${owner}" aria-label="${esc(ability.name)}, ${ability.cost} mana">${picture('powers', heroId)}<b class="power-cost">${ability.cost}</b></button>`
      : '';
  // The opponent's set traps are secret, so only mine are here.
  const traps = (owner === ME ? g.players[ME].traps : [])
    .map((id, index) => `<button class="relic trap ${selection?.kind === 'trap' && selection.index === index ? 'selected' : ''}" data-act="trap" data-i="${index}" data-card="${id}" aria-label="${esc(card(id).name)}, set">${picture('cards', id)}</button>`)
    .join('');
  const ground = land(g.players[owner].landId);
  const landChip = ground.effect
    ? `<button class="relic land ${ground.faction} ${selection?.kind === 'land' && selection.player === owner ? 'selected' : ''}" data-act="land" data-p="${owner}" aria-label="${esc(ground.name)}">${picture('lands', ground.id)}</button>`
    : '';
  const chips = g.players[owner].artifacts
    .map((a: Artifact) => {
      const def = card(a.cardId);
      const classes = ['relic', colorClasses(def)];
      if (owner === ME && myMain() && canActivate(g, a.uid)) classes.push('ready');
      if (selection?.kind === 'artifact' && selection.uid === a.uid) classes.push('selected');
      if (isTarget(targets, { kind: 'artifact', uid: a.uid })) classes.push('target');
      return `<button class="${classes.join(' ')}" data-act="artifact" data-uid="${a.uid}" aria-label="${esc(def.name)}, ${a.charges} left">${picture('cards', def.id)}<b>${a.charges}</b></button>`;
    })
    .join('');
  return `<div class="relics">${power}${landChip}${chips}${traps}</div>`;
}

function renderBoard(owner: PlayerId, targets: Target[]): string {
  const units = game!.players[owner].board.map((u) => renderUnit(u, owner, targets)).join('');
  return `<div class="board ${owner === ME ? 'mine' : 'theirs'}"><div class="row">${units}</div></div>`;
}

/** Ending the turn is all that is left: nothing to play, use or attack with. Taking back a set trap doesn't count. */
function onlyEnd(): boolean {
  const g = game!;
  return myMain() && !g.players[ME].board.some((u) => canAttack(g, u)) && legalActions(g).every((a) => a.type === 'end');
}

function renderGo(): string {
  if (myBlock()) return `<button class="end ready fight" data-act="go">${blockPick.size > 0 ? `Block ${blockPick.size}` : 'No block'}</button>`;
  if (myMain() && attackPick.size > 0) return `<button class="end ready fight" data-act="go">Attack ${attackPick.size}</button>`;
  if (myMain()) return `<button class="end ready ${onlyEnd() ? 'last' : ''}" data-act="go">End turn</button>`;
  return myDraft() ? '' : '<button class="end" disabled>Their turn</button>';
}

function renderHero(owner: PlayerId, targets: Target[]): string {
  const g = game!;
  const player = g.players[owner];
  const def = hero(player.heroId);
  const classes = ['hero', colorClasses(def), owner === ME ? 'mine' : 'theirs'];
  if (isTarget(targets, { kind: 'hero', player: owner })) classes.push('target');
  if (g.active === owner && g.winner === null) classes.push('active');
  // The opponent's set traps are secret: their held mana shows as unspent, and the traps as cards in hand.
  const held = reserved(player);
  const shownMana = owner === ME ? player.mana : player.mana + held;
  const gems = Array.from({ length: player.maxMana }, (_, i) => `<i class="${i < shownMana ? 'full' : i < shownMana + held ? 'held' : ''}"></i>`).join('');
  const spare = player.gem ? '<i class="full spare"></i>' : '';
  // Mine is counted at a glance as crystals; for the opponent the number is enough.
  const mana =
    owner === ME
      ? `<b>${shownMana}</b><span class="gems">${gems}${spare}</span>`
      : `<span class="gems"><i class="full"></i></span><b>${shownMana}<small>/${player.maxMana}</small></b>${player.gem ? `<span class="gems">${spare}</span>` : ''}`;
  const right =
    owner === ME
      ? `<span class="count-chip" data-pile="deck" aria-label="${player.deck.length} cards in your deck">${ui('deck')}${player.deck.length}</span>`
      : `<span class="count-chip" data-pile="hand" aria-label="${player.hand.length + player.traps.length} cards in their hand">${ui('hand')}${player.hand.length + player.traps.length}</span>
         <span class="count-chip" data-pile="deck" aria-label="${player.deck.length} cards in their deck">${ui('deck')}${player.deck.length}</span>
         <button class="icon-btn" data-act="menu" aria-label="Match log and menu">${ui('settings')}</button>`;
  return `<div class="${classes.join(' ')}" data-act="hero" data-p="${owner}">
    <button class="portrait" aria-label="${esc(def.name)}, ${Math.max(0, player.health)} health">${picture('heroes', def.id)}<b class="health">${Math.max(0, player.health)}</b></button>
    <div class="hero-mid">
      ${renderRelics(owner, targets)}
      <div class="mana" aria-label="${shownMana} of ${player.maxMana} mana">${mana}</div>
    </div>
    <div class="hero-right">${right}</div>
  </div>`;
}

/** The cards at the bottom: the hand as a fan, or what a draft offers in its place. */
function renderHand(): string {
  const g = game!;
  const drafted = (index: number): string => (selection?.kind === 'draft' && selection.index === index ? 'selected' : '');
  if (myDraft() && g.draft) {
    const { kind, options } = g.draft;
    const offers = options.map((id, index) => {
      if (kind === 'card') return `<button class="card playable ${colorClasses(card(id))} ${drafted(index)}" data-act="draft" data-i="${index}">${cardFace(card(id), costOf(g.players[ME], id))}</button>`;
      const def = upgrade(id);
      return `<button class="card playable upgrade ${def.faction} ${drafted(index)}" data-act="draft" data-i="${index}"><span class="face-in">
        <span class="art">${picture('upgrades', id)}</span><span class="card-name">${esc(def.name)}</span><span class="card-text"><span>${esc(upgradeText(def))}</span></span><span class="type-tag">Upgrade</span></span></button>`;
    });
    return `<div class="hand offers">${offers.join('')}</div>`;
  }
  const player = g.players[ME];
  const all = player.hand.map((id, index) => ({
    id, index, cost: costOf(player, id), on: selection?.kind === 'hand' && selection.index === index, look: myMain() && canPlay(g, index) ? 'playable' : '',
  }));
  const middle = (all.length - 1) / 2;
  const fan = all.map(({ id, index, cost, on, look }, i) => {
    const def = card(id);
    return `<button class="card ${colorClasses(def)} ${look} ${on ? 'selected' : ''}" style="--tilt:${((i - middle) * 2.4).toFixed(1)}deg;--drop:${(Math.abs(i - middle) ** 2 * 1.3).toFixed(1)}px" data-act="hand" data-i="${index}" data-card="${id}" aria-label="${esc(def.name)}, ${cost} mana">${cardFace(def, cost)}</button>`;
  });
  return `<div class="hand" style="--n:${all.length}">${fan.join('')}</div>`;
}

/** A unit's rules text with what has been done to it: stun and lost keywords. */
function unitNotes(unit: Unit): string {
  const def = card(unit.cardId);
  // The unit's keywords as they are now (it may have gained or lost some), then what the card does.
  const notes = [...unit.keywords.map((k) => KEYWORD_RULES[k]), effectsText(def)];
  if (unit.stunTurns > 0) notes.push(`Stunned. ${STUN_RULE}`);
  return notes.filter(Boolean).join(' ') || 'No abilities.';
}

/** The unit an upgrade is being picked for. A trap may have killed it since. */
function draftedUnitName(uid: number): string {
  const found = findUnit(uid);
  return found ? card(found.unit.cardId).name : 'the lost unit';
}

/** What is selected, in words, with the button that acts on it. Nothing when nothing is selected. */
function renderInspect(targets: Target[]): string {
  const g = game!;
  let title = '';
  /** The line under the title. */
  let kind = '';
  let body = '';
  let action = '';
  const sel = selection;
  const shown = sel?.kind === 'hand' ? g.players[ME].hand[sel.index] : sel?.kind === 'draft' && g.draft?.kind === 'card' ? g.draft.options[sel.index] : undefined;
  if (sel?.kind === 'draft' && g.draft?.kind === 'upgrade' && g.draft.options[sel.index] !== undefined) {
    const def = upgrade(g.draft.options[sel.index]!);
    title = def.name;
    kind = 'Upgrade';
    body = `${draftedUnitName(g.draft.unit)} gets ${upgradeText(def)}.${(def.keywords ?? []).map((k) => ` ${KEYWORD_RULES[k]}`).join('')}`;
    action = '<button class="btn primary" data-act="take">Take</button>';
  } else if (sel?.kind === 'land') {
    const ground = land(g.players[sel.player].landId);
    title = ground.name;
    kind = sel.player === ME ? 'Your land' : "Opponent's land";
    body = landText(ground);
  } else if ((sel?.kind === 'hand' || sel?.kind === 'draft') && shown !== undefined) {
    const def = card(shown);
    const cost = costOf(g.players[ME], def.id);
    title = def.name;
    kind = `${cost} mana${cost < def.cost ? ` (was ${def.cost})` : ''} · ${typeLine(def)}`;
    body = cardText(def) || 'No abilities.';
    if (sel.kind === 'draft') action = '<button class="btn primary" data-act="take">Take</button>';
    else if (!myMain()) action = '<span class="say">Not now</span>';
    else if (!canPlay(g, sel.index)) {
      const why = cost > spendable(g.players[ME]) ? 'Not enough mana' : def.type === 'unit' || def.type === 'artifact' ? 'No room' : 'Nothing for it to do';
      action = `<span class="say">${why}</span>`;
    } else if (targets.length > 0) action = '<span class="say go">Drag to a target, or tap one</span>';
    else action = `<span class="say go">Drag up to ${def.type === 'trap' ? 'set' : 'play'}</span>`;
  } else if (sel?.kind === 'trap' && g.players[ME].traps[sel.index] !== undefined) {
    const def = card(g.players[ME].traps[sel.index]!);
    title = def.name;
    kind = `Your set trap · holding ${def.cost} mana`;
    body = cardText(def);
    if (myMain()) action = '<button class="btn primary" data-act="disarm">Disarm</button>';
  } else if (sel?.kind === 'artifact') {
    const mine = g.players[ME].artifacts.find((a) => a.uid === sel.uid);
    const artifact = mine ?? g.players[AI].artifacts.find((a) => a.uid === sel.uid);
    if (artifact) {
      const def = card(artifact.cardId);
      title = def.name;
      kind = `Artifact · ${artifact.charges} ${artifact.charges === 1 ? 'charge' : 'charges'} left`;
      body = cardText(def);
      if (mine && myMain() && canActivate(g, mine.uid)) {
        action = targets.length > 0 ? '<span class="say go">Tap a target</span>' : '<button class="btn primary" data-act="use">Use</button>';
      } else if (mine?.used) action = '<span class="say">Used this turn</span>';
    }
  } else if (sel?.kind === 'inspect' && findUnit(sel.uid)) {
    const { unit } = findUnit(sel.uid)!;
    title = card(unit.cardId).name;
    kind = `${unitAttack(unit)} attack · ${unit.health} health`;
    body = unitNotes(unit);
  } else if (sel?.kind === 'ability') {
    const owner = hero(g.players[sel.player].heroId);
    title = owner.ability.name;
    kind = `${owner.name} · ${owner.ability.kind === 'power' ? `power, ${owner.ability.cost} mana` : owner.ability.kind === 'opening' ? 'opening' : 'passive'}`;
    body = abilityText(owner.ability);
    if (owner.ability.kind === 'power' && sel.player === ME) {
      if (myMain() && canUsePower(g)) {
        action = targets.length > 0 ? '<span class="say go">Tap a target</span>' : '<button class="btn primary" data-act="usepower">Use</button>';
      } else if (g.players[ME].powerUsed) action = `<span class="say">Used this ${owner.ability.oncePerGame ? 'game' : 'turn'}</span>`;
      else if (myMain()) action = '<span class="say">Not enough mana</span>';
    }
  }

  if (!title) return '';
  // While aiming, the panel shrinks to a strip so every target stays in view.
  const aiming = targets.length > 0;
  return `<div class="inspect ${aiming ? 'aiming' : ''}"><div class="inspect-text"><b>${esc(title)}</b><small>${esc(kind)}</small>${aiming ? '' : `<p>${esc(body)}</p>`}</div>${action}</div>`;
}

/** How many turns of a match still explain the basic moves. */
const HINT_TURNS = 6;

/** What the player has to decide, in the middle of the table. Nothing when the table says it already. */
function promptText(): string {
  const g = game!;
  if (myDraft()) return g.draft?.kind === 'upgrade' ? `Pick an upgrade for ${draftedUnitName(g.draft.unit)}` : 'Pick a card to add to your hand';
  if (myBlock()) return blockFrom !== null ? 'Now tap the attacker to block' : 'Drag units onto attackers to block';
  if (!myMain() || g.turn > HINT_TURNS || attackPick.size > 0) return '';
  if (g.players[ME].hand.some((_, i) => canPlay(g, i))) return 'Drag a card up to play it';
  return g.players[ME].board.some((u) => canAttack(g, u)) ? 'Drag units up to attack' : '';
}

function renderResult(): string {
  if (!game || game.winner === null) return '';
  const [text, look] = game.winner === 'draw' ? ['Draw', 'draw'] : game.winner === ME ? ['Victory', 'win'] : ['Defeat', 'loss'];
  const goals = (reward?.goals ?? []).map((goal) => `<p class="reward">${ui('check')}<span>${esc(goal.text)}</span><b>${ui('gold')}+${goal.gold}</b></p>`).join('');
  return `<div class="result ${look}"><div class="result-in">
    <span class="medal">${ui(look === 'win' ? 'trophy' : look === 'loss' ? 'defeat' : 'draw')}</span><h1>${text}</h1>
    <p class="reward">${ui('play')}<span>Match played</span><b>${ui('gold')}+${reward?.gold ?? 0}</b></p>${goals}
    <button class="btn primary wide" data-act="again">Continue</button></div></div>`;
}

function renderMenu(): string {
  if (!menuOpen || !game || game.winner !== null) return '';
  // The opponent's secret plays are left out here too.
  const lines = game.log
    .filter((entry) => entry.player === ME || !entry.secret)
    .map((entry) => `<span class="${entry.player === ME ? 'me' : ''}">${entry.player === ME ? 'You' : 'Opponent'} ${esc(entry.text)}.</span>`)
    .reverse()
    .join('');
  const concede = confirmConcede
    ? '<button class="btn danger" data-act="concede-yes">Give up? No gold or goals</button>'
    : '<button class="btn" data-act="concede">Concede</button>';
  return `<div class="menu-sheet"><header class="screen-head"><h1>Match log</h1><span class="level-note">${LEVEL_NAMES[level]} opponent</span></header><div class="menu-log">${lines}</div>
    <div class="screen-foot">${concede}<button class="btn primary grow" data-act="menu">Back to the match</button></div></div>`;
}

export function renderMatch(): string {
  if (!game) return '';
  if (game.phase === 'mulligan') return decider(game) === ME ? renderMulligan() : '<div class="opening"><p class="level-note">Opponent is choosing cards…</p></div>';
  const targets = currentTargets();
  const field = (owner: PlayerId): string => `<div class="field ${owner === ME ? 'near' : 'far'} ${colorClasses(hero(game!.players[owner].heroId))}"></div>`;
  return `<div class="table ${targets.length > 0 ? 'is-aiming' : ''}">
    ${field(AI)}${field(ME)}
    ${renderHero(AI, targets)}
    ${renderBoard(AI, targets)}
    <div class="middle"><p>${esc(promptText())}</p>${renderGo()}</div>
    ${renderBoard(ME, targets)}
    ${renderHero(ME, targets)}
    ${renderHand()}
    ${renderInspect(targets)}
    ${renderMenu()}
    ${renderResult()}
  </div>`;
}
