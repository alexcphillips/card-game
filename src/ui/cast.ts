// How an effect is told: from what caused it, to what it changes, one step after another. A sacrifice is a unit torn
// and withered, then what its death pays for; a discard is a card eaten, then what it buys. It works from the effect's
// data and shows only what really changed, so a new card made of known effects needs nothing here.
import { CARDS, hero, land } from '../game/content';
import type { Effect, Faction, Fired, GameState, PlayerId, Target, Unit } from '../game/types';
import { unitAttack } from '../game/engine';
import { picture } from './art';
import { BOLT_MS, SIGN_MS, SWALLOW_MS, bolt, mark, rise, sign, sink, sparkOn, spill, swallow, wake } from './effects';
import { calm } from './motion';
import { placeOf } from './stage';
import type { Place } from './stage';

/** From claws coming down on a unit to it starting to wither. */
const TEAR_MS = 260;
/** Between things sent to several at once, so they can be told apart. */
const APART_MS = 70;

/** What an effect comes from. With no place, it is already at its target: a spell card that flew there itself. */
export interface Cause {
  who: PlayerId;
  from: Place | null;
  /** What swells as it acts: an artifact, a power. */
  el?: HTMLElement | null;
  color: Faction;
  start: number;
  /** The unit whose effect this is. */
  self?: number;
}

export type Spot = 'mana' | 'hand' | 'deck' | 'land' | 'power' | 'kept';

/** Two units that run at each other, or a unit and a hero. */
export interface Clash {
  a: number;
  b: number | null;
  start: number;
}

/** What is to be shown and when, gathered before any of it is. Times are from now. */
export interface Story {
  old: GameState;
  after: GameState;
  was: Map<number, Unit>;
  now: Map<number, Unit>;
  unitPlace: (uid: number) => Place | null;
  heroPlace: (p: PlayerId) => Place | null;
  /** Where a discarded card is drawn from, and how it looks. */
  handPlace: (p: PlayerId, cardId: string) => Place | null;
  cardFace: (cardId: string) => string;
  /** Something of a player's by their portrait or at the bottom. */
  spot: (p: PlayerId, what: Spot) => HTMLElement | null;
  /** Where an artifact is or was. */
  relicPlace: (uid: number) => Place | null;
  /** When a unit that is new on the board gets there, or one that changes sides leaves. */
  arrive: Map<number, number>;
  /** The unit the action itself put on the board. */
  played: number | null;
  /** When a unit shows what was done to it. */
  units: Map<number, number>;
  /** What a hero gains or loses, and when. */
  heroes: { p: PlayerId; ms: number; by: number }[];
  clashes: Clash[];
  withered: Set<number>;
  /** When cards that were drawn leave the deck. */
  drawAt: number;
  /** Where they come from when that isn't the deck. */
  drawFrom: Place | null;
  /** When the turn passes, which is after everything its end set off. */
  turnAt: number;
  /** The card thrown away to pay for something, if one was. */
  eaten: string | null;
}

const wait = (ms: number): number => (calm() ? 0 : ms);
const other = (p: PlayerId): PlayerId => (p === 0 ? 1 : 0);

function changed(story: Story, uid: number): boolean {
  const [a, b] = [story.was.get(uid), story.now.get(uid)];
  if (!a) return false;
  return !b || a.health !== b.health || unitAttack(a) !== unitAttack(b) || a.keywords.length !== b.keywords.length || a.stunTurns !== b.stunTurns || a.cardId !== b.cardId;
}

/** Sends something from the cause to a place. Returns when it lands. */
function send(cause: Cause, to: Place | null, color: string, look: string, late = 0): number {
  const start = cause.start + late;
  if (!to) return start;
  if (cause.from) bolt(cause.from, to, look, color, start);
  const lands = cause.from ? start + wait(BOLT_MS) : start;
  sparkOn(to, lands, color);
  return lands;
}

/** The next unit that is new on this player's board and hasn't been told of. */
export const newcomer = (story: Story, p: PlayerId, cardId?: string): Unit | undefined =>
  story.after.players[p].board.find((u) => !story.was.has(u.uid) && u.uid !== story.played && !story.arrive.has(u.uid) && (cardId === undefined || u.cardId === cardId));

