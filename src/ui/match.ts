// One match on screen: the opening hand, the table, and the result. The player is always player 0. The screen is
// redrawn from the game state after every action, and taps are read from data-act.
import { AI_STYLES, LEVEL_NAMES, chooseAction } from '../game/ai';
import type { Level } from '../game/ai';
import { WINS_PER_CHEST } from '../game/collection';
import type { MatchPay } from '../game/collection';
import { colorsOf } from '../game/colors';
import { DECKS, HARD_DECKS, KEYWORD_NAMES, STUNNED, abilityText, card, cardTerms, deck, effectsText, hero, keywordTerm, land, landText, termsIn, upgrade, upgradeText } from '../game/content';
import {
  activateTargets, applyAction, blockersFor, canActivate, canAttack, canPlay, canUsePower, cloneState, costOf, createGame, decider, handBonus, legalActions,
  playTargets, powerTargets, reserved, sameTarget, spendable, unitAttack,
} from '../game/engine';
import type { Term } from '../game/content';
import type { FromRoom, RoomEvent, ToRoom } from '../online/protocol';
import { TURN_MS, VERSION } from '../online/protocol';
import { closeRecord, newRecord, writeDown } from '../game/record';
import type { MatchRecord } from '../game/record';
import { parseMatch, serializeMatch } from '../game/saved-match';
import type { Action, Artifact, DeckDef, Draft, GameState, LogEntry, PlayerId, Target, Unit } from '../game/types';
import { keepRecord } from './account';
import { picture, ui } from './art';
import { cardFace } from './card-view';
import { colorClasses, esc, marked, termRows } from './common';
import { ARROW, leaving, pointArrow, reaching } from './arrow';
import type { Grab } from './drag';
import { clearFx, lookBefore, pilePlace, showAction } from './fx';
import type { Before } from './fx';
import { openRoom } from './online';
import type { Line } from './online';
import { shell } from './effects';
import { REVEAL_MS, fade, putBack, reveal } from './motion';
import type { Held } from './motion';
import { chestBar, getProfile, rewardMatch } from './profile';
import { placeOf, stageEl } from './stage';
import type { Place } from './stage';
import { MATCH_KEY, readStored, writeStored } from './storage';

const ME: PlayerId = 0;
const AI: PlayerId = 1;
/** A pause before each thing the opponent does, so the last one can be taken in. */
const AI_STEP_MS = 1100;
const NEWS_KEPT = 2;

type Selection =
  | { kind: 'hand'; index: number }
  | { kind: 'trap'; index: number }
  | { kind: 'draft'; index: number }
  | { kind: 'artifact'; uid: number }
  | { kind: 'inspect'; uid: number }
  | { kind: 'ability'; player: PlayerId }
  | { kind: 'kept'; player: PlayerId }
  | { kind: 'land'; player: PlayerId };

let game: GameState | null = null;
let selection: Selection | null = null;
let aiStyle = AI_STYLES.red!;
/** The opponent's difficulty for this match, fixed when it starts. */
let level: Level = 'normal';
/** This match written down, until it is over. */
let record: MatchRecord | null = null;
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
/** What just happened, told in the middle of the table until the player does something. */
let news: LogEntry[] = [];
/** Lines already on the screen: only a new one fades in. */
const newsSeen = new WeakSet<LogEntry>();

/** A match against a friend, which the server plays: this screen sends what the player does and shows what comes back. */
interface FriendMatch {
  id: string;
  foe: string;
  line: Line<ToRoom>;
  /** Whether this device and the friend's are connected. */
  up: boolean;
  here: boolean;
  /** When whoever must act runs out of time, by this device's clock. */
  ends: number;
  /** What the player did, until the server answers. `held` is a card still in the air. */
  sent: { held: Held | null } | null;
  /** What happened and hasn't been shown yet, each with when its clock ends. */
  queue: (RoomEvent & { ends: number })[];
  /** Puts down the friend's card that is being shown. */
  landing: (() => void) | null;
}
let friend: FriendMatch | null = null;
export const friendMatchId = (): string | null => friend?.id ?? null;
const foeName = (): string => friend?.foe ?? 'Opponent';

/** Redraws the screen; set once by main.ts. */
let redraw: () => void = () => undefined;
export const onRedraw = (fn: () => void): void => {
  redraw = () => {
    fn();
    drawLinks();
  };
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
  news = [];
}

/** A browser makes its own only on a secure page, which the game on a home network isn't. */
const newId = (): string => crypto.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replaceAll('x', () => ((Math.random() * 16) | 0).toString(16));

