// What a match action looks like: numbers that float off a unit or a hero, units that lunge, arrive and
// fade away, a banner for the card the opponent played or the trap that sprang. It compares the match before
// and after an action, so it needs nothing from the rules. Everything is drawn in a layer of its own over the
// screen (motion.ts), because the screen itself is redrawn after every tap.
import { card, land } from '../game/content';
import type { Action, GameState, PlayerId, Target, Unit } from '../game/types';
import { colorClasses, esc } from './common';
import { HIT_AT, LAYER, calm, dealFrom, fade, flyTo, passCard, slideFrom, strike } from './motion';
import type { Held } from './motion';
import { placeOf, stageEl } from './stage';
import type { Place } from './stage';

const FLOAT_MS = 1100;
const GHOST_MS = 600;
const BANNER_MS = 1300;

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

/** The trap of this player that sprang, if one did. */
function sprungTrap(before: GameState, after: GameState, p: PlayerId): string | undefined {
  if (after.players[p].tally.sprung <= before.players[p].tally.sprung) return undefined;
  const left = [...after.players[p].traps];
  return before.players[p].traps.find((id) => {
    const i = left.indexOf(id);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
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
    const at = action.target ? targetPlace(before, action.target) : null;
    const to = at ?? { left: stageEl.offsetWidth / 2 - 60, top: stageEl.offsetHeight * 0.4 - 84, width: 120, height: 168 };
    flyTo(held, to);
    if (!at) add('', `fx-burst ${colorClasses(def)}`, to, 650);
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

  const attackers = action.type === 'block' ? (old.combat?.attackers ?? []) : action.type === 'attack' && after.phase !== 'block' ? action.attackers : [];
  const defender: PlayerId = old.active === 0 ? 1 : 0;
  /** What a unit runs at: an attacker at its blocker or the hero, and a blocker at its attacker. */
  const foeOf = (uid: number): Place | null => {
    const blocks = action.type === 'block' ? action.blocks : [];
    const pair = blocks.find((b) => b.attacker === uid || b.blocker === uid);
    if (pair) return before.units.get(pair.attacker === uid ? pair.blocker : pair.attacker)?.rect ?? null;
    return attackers.includes(uid) ? place(heroEl(defender)) : null;
  };
  // A trap that changes a fight is read first, and the fight is shown after it.
  const lead = !calm() && attackers.length > 0 && ([0, 1] as const).some((p) => sprungTrap(old, after, p)) ? BANNER_MS - 200 : 0;
  // Numbers wait for the blow, or for the card that causes them to arrive.
  const wait = calm() ? 0 : attackers.length > 0 ? lead + HIT_AT : held ? 190 : 0;
  const onHit = (show: () => void): void => void (wait ? setTimeout(show, wait) : show());

  for (const [uid, seen] of before.units) {
    const was = oldUnits.get(uid);
    const now = nowUnits.get(uid);
    const foe = attackers.length > 0 ? foeOf(uid) : null;
    if (now && was) {
      const el = unitEl(uid);
      if (!el) continue;
      const rect = placeOf(el);
      const lines = unitChanges(was, now);
      slideFrom(el, seen.rect, rect);
      if (foe) strike(el, rect, foe, lead);
      onHit(() => {
        float(rect, lines);
        if (lines.some((l) => l.kind === 'hurt')) once(el, 'fx-hit');
      });
      continue;
    }
    // Gone: what it looked like fades where it stood.
    const ghost = add('', 'fx-ghost', null, lead + GHOST_MS);
    ghost.style.animationDelay = `${lead}ms`;
    const copy = seen.el.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-act');
    copy.style.opacity = '';
    copy.classList.remove('target', 'aimed');
    ghost.append(copy);
    Object.assign(ghost.style, { left: `${seen.rect.left}px`, top: `${seen.rect.top}px`, width: `${seen.rect.width}px`, height: `${seen.rect.height}px` });
    if (foe) strike(ghost, seen.rect, foe, lead);
  }
  for (const uid of nowUnits.keys()) if (!oldUnits.has(uid)) once(unitEl(uid), 'fx-enter');
  if (held && action.type === 'play') settle(held, before, after, action, who);
  else if (held) fade(held);
  const target = 'target' in action ? action.target : undefined;
  if (target) {
    const at = targetPlace(before, target);
    onHit(() => at && add('', 'fx-burst', at, 650));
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
    onHit(() => {
      float(el ? placeOf(el) : undefined, [{ text: signed(change), kind: change < 0 ? 'hurt' : 'heal' }]);
      if (change < 0) once(el, 'fx-hit');
    });
  }

  let banner: { title: string; face: string } | null = null;
  if (who !== me && action.type === 'activate') {
    const artifact = old.players[who].artifacts.find((a) => a.uid === action.artifact);
    if (artifact) banner = { title: 'Opponent uses', face: artifact.cardId };
  }
  for (const p of [0, 1] as const) {
    const trap = sprungTrap(old, after, p);
    if (trap) banner = { title: p === me ? 'Your trap springs' : "Opponent's trap springs", face: trap };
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
  return (banner ? BANNER_MS : 0) + (lead ? 500 : 0);
}

export const clearFx = (): void => LAYER.replaceChildren();