const spotPlace = (story: Story, p: PlayerId, what: Spot): Place | null => {
  const el = story.spot(p, what);
  return el && placeOf(el);
};

/** Tells one effect and says when it is over. Things already given a time keep the first. */
export function tell(story: Story, effect: Effect, cause: Cause, target?: Target): number {
  const { who, color } = cause;
  const foe = other(who);
  if (cause.el) wake(cause.el, cause.start);
  const onUnit = (uid: number, ms: number): void => {
    if (!story.units.has(uid)) story.units.set(uid, ms);
  };
  const onHero = (p: PlayerId, by: number, late = 0, look: string = color, tint: string = color): number => {
    const ms = send(cause, story.heroPlace(p), tint, look, late);
    story.heroes.push({ p, ms, by });
    return ms;
  };
  /** To every unit of a side that it changed. */
  const onSide = (p: PlayerId, late = 0, but?: number): number => {
    let end = cause.start;
    story.old.players[p].board.filter((u) => u.uid !== but && changed(story, u.uid)).forEach((u, i) => {
      const to = story.unitPlace(u.uid);
      const ms = send(cause, to, color, color, late + i * APART_MS);
      if (to && (effect.type === 'weakenUnits' || effect.type === 'changeAll')) sink(to, ms, color);
      onUnit(u.uid, ms);
      end = Math.max(end, ms);
    });
    return end;
  };
  const better = (uids: number[], ms: number): number => {
    for (const uid of uids) {
      const at = story.unitPlace(uid);
      if (at) rise(at, ms, color);
      onUnit(uid, ms);
    }
    return ms;
  };

  switch (effect.type) {
    case 'sacrifice': {
      if (target?.kind !== 'unit') return cause.start;
      const at = story.unitPlace(target.uid);
      const torn = cause.start + wait(cause.el ? 160 : 0);
      if (at) mark('claws', at, torn, color);
      const dies = torn + wait(TEAR_MS);
      onUnit(target.uid, dies);
      story.withered.add(target.uid);
      // What it pays for comes out of the unit, not out of whatever took it.
      return tellFrom(story, effect.then, { who, color, from: at, start: dies + wait(180) }, color === 'red' ? 'blood' : 'soul');
    }
    case 'discard': {
      // It is the unit that is new in the graveyard.
      const id = story.after.players[who].graveyard[story.old.players[who].graveyard.length];
      const from = id === undefined ? null : story.handPlace(who, id);
      story.eaten = id ?? null;
      let eaten = cause.start;
      if (id !== undefined && from && cause.from) {
        swallow(story.cardFace(id), from, cause.from, cause.start);
        eaten += wait(SWALLOW_MS);
        mark('bite', cause.from, eaten - wait(120), color);
        if (cause.el) wake(cause.el, eaten);
      }
      return tell(story, effect.then, { ...cause, el: null, start: eaten + wait(160) });
    }
    case 'draw':
      story.drawAt = Math.max(story.drawAt, cause.start);
      return cause.start;
    // These cards aren't drawn: they come out of what makes them.
    case 'addRandom':
    case 'addCard':
    case 'draft':
    case 'upgrade':
    case 'upgradeSelf':
    case 'upgradeNext':
      story.drawAt = Math.max(story.drawAt, cause.start);
      story.drawFrom = cause.from;
      return cause.start;
    case 'mill': {
      const pile = spotPlace(story, foe, 'deck');
      const hit = send(cause, pile, color, color);
      if (pile) spill(pile, story.old.players[foe].deck.length - story.after.players[foe].deck.length, hit, foe !== 0);
      return hit;
    }
    case 'gainMaxMana':
    case 'tempMana': {
      const row = story.spot(who, 'mana');
      if (!row) return cause.start;
      const gems = [...row.querySelectorAll<HTMLElement>('.gems i:not(.spare)')];
      const [had, has] = [story.old.players[who].maxMana, story.after.players[who].maxMana];
      // Only my gems are drawn one by one.
      const fresh = effect.type === 'gainMaxMana' && gems.length === has ? gems.slice(had) : [];
      if (effect.type === 'gainMaxMana' && has <= had) return cause.start;
      const hit = send(cause, placeOf(fresh[0] ?? gems.at(-1) ?? row), color, color);
      if (fresh.length === 0) wake(row, hit);
      for (const gem of fresh) gem.animate([{ scale: 0, opacity: 0 }, { scale: 1.9, opacity: 1, offset: 0.5 }, { scale: 1, opacity: 1 }], { duration: 380, delay: hit, fill: 'backwards' });
      return hit;
    }
    case 'discountNext': {
      const hand = spotPlace(story, who, 'hand');
      const hit = send(cause, hand, color, color);
      if (hand) rise(hand, hit, color);
      return hit;
    }
    case 'summon': {
      let end = cause.start;
      for (let i = 0; i < effect.count; i++) {
        const unit = newcomer(story, who, effect.cardId);
        if (!unit) break;
        end = send(cause, story.unitPlace(unit.uid), color, color, i * 2 * APART_MS);
        story.arrive.set(unit.uid, end);
      }
      return end;
    }
    case 'raise': {
      const unit = newcomer(story, who);
      return unit ? unearth(story, unit.uid, cause.start, color) : cause.start;
    }
    case 'copyUnit': {
      const unit = newcomer(story, who);
      if (!unit || target?.kind !== 'unit') return cause.start;
      // The copy comes out of what it is a copy of.
      const end = send({ ...cause, from: story.unitPlace(target.uid) }, story.unitPlace(unit.uid), color, color);
      story.arrive.set(unit.uid, end);
      return end;
    }
    case 'steal': {
      if (target?.kind !== 'unit') return cause.start;
      const hit = send(cause, story.unitPlace(target.uid), color, color);
      story.arrive.set(target.uid, hit + wait(160));
      return hit + wait(420);
    }
    case 'stun': {
      if (target?.kind !== 'unit') return cause.start;
      const at = story.unitPlace(target.uid);
      const hit = send(cause, at, color, color);
      if (at) mark('stunned', at, hit, color);
      onUnit(target.uid, hit);
      return hit;
    }
    case 'breakArtifact':
      return target?.kind === 'artifact' ? send(cause, story.relicPlace(target.uid), color, color) : cause.start;
    case 'damage': {
      if (!target || target.kind === 'artifact') return cause.start;
      let hit: number;
      if (target.kind === 'hero') hit = onHero(target.player, -effect.amount);
      else {
        hit = send(cause, story.unitPlace(target.uid), color, color);
        onUnit(target.uid, hit);
      }
      if (!effect.splash) return hit;
      const middle = target.kind === 'hero' ? story.heroPlace(target.player) : story.unitPlace(target.uid);
      const burst: Cause = { ...cause, el: null, from: middle, start: hit };
      const end = tell(story, { type: 'damageUnits', amount: effect.splash }, burst);
      return target.kind === 'hero' ? end : Math.max(end, tell(story, { type: 'damageHero', amount: effect.splash }, burst));
    }
    case 'damageHero':
      return onHero(foe, -effect.amount);
    case 'drain': {
      const taken = onHero(foe, -effect.amount);
      const back: Cause = { ...cause, from: story.heroPlace(foe), start: taken };
      const ms = send(back, story.heroPlace(who), 'heal', 'soul');
      story.heroes.push({ p: who, ms, by: effect.amount });
      return ms;
    }
    case 'healHero': {
      const at = story.heroPlace(who);
      const ms = cause.from ? send(cause, at, 'heal', color) : cause.start;
      if (at) rise(at, ms, 'heal');
      story.heroes.push({ p: who, ms, by: effect.amount });
      return ms;
    }
    case 'damageUnits':
    case 'weakenUnits':
      return onSide(foe);
    case 'destroyAll':
    case 'changeAll':
      return Math.max(onSide(foe), onSide(who));
    case 'destroy': {
      if (target?.kind !== 'unit') return cause.start;
      const at = story.unitPlace(target.uid);
      const hit = send(cause, at, color, color);
      if (at) mark('skull', at, hit, color);
      onUnit(target.uid, hit + wait(200));
      return hit + wait(200);
    }
    case 'fight': {
      if (target?.kind !== 'unit') return cause.start;
      const mine = story.old.players[who].board;
      const uid = cause.self ?? mine.reduce<Unit | undefined>((best, u) => (!best || unitAttack(u) >= unitAttack(best) ? u : best), undefined)?.uid;
      if (uid !== undefined) story.clashes.push({ a: uid, b: target.uid, start: cause.start });
      return cause.start;
    }
    case 'buff':
      if (target?.kind === 'unit' && effect.target === 'friendlyUnit') return better([target.uid], cause.start);
      break;
    case 'buffAll':
    case 'rally': {
      const mine = story.old.players[who].board.filter((u) => (effect.type === 'rally' || u.uid !== cause.self) && changed(story, u.uid));
      return Math.max(cause.start, ...mine.map((u, i) => better([u.uid], send(cause, story.unitPlace(u.uid), color, color, i * APART_MS))));
    }
    case 'buffSelf':
    case 'spendAll':
      return cause.self === undefined ? cause.start : better([cause.self], cause.start);
    case 'ifUnitDied':
      return story.old.unitDied || story.after.unitDied ? tell(story, effect.then, cause) : cause.start;
  }
  // Whatever else is aimed at a unit: a stun, a transform, a unit sent back or taken.
  if (target?.kind !== 'unit') return cause.start;
  const hit = send(cause, story.unitPlace(target.uid), color, color);
  onUnit(target.uid, hit);
  return hit;
}