export function startMatch(myDeck: string | DeckDef): void {
  level = getProfile().level;
  // The deck picked by the player is left out, in its hard version too, so a match is never a deck against itself.
  const others = Object.values(level === 'hard' ? HARD_DECKS : DECKS).filter((d) => d.id !== myDeck && d.id !== `hard-${String(myDeck)}`);
  const theirDeck = others[Math.floor(Math.random() * others.length)] ?? myDeck;
  const seed = (Math.random() * 2 ** 31) | 0;
  game = createGame([myDeck, theirDeck], seed);
  const whole = (d: string | DeckDef): DeckDef => (typeof d === 'string' ? deck(d) : d);
  record = newRecord({ id: newId(), at: Date.now(), version: VERSION, level, decks: [whole(myDeck), whole(theirDeck)], seed });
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
  // The server keeps a match against a friend.
  if (friend) return;
  writeStored(MATCH_KEY, game && game.winner === null ? serializeMatch({ state: game, level, ...(record ? { record } : {}) }) : null);
}

function leaveMatch(): void {
  clearTimeout(aiTimer);
  const wasFriend = friend !== null;
  if (!wasFriend) closeMatchRecord();
  friend?.line.close();
  friend = null;
  game = null;
  menuOpen = confirmConcede = false;
  clearPicks();
  clearFx();
  if (!wasFriend) saveMatch();
}

const wholeCard = (id: string): string => `<div class="card ${colorClasses(card(id))}">${cardFace(card(id))}</div>`;

/**
 * Does an action for either player, redraws, shows what it did, and hands on to the opponent if they are next.
 * `held` is the card being played, when it is in the air over the table.
 */
function step(action: Action, who: PlayerId, held: Held | null = null): void {
  if (!game) return;
  const before = lookBefore(cloneState(game));
  const last = game.log.at(-1);
  applyAction(game, action);
  const log = game.log.slice(last ? game.log.lastIndexOf(last) + 1 : 0);
  if (record) writeDown(record, before.state.turn, action, log);
  const busy = showStep(before, log, action, who, held);
  if (game.winner === null && decider(game) === AI) scheduleAi(Math.max(busy, AI_STEP_MS));
}

/** Shows an action that is now in `game`. Returns how long that takes. */
function showStep(before: Before, log: LogEntry[], action: Action, who: PlayerId, held: Held | null): number {
  if (who === ME) clearPicks();
  // The player knows what they did themselves; what came of it is news.
  news = [...news, ...log.filter((e) => (e.player === ME ? who === AI : !e.secret))].slice(-NEWS_KEPT);
  // Pay before the save is cleared, so a match can't end unpaid.
  payIfOver();
  saveMatch();
  redraw();
  return showAction(before, game!, action, who, ME, wholeCard, held);
}

/** The match is over or given up. */
function closeMatchRecord(): void {
  if (!record || !game) return;
  closeRecord(record, game);
  keepRecord(record);
  record = null;
}

function payIfOver(): void {
  if (friend || !game || game.winner === null || reward) return;
  closeMatchRecord();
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
    const held = reveal(wholeCard(played), `${foeName()} plays`, pilePlace(AI, 'hand') ?? { left: 0, top: 0, width: 40, height: 40 });
    aiTimer = setTimeout(() => step(action, AI, held), REVEAL_MS);
  }, wait);
}

function act(action: Action, held: Held | null = null): void {
  if (!friend) return step(action, ME, held);
  // One thing at a time. With no connection nothing is done, and the screen says so.
  if (!friend.sent && friend.line.send({ type: 'act', action })) {
    friend.sent = { held };
    return;
  }
  if (held) fade(held);
  redraw();
}

/** Opens the match with this id and shows it, from the start or from wherever it is by now. */
export function joinFriendMatch(id: string): void {
  if (friend?.id === id) return;
  clearTimeout(aiTimer);
  friend?.line.close();
  const line = openRoom(id, (message) => friend?.id === id && hearRoom(message), (up) => {
    if (friend?.id !== id || friend.up === up) return;
    friend.up = up;
    if (game) redraw();
  });
  friend = { id, foe: '', line, up: true, here: true, ends: 0, sent: null, queue: [], landing: null };
}

/** Lets go of what was sent, which may still hold a card in the air. */
function answered(): Held | null {
  const held = friend!.sent?.held ?? null;
  friend!.sent = null;
  return held;
}

