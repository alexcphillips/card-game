// What a match action looks like: numbers that float off a unit or a hero, units that lunge, arrive and
// fade away, a banner for the card the opponent played or the trap that sprang. It compares the match before
// and after an action, so it needs nothing from the rules. Everything is drawn in a layer of its own over the
// screen (motion.ts), because the screen itself is redrawn after every tap.
import { card, land } from '../game/content';
import type { Action, GameState, PlayerId, Target, Unit } from '../game/types';
import { colorClasses, esc } from './common';
import { FLY_MS, HIT_AT, LAYER, calm, dealFrom, fade, flyTo, passCard, slideFrom, strike } from './motion';
import type { Held } from './motion';
import { placeOf, stageEl } from './stage';
import type { Place } from './stage';

const FLOAT_MS = 1500;
const GHOST_MS = 600;
const BANNER_MS = 2000;
/** From one fight of an attack to the next. */
const BEAT_MS = 620;
/** A unit that was killed is seen to be hit before it fades. */
const DYING_MS = 250;

/** Where everything sat, and what each unit looked like, before the screen was redrawn. */
export interface Before {
  state: GameState;
  units: Map<number, { rect: Place; el: HTMLElement }>;
  /** The cards at the bottom, left to right: the hand, or what a draft offered. */
  hand: { id: string; act: string; index: number; rect: Place }[];
  /** My set traps. */
  traps: Place[];
}

const unitEl = (uid: number): HTMLElement | null => document.querySelector(`.unit[data-uid="${uid}"]`);
const heroEl = (p: PlayerId): HTMLElement | null => document.querySelector(`.hero[data-p="${p}"] .portrait`);
const relicEl = (uid: number): HTMLElement | null => document.querySelector(`.relic[data-uid="${uid}"]`);
const place = (el: HTMLElement | null): Place | null => (el ? placeOf(el) : null);
/** The count of a player's deck or hand, where cards come from and go to. */
export const pilePlace = (p: PlayerId, pile: 'deck' | 'hand'): Place | null => place(document.querySelector(`.hero[data-p="${p}"] [data-pile="${pile}"]`));
const trapEls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.relic.trap')];
const handEls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.hand .card')];

/** `state` must be a copy from before the action. */
export function lookBefore(state: GameState): Before {
  const units: Before['units'] = new Map();
  for (const side of state.players) {
    for (const unit of side.board) {
      const el = unitEl(unit.uid);
      if (el) units.set(unit.uid, { rect: placeOf(el), el });
    }
  }
  const hand = handEls().map((el) => ({ id: el.dataset.card!, act: el.dataset.act!, index: Number(el.dataset.i), rect: placeOf(el) }));
  return { state, units, hand, traps: trapEls().map(placeOf) };
}

function add(html: string, className: string, rect: Place | null, ms: number): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.innerHTML = html;
  if (rect) {
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.top = `${rect.top + rect.height / 2}px`;
  }
  LAYER.append(el);
  setTimeout(() => el.remove(), ms);
  return el;
}

/** Text that rises off a place on the screen. Several at one place are stacked. */
function float(rect: Place | undefined, lines: { text: string; kind: 'hurt' | 'heal' | 'power' | 'note' }[]): void {
  if (!rect || lines.length === 0) return;
  add(lines.map((l) => `<b class="${l.kind}">${esc(l.text)}</b>`).join(''), 'fx-float', rect, FLOAT_MS);
}

function once(el: HTMLElement | null, className: string): void {
  el?.classList.add(className);
}

/** For what can be hit several times in a row. */
function shake(el: HTMLElement): void {
  if (calm()) return;
  el.animate([{ translate: '0 0' }, { translate: '-5px 0' }, { translate: '5px 0' }, { translate: '-3px 0' }, { translate: '0 0' }], 350);
}

/** Runs now, or later. */
const at = (ms: number, show: () => void): void => void (ms > 0 ? setTimeout(show, ms) : show());

/** Keeps a number on the screen as it was until the blow lands. Returns what lets it change. */
function holdNumber(el: HTMLElement | null, was: Element | null): () => void {
  if (!el || !was || el.textContent === was.textContent) return () => undefined;
  const [text, look] = [el.textContent, el.className];
  el.textContent = was.textContent;
  el.className = was.className;
  return () => {
    el.textContent = text;
    el.className = look;
  };
}

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);

