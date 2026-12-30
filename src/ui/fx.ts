// What a match action looks like: numbers that float off a unit or a hero, units that lunge, arrive and
// fade away, a banner for the card the opponent played or the trap that sprang. It compares the match before
// and after an action, so it needs nothing from the rules. Everything is drawn in a layer of its own over the
// screen (motion.ts), because the screen itself is redrawn after every tap.
import { CARDS, card, hero, land, upgrade } from '../game/content';
import { unitAttack } from '../game/engine';
import type { Action, GameState, Keyword, PlayerId, Target, Unit } from '../game/types';
import { newcomer, tell, tellFired, unearth } from './cast';
import type { Cause, Clash, Spot, Story } from './cast';
import { colorClasses, esc } from './common';
import { BOLT_MS, at, bolt, dash, getUp, mark, perish, quake, rise, shell, shield, sink, slink, soar, spark, sparkOn } from './effects';
import { FLY_MS, HIT_AT, LAYER, RUN_MS, calm, dealFrom, fade, flyTo, middleOf, passCard, placeAtHit, slideFrom, strike } from './motion';
import type { Held } from './motion';
import { placeOf, stageEl } from './stage';
import type { Place } from './stage';

const FLOAT_MS = 1500;
const GHOST_MS = 600;
/** From the sign of a new turn to what happens at its start. */
const TURN_LEAD_MS = 450;
const BANNER_MS = 2000;
/** From one fight of an attack to the next. */
const BEAT_MS = 820;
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
  /** Both players' artifacts. */
  relics: Map<number, { rect: Place; el: HTMLElement }>;
  /** The upgrade each player kept for their next unit. */
  kept: (Place | null)[];
}

const unitEl = (uid: number): HTMLElement | null => document.querySelector(`.unit[data-uid="${uid}"]`);
const heroEl = (p: PlayerId): HTMLElement | null => document.querySelector(`.hero[data-p="${p}"] .portrait`);
const relicEl = (uid: number): HTMLElement | null => document.querySelector(`.relic[data-uid="${uid}"]`);
const place = (el: HTMLElement | null): Place | null => (el ? placeOf(el) : null);
/** The count of a player's deck or hand, where cards come from and go to. */
export const pilePlace = (p: PlayerId, pile: 'deck' | 'hand'): Place | null => place(document.querySelector(`.hero[data-p="${p}"] [data-pile="${pile}"]`));
/** Where a player's things are, by name. The opponent's hand is only a count. */
function spotEl(p: PlayerId, what: Spot, me: PlayerId): HTMLElement | null {
  const side = `.hero[data-p="${p}"]`;
  const query = { mana: `${side} .mana`, deck: `${side} [data-pile="deck"]`, hand: p === me ? '.hand' : `${side} [data-pile="hand"]`, land: `.relic.land[data-p="${p}"]`, power: `.relic.power[data-p="${p}"]`, kept: `.relic.kept[data-p="${p}"]` }[what];
  return document.querySelector(query);
}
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
  const relics: Before['relics'] = new Map([...document.querySelectorAll<HTMLElement>('.relic[data-uid]')].map((el) => [Number(el.dataset.uid), { rect: placeOf(el), el }]));
  const kept = ([0, 1] as const).map((p) => place(spotEl(p, 'kept', 0)));
  return { state, units, hand, traps: trapEls().map(placeOf), relics, kept };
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
  if (was.keywords.includes('armor') && !now.keywords.includes('armor')) lines.push({ text: 'Armor broken', kind: 'note' });
  return lines;
}

/** Where a target stands. One that is already gone is where it was. */
function targetPlace(before: Before, target: Target): Place | null {
  if (target.kind === 'hero') return place(heroEl(target.player));
  if (target.kind === 'artifact') return place(relicEl(target.uid));
  return before.units.get(target.uid)?.rect ?? place(unitEl(target.uid));
}

/** Whether a unit that has left the board died, and wasn't sent back to a hand or taken. */
const died = (story: Story, was: Unit): boolean => {
  const p = story.old.players[0].board.includes(was) ? 0 : 1;
  const grew = (pile: 'hand' | 'graveyard', is: (id: string) => boolean): boolean => story.after.players[p][pile].filter(is).length > story.old.players[p][pile].filter(is).length;
  // A friend's hand is hidden, so there it is any card more.
  return grew('graveyard', (id) => id === was.cardId) || !grew('hand', (id) => id === was.cardId || CARDS[id] === undefined);
};