function hearRoom(message: FromRoom): void {
  const now = friend!;
  switch (message.type) {
    case 'state': {
      clearTimeout(aiTimer);
      aiTimer = undefined;
      now.queue = [];
      now.landing = null;
      const held = answered();
      if (held) fade(held);
      const first = now.foe === '';
      Object.assign(now, { foe: message.foe, here: message.here, ends: Date.now() + message.left });
      game = message.view;
      if (first) {
        reward = null;
        menuOpen = confirmConcede = false;
        clearFx();
      }
      // The opening hand's picks last until the hands are settled.
      if (first || game.phase !== 'mulligan') clearPicks();
      return redraw();
    }
    case 'event':
      now.queue.push({ ...message, ends: Date.now() + message.left });
      // What the player did themselves is shown at once, not after what is still moving.
      if (message.who === ME && now.queue.length === 1) {
        clearTimeout(aiTimer);
        aiTimer = undefined;
        // A card still being turned over is put down first.
        const first = now.landing;
        now.landing = null;
        first?.();
        clearTimeout(aiTimer);
        aiTimer = undefined;
      }
      return showNext();
    case 'here':
      now.here = message.here;
      return game ? redraw() : undefined;
    case 'refused': {
      const held = answered();
      if (held) fade(held);
      return redraw();
    }
    case 'old-page':
      return location.reload();
    case 'gone':
      leaveMatch();
      return redraw();
  }
}

/** Shows what the friend did, one thing after another, at the pace the computer plays. */
function showNext(): void {
  if (!friend || !game || aiTimer !== undefined) return;
  const next = friend.queue.shift();
  if (!next) return;
  const then = (ms: number, what: () => void): void => {
    aiTimer = setTimeout(() => {
      aiTimer = undefined;
      what();
    }, ms);
  };
  const show = (held: Held | null): void => {
    const before = lookBefore(cloneState(game!));
    game = next.view;
    friend!.ends = next.ends;
    const busy = showStep(before, next.news, next.action, next.who, held);
    then(next.who === ME ? busy : Math.max(busy, AI_STEP_MS), showNext);
  };
  if (next.who === ME) return show(answered());
  if (next.action.type !== 'play' || next.cardId === undefined) return show(null);
  // The card was unknown until now.
  game.players[AI].hand[next.action.handIndex] = next.cardId;
  const held = reveal(wholeCard(next.cardId), `${foeName()} plays`, pilePlace(AI, 'hand') ?? { left: 0, top: 0, width: 40, height: 40 });
  const land = (): void => {
    if (friend) friend.landing = null;
    show(held);
  };
  friend.landing = land;
  then(REVEAL_MS, land);
}

const secondsLeft = (): number => Math.min(TURN_MS / 1000, Math.max(0, Math.ceil((friend!.ends - Date.now()) / 1000)));
/** The seconds left, against a friend. Kept up to date without a redraw, which would end a drag. */
const renderClock = (): string => (friend && game?.winner === null ? `<span class="clock ${secondsLeft() <= 10 ? 'low' : ''}" role="timer">${secondsLeft()}</span>` : '');
setInterval(() => {
  const clock = friend && document.querySelector('.clock');
  if (!clock) return;
  const text = `${secondsLeft()}`;
  if (clock.textContent !== text) clock.textContent = text;
  clock.classList.toggle('low', secondsLeft() <= 10);
}, 200);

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

/**
 * Draws a line from each of my blockers to its attacker. The lines are measured from the units, so they are drawn after
 * the screen is, and again when it changes size.
 */
function drawLinks(): void {
  document.querySelector('.links')?.remove();
  const table = document.querySelector<HTMLElement>('.table');
  if (!table || !myBlock() || blockPick.size === 0) return;
  const lines = [...blockPick.keys()].map((uid) => `<g class="arrow" data-act="link" data-uid="${uid}"><path class="grip"/>${ARROW}</g>`).join('');
  table.insertAdjacentHTML('beforeend', `<svg class="links" aria-hidden="true">${lines}</svg>`);
  const { left, top } = placeOf(table);
  const inTable = (uid: number): Place => {
    const p = placeOf(targetEl({ kind: 'unit', uid })!);
    return { ...p, left: p.left - left, top: p.top - top };
  };
  for (const [blocker, attacker] of blockPick) {
    const line = table.querySelector(`.links [data-uid="${blocker}"]`)!;
    // A blocker stands a step forward, with its keywords on its top edge: the line starts above both.
    const from = leaving(inTable(blocker), true);
    from.y -= targetEl({ kind: 'unit', uid: blocker })!.querySelector('.unit-keys') ? 16 : 8;
    line.querySelector('.grip')!.setAttribute('d', pointArrow(line, from, reaching(inTable(attacker), true)));
  }
}
new ResizeObserver(drawLinks).observe(stageEl);