function unitChanges(was: Unit, now: Unit): Parameters<typeof float>[1] {
  if (was.cardId !== now.cardId) return [{ text: 'Transformed', kind: 'note' }];
  const lines: Parameters<typeof float>[1] = [];
  const health = now.health - was.health;
  const attack = now.attack + now.tempAttack - was.attack - was.tempAttack;
  if (health !== 0) lines.push({ text: signed(health), kind: health < 0 ? 'hurt' : 'heal' });
  if (attack > 0 || now.attack < was.attack) lines.push({ text: `${signed(attack)} attack`, kind: 'power' });
  if (now.stunTurns > was.stunTurns) lines.push({ text: 'Stunned', kind: 'note' });
  if (was.keywords.includes('armor') && !now.keywords.includes('armor')) lines.push({ text: 'Armor', kind: 'note' });
  return lines;
}

/** Where a target stands. One that is already gone is where it was. */
function targetPlace(before: Before, target: Target): Place | null {
  if (target.kind === 'hero') return place(heroEl(target.player));
  if (target.kind === 'artifact') return place(relicEl(target.uid));
  return before.units.get(target.uid)?.rect ?? place(unitEl(target.uid));
}

/** The card just played goes where it belongs: its place on the board, among the set traps, or at what it is cast on. */
function settle(held: Held, before: Before, after: GameState, action: Extract<Action, { type: 'play' }>, who: PlayerId): void {
  const id = before.state.players[who].hand[action.handIndex];
  if (id === undefined) return fade(held);
  const def = card(id);
  if (def.type === 'spell') {
    const aimedAt = action.target ? targetPlace(before, action.target) : null;
    const to = aimedAt ?? { left: stageEl.offsetWidth / 2 - 60, top: stageEl.offsetHeight * 0.4 - 84, width: 120, height: 168 };
    flyTo(held, to);
    if (!aimedAt) at(FLY_MS, () => add('', `fx-burst ${colorClasses(def)}`, to, 650));
    return;
  }
  let el: HTMLElement | null = null;
  if (def.type === 'unit') {
    const old = new Set(before.state.players[who].board.map((u) => u.uid));
    const unit = after.players[who].board.find((u) => !old.has(u.uid) && u.cardId === id);
    el = unit ? unitEl(unit.uid) : null;
  } else if (def.type === 'artifact') {
    const old = new Set(before.state.players[who].artifacts.map((a) => a.uid));
    const artifact = after.players[who].artifacts.find((a) => !old.has(a.uid));
    el = artifact ? relicEl(artifact.uid) : null;
  } else {
    el = trapEls().at(-1) ?? null;
  }
  // Countered, or dead on arrival.
  if (!el) return fade(held);
  flyTo(held, placeOf(el));
  el.classList.add('fx-land');
}

/** The hand closes up, spreads out, and takes in new cards from wherever they come from. */
function moveHand(before: Before, after: GameState, action: Action, who: PlayerId, me: PlayerId): void {
  const els = handEls();
  if (els.length === 0) return;
  const offered = before.hand[0]?.act === 'draft';
  if (els[0]!.dataset.act === 'draft') {
    if (!offered) els.forEach((el, i) => dealFrom(el, pilePlace(me, 'deck') ?? placeOf(el), placeOf(el), i, true));
    return;
  }
  const old = before.state.players[me].hand.length;
  const now = after.players[me].hand.length;
  const mine = who === me;
  const played = mine && action.type === 'play' ? action.handIndex : -1;
  const added = before.state.phase === 'mulligan' ? now : now - old + (played >= 0 ? 1 : 0);
  const pool = offered ? [] : before.hand.filter((c) => c.index !== played);
  const fresh: HTMLElement[] = [];
  for (const el of els) {
    const i = pool.findIndex((c) => c.id === el.dataset.card);
    if (i >= 0) slideFrom(el, pool.splice(i, 1)[0]!.rect, placeOf(el));
    else fresh.push(el);
  }
  if (added <= 0) return;
  const gone = [...before.units].filter(([uid]) => !after.players.some((side) => side.board.some((u) => u.uid === uid)));
  fresh.slice(-added).forEach((el, i) => {
    const to = placeOf(el);
    const picked = mine && action.type === 'draft' ? before.hand.find((c) => c.act === 'draft' && c.index === action.index) : undefined;
    // A unit sent back to the hand comes from the board.
    const back = gone.find(([uid]) => before.state.players[me].board.some((u) => u.uid === uid && u.cardId === el.dataset.card));
    const disarmed = mine && action.type === 'disarm' ? before.traps[action.trapIndex] : undefined;
    const seen = picked?.rect ?? disarmed ?? back?.[1].rect;
    dealFrom(el, seen ?? pilePlace(me, 'deck') ?? to, to, i, !seen);
  });
}