/** The action's own effect, and what springs or answers with it. Returns when it is over, which is when a fight may start. */
function tellAction(story: Story, before: Before, action: Action, who: PlayerId, lead: number, flying: boolean): number {
  const { old, after } = story;
  const side = old.players[who];
  const middle: Place = { left: stageEl.offsetWidth / 2 - 60, top: stageEl.offsetHeight * 0.4 - 84, width: 120, height: 168 };
  const sprung = after.sprung[0];
  const rule = sprung ? CARDS[sprung.cardId]?.trap : undefined;
  let end = lead + (flying ? FLY_MS : 0);
  // The card is broken by the trap (see showAction), so it does nothing itself.
  if (rule?.do === 'counter') return tellAnswers(story, end + GHOST_MS);
  if (sprung && rule?.do === 'damageAttackers') end = tell(story, { type: 'damageUnits', amount: rule.amount }, { who: sprung.player, from: middle, color: card(sprung.cardId).faction, start: lead });

  switch (action.type) {
    case 'play': {
      const def = CARDS[side.hand[action.handIndex] ?? ''];
      if (!def || def.type === 'trap' || def.type === 'artifact') break;
      const fresh = story.now.get(story.played ?? -1);
      const el = fresh ? unitEl(fresh.uid) : null;
      if (def.type === 'unit' && !el) break;
      // An upgrade that was kept for it goes on as it lands.
      const [kept, place0] = [before.kept[who], el && placeOf(el)];
      if (kept && place0 && side.keptUpgrade !== undefined) {
        const { faction } = upgrade(side.keptUpgrade);
        bolt(kept, place0, faction, faction, end);
        end += calm() ? 0 : BOLT_MS;
        rise(place0, end, faction);
      }
      const aimed = def.type === 'spell' && action.target !== undefined;
      // A unit is seen to land before it does anything.
      const start = end + (el ? 260 : 0);
      for (const effect of [def.effect, def.extra]) {
        if (effect) end = Math.max(end, tell(story, effect, { who, from: el ? placeOf(el) : aimed ? null : middle, color: def.faction, start, ...(fresh ? { self: fresh.uid } : {}) }, action.target));
      }
      break;
    }
    case 'activate': {
      const artifact = side.artifacts.find((a) => a.uid === action.artifact);
      const seen = before.relics.get(action.artifact);
      if (!artifact || !seen) break;
      const def = card(artifact.cardId);
      let el = relicEl(action.artifact);
      if (!el) {
        // Its last use: it stays until it has done it.
        el = add(seen.el.outerHTML, 'fx-relic', null, lead + 1500);
        Object.assign(el.style, { left: `${seen.rect.left}px`, top: `${seen.rect.top}px` });
        el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: lead + 1500 });
      }
      for (const effect of [def.effect, def.extra]) if (effect) end = Math.max(end, tell(story, effect, { who, from: seen.rect, el, color: def.faction, start: lead }, action.target));
      break;
    }
    case 'power': {
      const { ability, faction } = hero(side.heroId);
      const el = document.querySelector<HTMLElement>(`.relic.power[data-p="${who}"]`);
      if (ability.kind === 'power') end = tell(story, ability.effect, { who, from: place(el), el, color: faction, start: lead }, action.target);
      break;
    }
    case 'attack':
      action.attackers.forEach((uid, i) => {
        const unit = story.was.get(uid);
        const def = unit && card(unit.cardId);
        if (def?.onAttack) end = Math.max(end, tell(story, def.onAttack, { who, from: story.unitPlace(uid), color: def.faction, start: lead + i * 130, self: uid }));
      });
      break;
    case 'draft': {
      // What was picked goes to what it is for: a unit, the place it is kept in, or a unit in the hand.
      const { draft } = old;
      const from = before.hand.find((c) => c.act === 'draft' && c.index === action.index)?.rect ?? pilePlace(who, 'hand');
      if (draft?.kind === 'card' || !from) break;
      const picked = draft?.options[action.index];
      const color = picked === undefined ? hero(side.heroId).faction : upgrade(picked).faction;
      const unit = side.board.find((u) => (draft?.kind === 'upgrade' && draft.unit === u.uid) || (!draft && story.now.get(u.uid)?.health !== u.health));
      const kept = side.keptUpgrade === undefined ? story.spot(who, 'kept') : null;
      const to = unit ? story.unitPlace(unit.uid) : (place(kept) ?? place(story.spot(who, 'hand')));
      if (!to) break;
      bolt(from, to, color, color, lead);
      end = lead + (calm() ? 0 : BOLT_MS);
      rise(to, end, color);
      if (unit) story.units.set(unit.uid, end);
      break;
    }
  }
  // A unit that made the played one into something else.
  const became = story.now.get(story.played ?? -1);
  const evolver = became && action.type === 'play' && became.cardId !== side.hand[action.handIndex] ? side.board.find((u) => CARDS[u.cardId]?.evolves) : undefined;
  if (became && evolver) {
    const [from, to] = [story.unitPlace(evolver.uid), story.unitPlace(became.uid)];
    const { faction } = card(evolver.cardId);
    if (from && to) {
      bolt(from, to, faction, faction, end);
      sparkOn(to, end + BOLT_MS, faction);
      end += calm() ? 0 : BOLT_MS;
    }
  }
  return tellTraps(story, tellAnswers(story, end), middle);
}