const targetEl = (t: Target): HTMLElement | null =>
  document.querySelector(t.kind === 'hero' ? `.hero[data-p="${t.player}"]` : `${t.kind === 'unit' ? '.unit' : '.relic:not(.land)'}[data-uid="${t.uid}"]`);

/**
 * What picking this up would do, or null when it can't be picked up. Called as a drag begins. The screen isn't
 * redrawn until it ends, so where it may go is marked on the elements themselves.
 */
export function matchGrab(from: HTMLElement): Grab | null {
  const el = from.closest<HTMLElement>('[data-act]');
  const table = document.querySelector<HTMLElement>('.table');
  if (!game || !el || !table || menuOpen || friend?.sent) return null;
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
    document.querySelector('.info')?.remove();
    document.querySelectorAll('.target').forEach((t) => t.classList.remove('target'));
    targets.forEach((t) => t.classList.add('target'));
    table.classList.toggle('is-aiming', targets.length > 0);
    return targets;
  };
  /** For what is aimed by the current selection. Let go over nothing, it stays chosen and a tap can aim it. */
  const aimed = (lifts: boolean, line: number): Grab => {
    const goals = currentTargets().map((target) => ({ target, el: targetEl(target) })).filter((g): g is { target: Target; el: HTMLElement } => g.el !== null);
    showWards();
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
        // Dragged out but not playable: it stays chosen, so the info box says why.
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
  // A block is moved by any part of it: the blocker, the line, or the attacker's end of the line.
  const holder = what === 'unit' && myBlock() ? [...blockPick].find(([, attacker]) => attacker === Number(uid))?.[0] : undefined;
  const mine = what === 'unit' || what === 'link' ? game.players[ME].board.find((u) => u.uid === (holder ?? Number(uid))) : undefined;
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
    // The line being moved is the one under the finger now.
    document.querySelector(`.links [data-uid="${mine.uid}"]`)?.remove();
    return {
      // A line, so both units and their numbers stay in view while choosing.
      el: targetEl({ kind: 'unit', uid: mine.uid })!, targets, line: Infinity, lifts: false, aims: true,
      drop: (over) => {
        blockPick.delete(mine.uid);
        if (over) setBlock(mine.uid, Number(over.dataset.uid));
        redraw();
      },
    };
  }
  return null;
}

/** Says why a warded unit can't be picked, when something is being aimed at its side: all of them, or the one tapped. */
function showWards(only?: number): void {
  const theirs = game!.players[AI].board;
  if (!currentTargets().some((t) => (t.kind === 'hero' ? t.player === AI : t.kind === 'unit' && theirs.some((u) => u.uid === t.uid)))) return;
  for (const unit of theirs) {
    const el = unit.keywords.includes('ward') && (only === undefined || only === unit.uid) ? targetEl({ kind: 'unit', uid: unit.uid }) : null;
    if (el) shell(placeOf(el), 0, 'hold');
  }
}

function tapUnit(uid: number): void {
  if (!game || aim({ kind: 'unit', uid })) return;
  const found = findUnit(uid);
  if (!found) return;
  showWards(uid);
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
  record = left.record ?? null;
  // The cards may have changed since it was left.
  if (record && record.version !== VERSION) record.mixed = true;
  enterMatch();
  return true;
}

/**
 * Handles a tap while a match is on. Whatever isn't a button lets go of the selection. A tap on a card only reads it:
 * cards are played by dragging. A keyboard can't drag, so there a second press plays it.
 */