/**
 * Shows what the action did. Call it once the screen has been redrawn. `cardFace` draws a card for a banner; `held`
 * is the card being played, still in the air. Returns how long it takes, for the opponent to wait out.
 */
export function showAction(before: Before, after: GameState, action: Action, who: PlayerId, me: PlayerId, cardFace: (cardId: string) => string, held: Held | null = null): number {
  const old = before.state;
  const oldUnits = new Map(old.players.flatMap((side) => side.board.map((u) => [u.uid, u] as const)));
  const nowUnits = new Map(after.players.flatMap((side) => side.board.map((u) => [u.uid, u] as const)));

  let banner: { title: string; face: string } | null = null;
  if (who !== me && action.type === 'activate') {
    const artifact = old.players[who].artifacts.find((a) => a.uid === action.artifact);
    if (artifact) banner = { title: 'Opponent uses', face: artifact.cardId };
  }
  const trap = after.sprung[0];
  if (trap) banner = { title: trap.player === me ? 'Your trap springs' : "Opponent's trap springs", face: trap.cardId };

  // One thing after another: a banner is read, then the fights happen in their order, then the rest changes.
  const { fights } = after;
  const lead = banner ? BANNER_MS - 200 : 0;
  const fightAt = (i: number): number => lead + i * BEAT_MS;
  const wait = fights.length > 0 ? fightAt(fights.length - 1) + HIT_AT : lead + (held ? FLY_MS : 0);
  const defender: PlayerId = old.active === 0 ? 1 : 0;
  /** The fight a unit was in: when it starts, and what the unit runs at. */
  const fightOf = (uid: number): { start: number; foe: Place | null } | null => {
    const i = fights.findIndex((f) => f.attacker === uid || f.blocker === uid);
    if (i < 0) return null;
    const { attacker, blocker } = fights[i]!;
    const foe = uid === blocker ? attacker : blocker;
    return { start: fightAt(i), foe: foe === null ? place(heroEl(defender)) : (before.units.get(foe)?.rect ?? null) };
  };
  // The row closes up once the dead have left it.
  const lost = [...before.units.keys()].some((uid) => !nowUnits.has(uid));
  const closing = lost ? wait + DYING_MS + GHOST_MS / 2 : 0;

  for (const [uid, seen] of before.units) {
    const was = oldUnits.get(uid);
    const now = nowUnits.get(uid);
    const fight = fightOf(uid);
    const hit = fight ? fight.start + HIT_AT : wait;
    if (now && was) {
      const el = unitEl(uid);
      if (!el) continue;
      const rect = placeOf(el);
      const lines = unitChanges(was, now);
      slideFrom(el, seen.rect, rect, closing);
      if (fight?.foe) strike(el, seen.rect, fight.foe, fight.start);
      const changes = ['.atk', '.hp'].map((badge) => holdNumber(el.querySelector<HTMLElement>(badge), seen.el.querySelector(badge)));
      at(hit, () => {
        changes.forEach((change) => change());
        float(closing > hit ? seen.rect : rect, lines);
        if (lines.some((l) => l.kind === 'hurt')) once(el, 'fx-hit');
      });
      continue;
    }
    // Gone: what it looked like stays until it is hit, and fades where it stood.
    const ghost = add('', 'fx-ghost', null, hit + DYING_MS + GHOST_MS);
    ghost.style.animationDelay = `${hit + DYING_MS}ms`;
    const copy = seen.el.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-act');
    copy.style.opacity = '';
    copy.classList.remove('target', 'aimed', 'fx-hit', 'fx-enter', 'fx-land');
    copy.querySelector('.march')?.remove();
    ghost.append(copy);
    Object.assign(ghost.style, { left: `${seen.rect.left}px`, top: `${seen.rect.top}px`, width: `${seen.rect.width}px`, height: `${seen.rect.height}px` });
    if (!fight) continue;
    if (fight.foe) strike(ghost, seen.rect, fight.foe, fight.start);
    at(hit, () => {
      const health = copy.querySelector<HTMLElement>('.hp');
      if (health) Object.assign(health, { textContent: '0', className: 'hp hurt' });
      once(copy, 'fx-hit');
    });
  }
  for (const uid of nowUnits.keys()) {
    const el = oldUnits.has(uid) ? null : unitEl(uid);
    if (!el) continue;
    el.style.animationDelay = `${closing || (action.type === 'play' ? 0 : lead)}ms`;
    once(el, 'fx-enter');
  }
  if (held && action.type === 'play') settle(held, before, after, action, who);
  else if (held) fade(held);
  const target = 'target' in action ? action.target : undefined;
  if (target) {
    const aimedAt = targetPlace(before, target);
    at(wait, () => aimedAt && add('', 'fx-burst', aimedAt, 650));
  }
  moveHand(before, after, action, who, me);
  const foe: PlayerId = me === 0 ? 1 : 0;
  const held0 = old.players[foe].hand.length + old.players[foe].traps.length - (who === foe && action.type === 'play' && card(old.players[foe].hand[action.handIndex] ?? '').type !== 'trap' ? 1 : 0);
  if (old.phase !== 'mulligan' && after.players[foe].deck.length < old.players[foe].deck.length && after.players[foe].hand.length + after.players[foe].traps.length > held0) {
    const [deck, hand] = [pilePlace(foe, 'deck'), pilePlace(foe, 'hand')];
    if (deck && hand) passCard(deck, hand);
  }

  for (const p of [0, 1] as const) {
    const change = after.players[p].health - old.players[p].health;
    if (change === 0) continue;
    const el = heroEl(p);
    if (!el) continue;
    const number = el.querySelector<HTMLElement>('.health');
    if (number) number.textContent = `${Math.max(0, old.players[p].health)}`;
    // Each fight takes its own share, and whatever else happened comes with the last.
    let from = old.players[p].health;
    const steps = [...fights.slice(0, -1).map((f, i) => ({ health: f.health[p], ms: fightAt(i) + HIT_AT })), { health: after.players[p].health, ms: wait }];
    for (const { health, ms } of steps) {
      const by = health - from;
      from = health;
      if (by === 0) continue;
      at(ms, () => {
        if (number) number.textContent = `${Math.max(0, health)}`;
        float(placeOf(el), [{ text: signed(by), kind: by < 0 ? 'hurt' : 'heal' }]);
        if (by < 0) shake(el);
      });
    }
  }

  if (banner) {
    LAYER.querySelectorAll('.fx-banner, .fx-turn').forEach((el) => el.remove());
    add(`<span>${esc(banner.title)}</span>${cardFace(banner.face)}`, 'fx-banner', null, BANNER_MS);
  }

  // The player has something to do now, so nothing may sit on the prompt or the button.
  if (after.phase === 'block') LAYER.querySelector('.fx-turn')?.remove();
  if (after.winner === null && old.phase !== 'mulligan' && old.active !== after.active) {
    const side = after.players[after.active];
    const usedLand = side.maxMana === old.players[after.active].maxMana && after.log.slice(-6).some((e) => e.player === after.active && e.text.startsWith(`used ${land(side.landId).name}`));
    const title = after.active === me ? 'Your turn' : "Opponent's turn";
    // Kept inside the strip between the boards, so it never covers a unit's numbers.
    const strip = place(document.querySelector('.middle'));
    const sign = add(`<b>${title}</b>${usedLand ? `<small>${esc(land(side.landId).name)}</small>` : ''}`, 'fx-turn', null, FLOAT_MS);
    if (strip) Object.assign(sign.style, { top: `${strip.top}px`, height: `${strip.height}px` });
  }
  // What came of it isn't told before it has been seen.
  const news = document.querySelector<HTMLElement>('.news');
  if (news) news.style.animationDelay = `${wait}ms`;
  // The result waits until the last blow has been seen.
  const end = document.querySelector<HTMLElement>('.result');
  if (end) end.style.animationDelay = `${wait + 900}ms`;
  const turned = old.active !== after.active && old.phase !== 'mulligan';
  return Math.max(wait > 0 ? wait + 700 : 0, closing, turned ? FLOAT_MS : 0);
}

export const clearFx = (): void => LAYER.replaceChildren();