/** What happened by itself, one after another. What a death or a return set off waits for that: see tellDeaths. */
function tellAnswers(story: Story, start: number): number {
  let end = start;
  const { old, after } = story;
  let passed = old.active === after.active || old.phase === 'mulligan';
  // The next turn is announced once this one is over, and then its card is drawn and its land does something.
  const pass = (): void => {
    if (passed) return;
    passed = true;
    story.turnAt = end;
    story.drawAt = Math.max(story.drawAt, end);
    end += calm() ? 0 : TURN_LEAD_MS;
  };
  for (const fired of after.fired) {
    if (fired.by === 'passive' && fired.uid !== undefined) continue;
    if (fired.player === after.active) pass();
    end = tellFired(story, fired, end);
  }
  const over = end;
  pass();
  return over;
}

/** What is written across a unit isn't there before it is true. */
function hideStatus(el: HTMLElement | null, ms: number): void {
  if (ms > 0) el?.querySelector('.unit-status')?.animate([{ opacity: 0 }, { opacity: 0 }], ms);
}

/** A keyword a unit was given shows on it, and only then joins its marks. */
function gain(el: HTMLElement, rect: Place, given: Keyword[], ms: number, color: string): void {
  const marks = [...el.querySelectorAll<HTMLElement>('[data-k]')];
  // With no marks before, the strip they are on is new as well.
  if (ms > 0 && marks.every((m) => given.includes(m.dataset.k as Keyword))) el.querySelector('.unit-keys')?.animate([{ opacity: 0 }, { opacity: 0 }], ms + 200);
  given.forEach((k, i) => {
    const start = ms + i * 220;
    if (k === 'ward') shell(rect, start, 'close');
    else mark(k, rect, start, color);
    if (k === 'haste') dash(rect, start);
    if (start > 0) el.querySelector(`[data-k="${k}"]`)?.animate([{ opacity: 0 }, { opacity: 0 }], start + 200);
  });
}

/** What the traps that sprang did to units. One that hurts attackers comes before everything, and one that brings back the dead after it. */
function tellTraps(story: Story, start: number, middle: Place): number {
  let end = start;
  for (const trap of story.after.sprung) {
    const rule = CARDS[trap.cardId]?.trap;
    if (!rule) continue;
    const color = card(trap.cardId).faction;
    const cause: Cause = { who: trap.player, from: middle, color, start };
    if (rule.do === 'summon') end = Math.max(end, tell(story, { type: 'summon', cardId: rule.cardId, count: 1 }, cause));
    let uid: number | null = null;
    if (rule.do === 'stun' || rule.do === 'weaken') uid = story.played;
    if (rule.do === 'buff') {
      const fight = story.after.fights.find((f) => f.blocker !== null);
      uid = fight ? (trap.player === story.old.active ? fight.attacker : fight.blocker) : (story.clashes.flatMap((c) => [c.a, c.b]).find((id) => story.old.players[trap.player].board.some((u) => u.uid === id)) ?? null);
    }
    const to = uid === null ? null : story.unitPlace(uid);
    if (!to) continue;
    bolt(middle, to, color, color, start);
    const hit = start + (calm() ? 0 : BOLT_MS);
    if (rule.do === 'stun') {
      mark('stunned', to, hit, color);
      if (uid !== null) hideStatus(unitEl(uid), hit);
    }
    else if (rule.do === 'weaken') sink(to, hit, color);
    else rise(to, hit, color);
    // A unit just played has no older numbers to compare with, so what the trap did is said.
    const said: Parameters<typeof float>[1] =
      rule.do === 'stun' ? [{ text: 'Stunned', kind: 'note' }]
      : rule.do === 'weaken' ? [...(rule.health ? [{ text: signed(rule.health), kind: 'hurt' as const }] : []), ...(rule.attack ? [{ text: `${signed(rule.attack)} attack`, kind: 'power' as const }] : [])]
      : [];
    if (rule.do === 'weaken' && uid !== null) {
      const now = story.now.get(uid);
      const el = unitEl(uid);
      // What it had before is only known from what is left, or from its card when nothing is.
      const badges = now ? ([['.atk', now.attack, rule.attack, card(now.cardId).attack], ['.hp', now.health, rule.health, card(now.cardId).health]] as const) : [];
      for (const [badge, left, by, printed] of badges) {
        const number = el?.querySelector(badge);
        if (!number || by === 0) continue;
        number.textContent = `${left > 0 ? left - by : (printed ?? 0)}`;
        at(hit, () => (number.textContent = `${left}`));
      }
    }
    at(hit, () => float(to, said));
    end = Math.max(end, hit);
  }
  return end;
}