export function matchTap(data: DOMStringMap, keyboard = false): void {
  news = [];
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
      if (friend) {
        // The server ends it for both, and its answer shows the result.
        friend.line.send({ type: 'concede' });
        menuOpen = confirmConcede = false;
      } else leaveMatch();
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
    case 'kept':
      selection = { kind: 'kept', player: Number(data.p) as PlayerId };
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
    <div class="versus">${side(mine, 'You')}<strong>vs</strong>${side(foe, friend ? friend.foe : `${LEVEL_NAMES[level]} opponent`)}</div>
    <h1>Your opening hand</h1>
    <p class="level-note">You go ${g.active === ME ? 'first' : 'second, with one spare mana'}. Tap any card to replace it.</p>
    ${renderClock()}
    <div class="opening-cards">${cards}</div>
    <button class="btn primary wide" data-act="mull-go">${n === 0 ? 'Keep all' : `Replace ${n}`}</button>
  </div>`;
}

const isTarget = (targets: Target[], target: Target): boolean => targets.some((t) => sameTarget(t, target));
/** The arrows on a unit that attacks, pointing where it is going. */
const MARCH = '<svg class="march" viewBox="0 0 44 32" aria-hidden="true"><path d="M5 30 22 22 39 30"/><path d="M5 20 22 12 39 20"/><path d="M5 10 22 2 39 10"/></svg>';

function renderUnit(unit: Unit, owner: PlayerId, targets: Target[]): string {
  const g = game!;
  const def = card(unit.cardId);
  const classes = ['unit', colorClasses(def)];
  const blocked = [...blockPick.values()].includes(unit.uid);
  const attacks = attackPick.has(unit.uid) || (g.combat?.attackers.includes(unit.uid) ?? false);
  if (isTarget(targets, { kind: 'unit', uid: unit.uid })) classes.push('target');
  if (owner === ME && myMain() && canAttack(g, unit)) classes.push('ready');
  if (attackPick.has(unit.uid) || blockPick.has(unit.uid)) classes.push('picked');
  if (g.combat?.attackers.includes(unit.uid)) {
    classes.push('attacking');
    if (blockFrom !== null && blockersFor(g, unit.uid).some((u) => u.uid === blockFrom)) classes.push('target');
  }
  if (blockFrom === unit.uid) classes.push('selected');
  if (unit.stunTurns > 0) classes.push('stunned');
  if (selection?.kind === 'inspect' && selection.uid === unit.uid) classes.push('looked');
  const terms = unit.keywords.map((k) => ({ k, term: keywordTerm(k) }));
  const marks = terms.filter(({ term }) => term.group !== 'status').map(({ k, term }) => `<i class="t-${term.group}" data-k="${k}">${picture('keywords', k)}</i>`).join('');
  // Something wrong with a unit is written out: it changes what the unit can do right now.
  const wrong = [...(unit.stunTurns > 0 ? [STUNNED] : []), ...terms.map(({ term }) => term).filter((term) => term.group === 'status')];
  const statuses = wrong.map((term) => `<span>${esc(term.name)}</span>`).join('');
  const attack = unitAttack(unit);
  const words = [...unit.keywords.map((k) => KEYWORD_NAMES[k]), unit.stunTurns > 0 ? 'Stunned' : '', attacks ? (blocked ? 'attacking, blocked' : 'attacking') : '', blockPick.has(unit.uid) ? `blocking ${card(findUnit(blockPick.get(unit.uid)!)!.unit.cardId).name}` : ''].filter(Boolean).join(', ');
  return `<button class="${classes.join(' ')}" data-act="unit" data-uid="${unit.uid}" aria-label="${esc(def.name)}, ${attack} attack, ${unit.health} health${words ? `, ${words}` : ''}">
    <span class="art">${picture('cards', def.id)}</span>
    ${attacks && !blocked ? MARCH : ''}
    ${marks ? `<span class="unit-keys">${marks}</span>` : ''}
    ${statuses ? `<span class="unit-status">${statuses}</span>` : ''}
    <b class="atk ${attack > (def.attack ?? 0) ? 'up' : attack < (def.attack ?? 0) ? 'down' : ''}">${attack}</b>
    <b class="hp ${unit.health < unit.maxHealth ? 'hurt' : unit.maxHealth > (def.health ?? 1) ? 'up' : ''}">${unit.health}</b>
  </button>`;
}

/** What a player has besides units, in a row by their portrait: the hero's power, an upgrade kept for their next unit, the land, artifacts, and my set traps. */
function renderRelics(owner: PlayerId, targets: Target[]): string {
  const g = game!;
  const { ability, id: heroId } = hero(g.players[owner].heroId);
  const powerOn = selection?.kind === 'ability' && selection.player === owner;
  const power =
    ability.kind === 'power'
      ? `<button class="relic power ${owner === ME && myMain() && canUsePower(g) ? 'ready' : ''} ${powerOn ? 'selected' : ''}" data-act="ability" data-p="${owner}" aria-label="${esc(ability.name)}, ${ability.cost} mana">${picture('powers', heroId)}<b class="power-cost">${ability.cost}</b></button>`
      : '';
  const keptId = g.players[owner].keptUpgrade;
  const kept = keptId === undefined ? '' : `<button class="relic kept ${upgrade(keptId).faction} ${selection?.kind === 'kept' && selection.player === owner ? 'selected' : ''}" data-act="kept" data-p="${owner}" aria-label="${esc(upgrade(keptId).name)}, for the next unit">${picture('upgrades', keptId)}</button>`;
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
  return `<div class="relics">${power}${kept}${landChip}${chips}${traps}</div>`;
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

/** What the main button does while something with a use of its own is selected. */
function ownAction(): { act: string; label: string } | null {
  const g = game!;
  if (selection?.kind === 'draft' && myDraft()) return { act: 'take', label: 'Take' };
  if (!myMain() || currentTargets().length > 0) return null;
  if (selection?.kind === 'trap') return { act: 'disarm', label: 'Disarm' };
  if (selection?.kind === 'artifact' && canActivate(g, selection.uid)) return { act: 'use', label: 'Use' };
  if (selection?.kind === 'ability' && selection.player === ME && canUsePower(g)) return { act: 'usepower', label: 'Use' };
  return null;
}

function renderGo(): string {
  const own = ownAction();
  if (own) return `<button class="end ready fight" data-act="${own.act}">${own.label}</button>`;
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

/** Where along its bottom edge a card grows from when it is read, so the ones at the ends stay on the screen. */
const growFrom = (i: number, count: number): string => `${count > 1 ? Math.round((i / (count - 1)) * 100) : 50}%`;

/** The cards at the bottom: the hand as a fan, or what a draft offers in its place. */
function renderHand(): string {
  const g = game!;
  const drafted = (index: number): string => (selection?.kind === 'draft' && selection.index === index ? 'selected' : '');
  if (myDraft() && g.draft) {
    const { kind, options } = g.draft;
    const offers = options.map((id, index) => {
      if (kind === 'card') return `<button class="card playable ${colorClasses(card(id))} ${drafted(index)}" style="--grow:${growFrom(index, options.length)}" data-act="draft" data-i="${index}">${cardFace(card(id), costOf(g.players[ME], id))}</button>`;
      const def = upgrade(id);
      return `<button class="card playable upgrade ${def.faction} ${drafted(index)}" style="--grow:${growFrom(index, options.length)}" data-act="draft" data-i="${index}"><span class="face-in">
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
    return `<button class="card ${colorClasses(def)} ${look} ${on ? 'selected' : ''}" style="--tilt:${((i - middle) * 2.4).toFixed(1)}deg;--drop:${(Math.abs(i - middle) ** 2 * 1.3).toFixed(1)}px;--grow:${growFrom(i, all.length)}" data-act="hand" data-i="${index}" data-card="${id}" aria-label="${esc(def.name)}, ${cost} mana">${cardFace(def, cost, handBonus(player, index))}</button>`;
  });
  return `<div class="hand" style="--n:${all.length}">${fan.join('')}</div>`;
}