/** Tells what a death pays for: the first thing to fly is drawn out of the dead unit. */
function tellFrom(story: Story, effect: Effect, cause: Cause, look: string): number {
  if (effect.type !== 'damageHero') return tell(story, effect, cause);
  const p = other(cause.who);
  const ms = send(cause, story.heroPlace(p), cause.color, look);
  story.heroes.push({ p, ms, by: -effect.amount });
  return ms;
}

/** A unit gets up out of its grave. */
export function unearth(story: Story, uid: number, start: number, color: string): number {
  const at = story.unitPlace(uid);
  if (at) {
    mark('skull', at, start, color);
    rise(at, start + wait(180), color);
  }
  const up = start + wait(320);
  story.arrive.set(uid, up);
  return up;
}

/** A passive, a land or a unit that did something by itself. Each says which it is before it acts. */
export function tellFired(story: Story, fired: Fired, start: number): number {
  const { player: who, by, uid } = fired;
  if (by === 'unit') {
    const def = CARDS[(uid === undefined ? undefined : (story.now.get(uid) ?? story.was.get(uid)))?.cardId ?? ''];
    if (!def?.trigger || uid === undefined) return start;
    return tell(story, def.trigger.effect, { who, from: story.unitPlace(uid), color: def.faction, start, self: uid });
  }
  if (by === 'land') {
    const { effect, faction } = land(story.old.players[who].landId);
    const el = story.spot(who, 'land');
    return effect && faction ? tell(story, effect, { who, from: el && placeOf(el), el, color: faction, start }) + wait(200) : start;
  }
  const { id, ability, faction: color } = hero(story.old.players[who].heroId);
  const from = story.heroPlace(who);
  if (!from) return start;
  let begin = start;
  const dead = uid === undefined ? null : story.unitPlace(uid);
  if (ability.kind === 'deathDrain' && dead) {
    // The soul is taken in first, and that is what the tithe is paid with.
    bolt(dead, from, 'soul', color, start);
    begin += wait(BOLT_MS);
  }
  sign(picture('powers', id), ability.name, color, from, begin);
  const cause: Cause = { who, from, color, start: begin + wait(SIGN_MS) };
  switch (ability.kind) {
    case 'attackBurn':
      rise(from, begin, color);
      return tell(story, { type: 'damageHero', amount: ability.amount }, cause);
    case 'deathDrain':
      return tell(story, { type: 'drain', amount: ability.amount }, cause);
    case 'manaHeal':
      return tell(story, { type: 'healHero', amount: ability.amount }, { ...cause, from: null });
    case 'trapDraw':
      return tell(story, { type: 'draw', amount: ability.amount }, cause);
    case 'wideAttack':
      return tell(story, { type: 'rally', attack: ability.attack }, cause);
    case 'returnBuff': {
      if (dead) {
        bolt(from, dead, color, color, cause.start);
        rise(dead, cause.start + wait(BOLT_MS), color);
      }
      return tell(story, { type: 'healHero', amount: ability.heal }, { ...cause, from: null });
    }
    case 'combo':
    case 'opening':
      return ability.effect ? tell(story, ability.effect, cause) : cause.start;
    case 'power':
      return start;
  }
}