/** What the dead do as they go, and what a hero gains from a death or a return. */
function tellDeaths(story: Story, hitOf: (uid: number) => number): number {
  let end = 0;
  for (const p of [0, 1] as const) {
    for (const unit of story.old.players[p].board) {
      if (story.now.has(unit.uid) || !died(story, unit)) continue;
      const def = card(unit.cardId);
      if (def.finale) end = Math.max(end, tell(story, def.finale, { who: p, from: story.unitPlace(unit.uid), color: def.faction, start: hitOf(unit.uid) + DYING_MS, self: unit.uid }));
    }
  }
  for (const trap of story.after.sprung) {
    if (CARDS[trap.cardId]?.trap?.do !== 'revive') continue;
    const back = newcomer(story, trap.player);
    const dead = story.old.players[trap.player].board.find((u) => u.cardId === back?.cardId && !story.now.has(u.uid));
    if (back) end = Math.max(end, unearth(story, back.uid, (dead ? hitOf(dead.uid) : 0) + DYING_MS + GHOST_MS / 2, card(trap.cardId).faction));
  }
  let next = 0;
  for (const fired of story.after.fired) {
    if (fired.by !== 'passive' || fired.uid === undefined) continue;
    next = Math.max(next, (story.arrive.get(fired.uid) ?? hitOf(fired.uid)) + DYING_MS);
    next = tellFired(story, fired, next);
  }
  return Math.max(end, next);
}

/** Where a blow lands: a flash between the two, and a table that shakes when it was a heavy one. */
function clash(before: Before, units: Map<number, Unit>, a: number, b: number | null, start: number, defender: PlayerId): void {
  const [from, to] = [before.units.get(a)?.rect ?? place(unitEl(a)), b === null ? place(heroEl(defender)) : (before.units.get(b)?.rect ?? null)];
  if (!from || !to) return;
  const [p, q] = [middleOf(from), middleOf(to)];
  const share = b === null ? 0.9 : 0.5;
  const power = [a, b].reduce<number>((most, uid) => Math.max(most, uid === null ? 0 : unitAttack(units.get(uid) ?? { attack: 0, tempAttack: 0 } as Unit)), 0);
  spark(p.x + (q.x - p.x) * share, p.y + (q.y - p.y) * share, start + HIT_AT, Math.min(170, 84 + power * 11));
  quake(start + HIT_AT, power);
}

/** A card in the air breaks in two. */
function shatter(held: Held, start: number): void {
  const { x, y } = held.pose;
  sparkOn({ left: x, top: y, width: 0, height: 0 }, start, 'blue');
  perish(held.el, 'broken', start, GHOST_MS);
  setTimeout(() => held.el.remove(), start + GHOST_MS);
}

/** Keeps what a unit looked like over it until it is changed. */
function masked(seen: { el: HTMLElement }, rect: Place, ms: number): void {
  const over = add('', 'fx-ghost', null, ms + 200);
  const copy = seen.el.cloneNode(true) as HTMLElement;
  copy.removeAttribute('data-act');
  over.append(copy);
  Object.assign(over.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  over.animate(calm() ? [{ opacity: 1 }, { opacity: 0 }] : [{ scale: '1 1', opacity: 1 }, { scale: '0 1.1', opacity: 1 }], { duration: 200, delay: ms, fill: 'both', easing: 'ease-in' });
}

/** The card just played goes where it belongs: its place on the board, among the set traps, or at what it is cast on. */
function settle(held: Held, before: Before, after: GameState, action: Extract<Action, { type: 'play' }>, who: PlayerId, lead: number): void {
  const id = before.state.players[who].hand[action.handIndex];
  if (id === undefined) return fade(held);
  const def = card(id);
  if (after.sprung.some((t) => CARDS[t.cardId]?.trap?.do === 'counter')) return shatter(held, lead);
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
    const fresh = after.players[who].board.filter((u) => !old.has(u.uid));
    const unit = fresh.find((u) => u.cardId === id) ?? (before.state.players[who].board.some((u) => CARDS[u.cardId]?.evolves) ? fresh[0] : undefined);
    el = unit ? unitEl(unit.uid) : null;
  } else if (def.type === 'artifact') {
    const old = new Set(before.state.players[who].artifacts.map((a) => a.uid));
    const artifact = after.players[who].artifacts.find((a) => !old.has(a.uid));
    el = artifact ? relicEl(artifact.uid) : null;
  } else {
    el = trapEls().at(-1) ?? null;
  }
  // Dead on arrival.
  if (!el) return shatter(held, lead);
  flyTo(held, placeOf(el));
  el.classList.add('fx-land');
}