/** The unit an upgrade is being picked for. A trap may have killed it since. */
function draftedUnitName({ unit: uid, cardId }: Extract<Draft, { kind: 'upgrade' }>): string {
  if (cardId !== undefined) {
    const def = card(cardId);
    return `${def.name} (${def.attack}/${def.health}), now in your hand`;
  }
  if (uid === null) return 'the next unit you play';
  const found = findUnit(uid);
  return found ? card(found.unit.cardId).name : 'the lost unit';
}

interface Info {
  /** Only for what has no name on the table. A card in the hand is read off the card itself. */
  title?: string;
  text?: string;
  terms: Term[];
  /** What to do with it, or why it can't be used. */
  hint?: string;
}

function selectedInfo(targets: Target[]): Info | null {
  const g = game!;
  const sel = selection;
  if (!sel) return null;
  const me = g.players[ME];
  switch (sel.kind) {
    case 'hand': {
      const id = me.hand[sel.index];
      if (id === undefined) return null;
      const def = card(id);
      let hint = '';
      if (myMain() && !canPlay(g, sel.index)) hint = costOf(me, id) > spendable(me) ? 'Not enough mana' : def.type === 'unit' || def.type === 'artifact' ? 'No room for it' : 'Nothing for it to do';
      else if (targets.length > 0) hint = 'Drag to a target, or tap one';
      else if (myMain() && g.turn <= HINT_TURNS) hint = `Drag up to ${def.type === 'trap' ? 'set' : 'play'}`;
      const gained = (handBonus(me, sel.index)?.keywords ?? []).filter((k) => !def.keywords?.includes(k));
      return { terms: [...gained.map(keywordTerm), ...cardTerms(def)], hint };
    }
    case 'draft': {
      const id = g.draft?.options[sel.index];
      if (id === undefined) return null;
      return { terms: g.draft!.kind === 'card' ? cardTerms(card(id)) : (upgrade(id).keywords ?? []).map(keywordTerm) };
    }
    case 'trap': {
      const id = me.traps[sel.index];
      if (id === undefined) return null;
      const def = card(id);
      const text = effectsText(def);
      return { title: def.name, text, terms: termsIn(text), hint: `Set, holding ${def.cost} mana` };
    }
    case 'artifact': {
      const mine = me.artifacts.find((a) => a.uid === sel.uid);
      const artifact = mine ?? g.players[AI].artifacts.find((a) => a.uid === sel.uid);
      if (!artifact) return null;
      const text = effectsText(card(artifact.cardId), true);
      return { title: card(artifact.cardId).name, text, terms: termsIn(text), hint: targets.length > 0 ? 'Tap a target' : mine?.used ? 'Used this turn' : '' };
    }
    case 'inspect': {
      const found = findUnit(sel.uid);
      if (!found) return null;
      const { unit } = found;
      const text = effectsText(card(unit.cardId), true);
      const terms = [...(unit.stunTurns > 0 ? [STUNNED] : []), ...unit.keywords.map(keywordTerm), ...termsIn(text)];
      const hint = blockFrom === unit.uid ? 'Now tap the attacker to block' : '';
      if (!text && terms.length === 0) {
        // A unit just picked to fight, with nothing to tell about it.
        if (hint || attackPick.has(unit.uid) || blockPick.has(unit.uid)) return hint ? { terms, hint } : null;
        return { title: card(unit.cardId).name, text: 'No abilities.', terms };
      }
      return { title: card(unit.cardId).name, text, terms, hint };
    }
    case 'land': {
      const ground = land(g.players[sel.player].landId);
      const text = landText(ground);
      return { title: ground.name, text, terms: termsIn(text) };
    }
    case 'kept': {
      const id = g.players[sel.player].keptUpgrade;
      if (id === undefined) return null;
      const def = upgrade(id);
      return { title: def.name, text: `The next unit ${sel.player === ME ? 'you play' : `${foeName()} plays`} gets ${upgradeText(def)}.`, terms: (def.keywords ?? []).map(keywordTerm) };
    }
    case 'ability': {
      const { ability } = hero(g.players[sel.player].heroId);
      const text = abilityText(ability);
      let hint = '';
      if (targets.length > 0) hint = 'Tap a target';
      else if (ability.kind === 'power' && sel.player === ME && myMain() && !canUsePower(g)) {
        hint = me.powerUsed ? `Used this ${ability.oncePerGame ? 'game' : 'turn'}` : ability.cost > spendable(me) ? 'Not enough mana' : me.keptUpgrade !== undefined && ability.effect.type === 'upgradeNext' ? 'Play a unit to use the upgrade you have' : 'Nothing for it to do';
      }
      return { title: ability.name, text, terms: termsIn(text), hint };
    }
  }
}

/**
 * What the selected thing's keywords and statuses mean, a row each, in the gap between the two sides. It never takes
 * a tap, and never lies over the hand or a unit's numbers. Nothing when there is nothing to explain.
 */
function renderInfo(targets: Target[]): string {
  const info = selectedInfo(targets);
  if (!info || !(info.title || info.terms.length > 0 || info.hint)) return '';
  const { title, text, terms, hint } = info;
  const head = title ? `<p><b>${esc(title)}</b> ${marked(text ?? '')}</p>` : '';
  return `<div class="info"><div class="info-in">${head}${termRows(terms)}${hint ? `<p class="hint">${esc(hint)}</p>` : ''}</div></div>`;
}

/** How many turns of a match still explain the basic moves. */
const HINT_TURNS = 6;

/** The last things that happened, in the middle of the table. */
const renderNews = (): string =>
  news.map((e) => {
    const fresh = !newsSeen.has(e);
    newsSeen.add(e);
    return `<span class="${e.player === ME ? 'me' : ''} ${fresh ? 'fresh' : ''}"><b>${e.player === ME ? 'You' : esc(foeName())}</b> ${esc(e.text)}</span>`;
  }).join('');

/** What the player has to decide, in the middle of the table. Nothing when the table says it already. */
function promptText(): string {
  const g = game!;
  if (myDraft()) return g.draft?.kind === 'upgrade' ? `Pick an upgrade for ${draftedUnitName(g.draft)}` : 'Pick a card to add to your hand';
  if (myBlock()) return blockPick.size > 0 ? '' : 'Drag units onto attackers to block';
  if (!myMain() || g.turn > HINT_TURNS || attackPick.size > 0) return '';
  if (g.players[ME].hand.some((_, i) => canPlay(g, i))) return 'Drag a card up to play it';
  return g.players[ME].board.some((u) => canAttack(g, u)) ? 'Drag units up to attack' : '';
}