/** The hand closes up, spreads out, and takes in new cards from wherever they come from. */
function moveHand(before: Before, after: GameState, action: Action, who: PlayerId, me: PlayerId, story: Story): void {
  const els = handEls();
  if (els.length === 0) return;
  const offered = before.hand[0]?.act === 'draft';
  if (els[0]!.dataset.act === 'draft') {
    if (!offered) els.forEach((el, i) => dealFrom(el, story.drawFrom ?? pilePlace(me, 'deck') ?? placeOf(el), placeOf(el), i, !story.drawFrom, story.drawAt));
    return;
  }
  const mine = who === me;
  const played = mine && action.type === 'play' ? action.handIndex : -1;
  const pool = offered ? [] : before.hand.filter((c) => c.index !== played);
  // A card thrown away is out of the hand before another like it is drawn.
  const [grave, was] = [after.players[me].graveyard, before.state.players[me].graveyard.length];
  const thrown = story.eaten === null || !mine ? -1 : pool.findIndex((c) => c.id === grave[was]);
  if (thrown >= 0) pool.splice(thrown, 1);
  const fresh: HTMLElement[] = [];
  for (const el of els) {
    const i = pool.findIndex((c) => c.id === el.dataset.card);
    if (i >= 0) slideFrom(el, pool.splice(i, 1)[0]!.rect, placeOf(el));
    else fresh.push(el);
  }
  // While a draft was open the hand itself was out of sight, so only its last cards can be new.
  const { length: held } = before.state.players[me].hand;
  const added = offered ? after.players[me].hand.length - held : fresh.length;
  if (added <= 0) return;
  const gone = [...before.units].filter(([uid]) => !after.players.some((side) => side.board.some((u) => u.uid === uid)));
  fresh.slice(-added).forEach((el, i) => {
    const to = placeOf(el);
    const picked = mine && action.type === 'draft' ? before.hand.find((c) => c.act === 'draft' && c.index === action.index) : undefined;
    // A unit sent back to the hand comes from the board.
    const back = gone.find(([uid]) => before.state.players[me].board.some((u) => u.uid === uid && u.cardId === el.dataset.card));
    const disarmed = mine && action.type === 'disarm' ? before.traps[action.trapIndex] : undefined;
    const seen = picked?.rect ?? disarmed ?? back?.[1].rect;
    const from = seen ?? story.drawFrom ?? pilePlace(me, 'deck') ?? to;
    dealFrom(el, from, to, i, from !== seen && from !== story.drawFrom, seen ? (back ? (story.units.get(back[0]) ?? 0) : 0) : story.drawAt);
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

  // One thing after another: a banner is read, then the action's own effect, then the fights in their order, then what the dead do.
  const lead = banner ? BANNER_MS - 200 : 0;
  const defender: PlayerId = old.active === 0 ? 1 : 0;
  const story: Story = {
    old, after, was: oldUnits, now: nowUnits, cardFace,
    unitPlace: (uid) => before.units.get(uid)?.rect ?? place(unitEl(uid)),
    heroPlace: (p) => place(heroEl(p)),
    handPlace: (p, cardId) => (p === me ? (before.hand.find((c) => c.act === 'hand' && c.id === cardId)?.rect ?? null) : pilePlace(p, 'hand')),
    units: new Map(), heroes: [], clashes: [], withered: new Set(), drawAt: 0, drawFrom: null, eaten: null, turnAt: 0,
    arrive: new Map(), played: null,
    spot: (p, what) => spotEl(p, what, me),
    relicPlace: (uid) => before.relics.get(uid)?.rect ?? place(relicEl(uid)),
  };
  if (action.type === 'play') {
    const id = old.players[who].hand[action.handIndex];
    const fresh = card(id ?? '').type === 'unit' ? after.players[who].board.filter((u) => !oldUnits.has(u.uid)) : [];
    // It has the lowest number of what is new, whatever it has become since.
    story.played = fresh.find((u) => u.cardId === id)?.uid ?? (old.players[who].board.some((u) => CARDS[u.cardId]?.evolves) ? (fresh[0]?.uid ?? null) : null);
  }
  const acted = tellAction(story, before, action, who, lead, held !== null);
  const { fights } = after;
  const fightAt = (i: number): number => acted + i * BEAT_MS;
  fights.forEach((f, i) => story.clashes.push({ a: f.attacker, b: f.blocker, start: fightAt(i) }));
  const clashOf = (uid: number): (Clash & { hit: number }) | null => {
    const clash = story.clashes.find((c) => c.a === uid || c.b === uid);
    return clash ? { ...clash, hit: clash.start + HIT_AT } : null;
  };
  const base = Math.max(acted, ...story.clashes.map((c) => c.start + HIT_AT));
  const hitOf = (uid: number): number => clashOf(uid)?.hit ?? story.units.get(uid) ?? base;
  for (const { a, b, start } of story.clashes) clash(before, oldUnits, a, b, start, defender);
  const settled = tellDeaths(story, hitOf);
  /** What a blow does to a hero a moment after it lands: Drain takes its health home, and Trample goes on through the blocker. */
  const carried = fights.map((f, i) => {
    const got: PlayerId[] = [];
    const attacker = oldUnits.get(f.attacker);
    const health = (p: PlayerId): number => fights[i - 1]?.health[p] ?? old.players[p].health;
    if (f.blocker !== null && attacker?.keywords.includes('trample') && f.health[defender] < health(defender)) {
      got.push(defender);
      const [from, to] = [story.unitPlace(f.blocker), place(heroEl(defender))];
      if (from && to) {
        bolt(from, to, 'trample', card(attacker.cardId).faction, fightAt(i) + HIT_AT);
        sparkOn(to, fightAt(i) + HIT_AT + BOLT_MS, card(attacker.cardId).faction);
      }
    }
    for (const uid of [f.attacker, f.blocker]) {
      const unit = uid === null ? undefined : oldUnits.get(uid);
      if (!unit?.keywords.includes('drain')) continue;
      const p = old.players[0].board.includes(unit) ? 0 : 1;
      if (f.health[p] <= health(p)) continue;
      got.push(p);
      const bled = uid === f.attacker ? f.blocker : f.attacker;
      const [from, to] = [bled === null ? place(heroEl(defender)) : story.unitPlace(bled), place(heroEl(p))];
      if (!from || !to) continue;
      bolt(from, to, 'drain', 'heal', fightAt(i) + HIT_AT);
      rise(to, fightAt(i) + HIT_AT + BOLT_MS, 'heal');
    }
    return got;
  });
  const carryMs = calm() ? 0 : BOLT_MS;
  const wait = Math.max(base + (carried.at(-1)?.length ? carryMs : 0), settled, ...story.units.values(), ...story.heroes.map((h) => h.ms));

  // The row closes up once the dead have left it.
  const lost = [...before.units.keys()].filter((uid) => !nowUnits.has(uid));
  const closing = lost.length > 0 ? Math.max(...lost.map(hitOf)) + DYING_MS + GHOST_MS / 2 : 0;
  /** Runs a unit at what it fights. */
  const run = (uid: number, el: HTMLElement, from: Place): void => {
    const c = clashOf(uid);
    if (!c) return;
    const foe = uid === c.a ? c.b : c.a;
    const to = foe === null ? place(heroEl(defender)) : story.unitPlace(foe);
    if (!to) return;
    strike(el, from, to, c.start, foe !== null);
    const [unit, other] = [oldUnits.get(uid), foe === null ? undefined : oldUnits.get(foe)];
    const has = (k: Keyword, who = unit): boolean => who?.keywords.includes(k) ?? false;
    if (has('flying')) soar(el, c.start, RUN_MS);
    if (uid === c.a && has('sneak')) slink(el, from, c.start, RUN_MS);
    // What a unit with Reach does about one that flies.
    if (uid === c.b && has('reach') && !has('flying') && has('flying', other)) bolt(from, to, 'reach', card(unit!.cardId).faction, Math.max(0, c.start + HIT_AT - BOLT_MS));
  };

  for (const [uid, seen] of before.units) {
    const was = oldUnits.get(uid);
    const now = nowUnits.get(uid);
    const hit = hitOf(uid);
    if (now && was) {
      const el = unitEl(uid);
      if (!el) continue;
      const rect = placeOf(el);
      const lines = unitChanges(was, now);
      slideFrom(el, seen.rect, rect, Math.max(closing, story.arrive.get(uid) ?? 0));
      if (was.cardId !== now.cardId) masked(seen, rect, hit);
      if (now.stunTurns > was.stunTurns) hideStatus(el, hit);
      const revived = was.keywords.includes('relentless') && !now.keywords.includes('relentless') && now.keywords.includes('cantBlock');
      const lost = (k: Keyword): boolean => was.keywords.includes(k) && !now.keywords.includes(k) && was.cardId === now.cardId && !revived;
      if (lost('armor')) {
        const c = clashOf(uid);
        const foe = c && (uid === c.a ? c.b : c.a);
        const to = !c ? null : foe === null ? place(heroEl(defender)) : story.unitPlace(foe);
        shield(to ? placeAtHit(seen.rect, to, foe !== null) : seen.rect, hit);
      }
      // It wears off as its owner's turn begins.
      if (lost('ward')) shell(rect, story.turnAt, 'burst');
      const given = was.cardId === now.cardId && !revived ? now.keywords.filter((k) => !was.keywords.includes(k)) : [];
      const givenAt = story.units.get(uid) ?? (action.type === 'block' || action.type === 'attack' ? acted : hit);
      gain(el, seen.rect, given, givenAt, card(now.cardId).faction);
      if (given.includes('cantAttack') || given.includes('cantBlock')) hideStatus(el, givenAt);
      run(uid, el, seen.rect);
      const [attack, health] = (['.atk', '.hp'] as const).map((badge) => holdNumber(el.querySelector<HTMLElement>(badge), seen.el.querySelector(badge)));
      // Attack it was given before its fight is there when it fights.
      const told = story.units.get(uid);
      const early = told !== undefined && told < hit && lines.some((l) => l.kind === 'power');
      if (early) {
        at(told, () => {
          attack!();
          float(seen.rect, lines.filter((l) => l.kind === 'power'));
        });
      }
      if (revived) {
        // Dead first, and only then back with what it comes back with.
        const back = hit + (calm() ? 0 : 480);
        getUp(el, hit + 120);
        rise(rect, back, 'black');
        mark('relentless', rect, Math.max(0, back - 140), 'black');
        hideStatus(el, back);
        at(hit, () => {
          const number = el.querySelector('.hp');
          if (number && back > hit) number.textContent = '0';
        });
        at(back, () => {
          attack!();
          health!();
          const number = el.querySelector('.hp');
          if (number) number.textContent = `${now.health}`;
        });
        continue;
      }
      at(hit, () => {
        attack!();
        health!();
        float(closing > hit ? seen.rect : rect, early ? lines.filter((l) => l.kind !== 'power') : lines);
        if (lines.some((l) => l.kind === 'hurt')) once(el, 'fx-hit');
      });
      continue;
    }
    // Gone: what it looked like stays until it is hit, and then breaks where it stood. One sent back to a hand is only taken away.
    const ghost = add('', 'fx-ghost', null, hit + DYING_MS + GHOST_MS);
    const copy = seen.el.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-act');
    copy.style.opacity = '';
    copy.classList.remove('target', 'aimed', 'fx-hit', 'fx-enter', 'fx-land');
    copy.querySelector('.march')?.remove();
    ghost.append(copy);
    Object.assign(ghost.style, { left: `${seen.rect.left}px`, top: `${seen.rect.top}px`, width: `${seen.rect.width}px`, height: `${seen.rect.height}px` });
    run(uid, ghost, seen.rect);
    if (was && !died(story, was)) {
      // Mine is dealt into the hand from here; the opponent's flies to theirs.
      const owner = old.players[me].board.includes(was) ? me : (1 - me) as PlayerId;
      const [a, b] = [middleOf(seen.rect), pilePlace(owner, 'hand')];
      const to = b && middleOf(b);
      ghost.animate(owner === me || !to || calm() ? [{ opacity: 1 }, { opacity: 0 }] : [{ translate: '0 0', scale: 1, opacity: 1 }, { opacity: 1, offset: 0.8 }, { translate: `${to.x - a.x}px ${to.y - a.y}px`, scale: 0.25, opacity: 0 }], { duration: owner === me ? 60 : 420, delay: hit, fill: 'both', easing: 'ease-in' });
      continue;
    }
    const withers = story.withered.has(uid);
    perish(ghost, withers ? 'withered' : 'broken', hit + (withers ? 0 : DYING_MS), GHOST_MS);
    if (withers) continue;
    at(hit, () => {
      const health = copy.querySelector<HTMLElement>('.hp');
      if (health) Object.assign(health, { textContent: '0', className: 'hp hurt' });
      once(copy, 'fx-hit');
    });
  }
  for (const uid of nowUnits.keys()) {
    const el = oldUnits.has(uid) ? null : unitEl(uid);
    if (!el) continue;
    run(uid, el, placeOf(el));
    const enters = story.arrive.get(uid) ?? (closing || (action.type === 'play' ? 0 : lead));
    el.style.animationDelay = `${enters}ms`;
    once(el, 'fx-enter');
    const { keywords } = nowUnits.get(uid)!;
    const stands = enters + (held && uid === story.played ? FLY_MS + 200 : 250);
    if (keywords.includes('ward')) shell(placeOf(el), stands, 'close');
    if (keywords.includes('haste')) dash(placeOf(el), stands);
  }
  // An artifact that was broken comes apart where it was.
  for (const [uid, seen] of before.relics) {
    if (action.type === 'activate' && action.artifact === uid) continue;
    if (!old.players.some((side) => side.artifacts.some((a) => a.uid === uid)) || after.players.some((side) => side.artifacts.some((a) => a.uid === uid))) continue;
    const ghost = add(seen.el.outerHTML, 'fx-relic', null, wait + GHOST_MS);
    Object.assign(ghost.style, { left: `${seen.rect.left}px`, top: `${seen.rect.top}px`, width: `${seen.rect.width}px`, height: `${seen.rect.height}px` });
    perish(ghost, 'broken', acted, GHOST_MS);
  }
  if (held && action.type === 'play') settle(held, before, after, action, who, lead);
  else if (held) fade(held);
  moveHand(before, after, action, who, me, story);
  const foe: PlayerId = me === 0 ? 1 : 0;
  const held0 = old.players[foe].hand.length + old.players[foe].traps.length - (who === foe && action.type === 'play' && card(old.players[foe].hand[action.handIndex] ?? '').type !== 'trap' ? 1 : 0);
  if (old.phase !== 'mulligan' && after.players[foe].deck.length < old.players[foe].deck.length && after.players[foe].hand.length + after.players[foe].traps.length > held0) {
    const [deck, hand] = [pilePlace(foe, 'deck'), pilePlace(foe, 'hand')];
    if (deck && hand) at(story.drawAt, () => passCard(deck, hand));
  }

  for (const p of [0, 1] as const) {
    // Known shares first, each at its own time; whatever else happened comes with the last of them.
    const steps: { ms: number; health?: number; by?: number }[] = [
      ...fights.map((f, i) => ({ health: f.health[p], ms: fightAt(i) + HIT_AT + (carried[i]!.includes(p) ? carryMs : 0) })),
      ...story.heroes.filter((h) => h.p === p),
    ].sort((a, b) => a.ms - b.ms);
    if (steps.length === 0) steps.push({ ms: wait });
    const change = after.players[p].health - old.players[p].health;
    if (change === 0 && !steps.some((s) => s.by || (s.health !== undefined && s.health !== old.players[p].health))) continue;
    const el = heroEl(p);
    if (!el) continue;
    const number = el.querySelector<HTMLElement>('.health');
    if (number) number.textContent = `${Math.max(0, old.players[p].health)}`;
    let from = old.players[p].health;
    for (const [i, step] of steps.entries()) {
      const { ms } = step;
      const health = i === steps.length - 1 ? after.players[p].health : (step.health ?? Math.min(Math.max(from, old.players[p].maxHealth), from + (step.by ?? 0)));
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
    const sign = add(`<b>${title}</b>${usedLand ? `<small>${esc(land(side.landId).name)}</small>` : ''}`, 'fx-turn', null, story.turnAt + FLOAT_MS);
    sign.style.animationDelay = `${story.turnAt}ms`;
    sign.style.animationFillMode = 'both';
    if (strip) Object.assign(sign.style, { top: `${strip.top}px`, height: `${strip.height}px` });
  }
  // What came of it isn't told before it has been seen.
  document.querySelectorAll<HTMLElement>('.news .fresh').forEach((line) => (line.style.animationDelay = `${wait}ms`));
  // The result waits until the last blow has been seen.
  const end = document.querySelector<HTMLElement>('.result');
  if (end) end.style.animationDelay = `${wait + 900}ms`;
  const turned = old.active !== after.active && old.phase !== 'mulligan';
  return Math.max(wait > 0 ? wait + 700 : 0, closing, turned ? story.turnAt + FLOAT_MS : 0);
}

export const clearFx = (): void => LAYER.replaceChildren();