function renderResult(): string {
  if (!game || game.winner === null) return '';
  const [text, look] = game.winner === 'draw' ? ['Draw', 'draw'] : game.winner === ME ? ['Victory', 'win'] : ['Defeat', 'loss'];
  const goals = (reward?.goals ?? []).map((goal) => `<p class="reward">${ui('check')}<span>${esc(goal.text)}</span><b>${ui('gold')}+${goal.gold}</b></p>`).join('');
  const wins = reward?.chestWins ?? null;
  const chest = wins === null ? '' : `<p class="reward chest">${ui('chest')}<span>${wins === WINS_PER_CHEST ? 'Chest earned' : 'Next chest'}</span>${chestBar(wins)}</p>`;
  return `<div class="result ${look}"><div class="result-in">
    <span class="medal">${ui(look === 'win' ? 'trophy' : look === 'loss' ? 'defeat' : 'draw')}</span><h1>${text}</h1>
    ${friend ? `<p class="level-note">Against ${esc(friend.foe)}</p>` : `<p class="reward">${ui('play')}<span>Match played</span><b>${ui('gold')}+${reward?.gold ?? 0}</b></p>${goals}${chest}`}
    <button class="btn primary wide" data-act="again">Continue</button></div></div>`;
}

function renderMenu(): string {
  if (!menuOpen || !game || game.winner !== null) return '';
  // The opponent's secret plays are left out here too.
  const lines = game.log
    .filter((entry) => entry.player === ME || !entry.secret)
    .map((entry) => `<span class="${entry.player === ME ? 'me' : ''}">${entry.player === ME ? 'You' : esc(foeName())} ${esc(entry.text)}.</span>`)
    .reverse()
    .join('');
  const concede = confirmConcede
    ? `<button class="btn danger" data-act="concede-yes">Give up?${friend ? '' : ' No gold or goals'}</button>`
    : '<button class="btn" data-act="concede">Concede</button>';
  return `<div class="menu-sheet"><header class="screen-head"><h1>Match log</h1><span class="level-note">${friend ? esc(friend.foe) : `${LEVEL_NAMES[level]} opponent`}</span></header><div class="menu-log">${lines}</div>
    <div class="screen-foot">${concede}<button class="btn primary grow" data-act="menu">Back to the match</button></div></div>`;
}

export function renderMatch(): string {
  if (!game) return '';
  if (game.phase === 'mulligan') return decider(game) === ME ? renderMulligan() : `<div class="opening"><p class="level-note">${esc(foeName())} is choosing cards…</p>${renderClock()}</div>`;
  const targets = currentTargets();
  const field = (owner: PlayerId): string => `<div class="field ${owner === ME ? 'near' : 'far'} ${colorClasses(hero(game!.players[owner].heroId))}"></div>`;
  const info = renderInfo(targets);
  // One thing at a time: what is being read, then a decision that has to be made, then the news, then a hint.
  const told = !myBlock() && !myDraft() && news.length > 0;
  const lost = !friend ? '' : !friend.up ? 'Reconnecting…' : friend.here ? '' : `${friend.foe} lost the connection`;
  const middle = info || (lost && game.winner === null ? `<p>${esc(lost)}</p>` : '') || (told ? `<div class="news">${renderNews()}</div>` : `<p>${esc(promptText())}</p>`);
  return `<div class="table ${targets.length > 0 ? 'is-aiming' : ''}">
    ${field(AI)}${field(ME)}
    ${renderHero(AI, targets)}
    ${renderBoard(AI, targets)}
    <div class="middle">${middle}${renderGo()}${renderClock()}</div>
    ${renderBoard(ME, targets)}
    ${renderHero(ME, targets)}
    ${renderHand()}
    ${renderMenu()}
    ${renderResult()}
  </div>`;
}
