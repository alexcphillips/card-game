// The color rules: which color may use which mechanic. A test holds every card to this table, so a
// card that breaks its color fails the run. The reasons are in docs/design.md.
import type { CardDef, Effect, Faction, HeroDef, LandDef, TrapRule } from './types';

export type Mechanic =
  // keywords
  | 'haste'
  | 'trample'
  | 'flying'
  | 'reach'
  | 'armor'
  | 'ward'
  | 'sneak'
  | 'drain'
  | 'relentless'
  | 'bind'
  // effects
  | 'burn'
  | 'fight'
  | 'buff'
  | 'grow'
  | 'growAttack'
  | 'teamBuff'
  | 'teamAttack'
  | 'fightBuff'
  | 'weaken'
  | 'wither'
  | 'stun'
  | 'bounce'
  | 'counter'
  | 'mill'
  | 'draw'
  | 'drawUnit'
  | 'paidDraw'
  | 'ramp'
  | 'burst'
  | 'heal'
  | 'tokens'
  | 'revive'
  | 'destroyBig'
  | 'destroySmall'
  | 'destroyAny'
  | 'graveyard'
  | 'sacrifice'
  | 'discard'
  | 'discount'
  | 'draft'
  | 'hex'
  | 'evolve'
  | 'shatter'
  | 'upgrade'
  | 'sweep'
  | 'copy'
  | 'steal';

/** The colors allowed each mechanic, the owner first. An empty list means no color has it yet. */
export const MECHANIC_COLORS: Record<Mechanic, Faction[]> = {
  haste: ['red'],
  trample: ['green', 'red'],
  flying: ['blue', 'white'],
  reach: ['green'],
  armor: ['white', 'green'],
  ward: ['blue'],
  sneak: ['black', 'red'],
  drain: ['black'],
  relentless: ['black'],
  bind: ['blue'],

  burn: ['red'],
  fight: ['green'],
  buff: ['green'],
  grow: ['green'],
  growAttack: ['red', 'green'],
  teamBuff: ['white'],
  teamAttack: ['white', 'red'],
  fightBuff: ['green', 'white'],
  weaken: ['blue'],
  wither: ['black'],
  stun: ['blue'],
  bounce: ['blue'],
  counter: ['blue'],
  mill: ['blue'],
  draw: ['blue'],
  drawUnit: ['green'],
  paidDraw: ['black'],
  ramp: ['green'],
  burst: ['red'],
  heal: ['white'],
  tokens: ['white', 'black'],
  revive: ['white'],
  destroyBig: ['white'],
  destroySmall: ['black'],
  destroyAny: ['black'],
  graveyard: ['black'],
  sacrifice: ['black'],
  discard: ['black', 'red'],
  discount: ['blue'],
  draft: ['blue'],
  hex: ['blue'],
  evolve: ['green'],
  shatter: ['green', 'red'],
  upgrade: ['green', 'white'],
  sweep: ['white', 'black'],
  copy: ['blue'],
  steal: ['black'],
};

/** The most a unit of each color may cost: how late each color's plan runs. */
export const MAX_UNIT_COST: Record<Faction, number> = { red: 5, white: 6, blue: 7, black: 7, green: 8 };

/** A unit's attack plus health may not pass this for its cost; keywords and effects come out of it. */
export const statBudget = (cost: number): number => cost * 2 + 3;

const KEYWORD_MECHANIC: Record<NonNullable<CardDef['keywords']>[number], Mechanic> = {
  haste: 'haste',
  trample: 'trample',
  flying: 'flying',
  reach: 'reach',
  armor: 'armor',
  ward: 'ward',
  sneak: 'sneak',
  drain: 'drain',
  relentless: 'relentless',
  cantAttack: 'bind',
  cantBlock: 'bind',
};

/** `paid` is true when the effect only happens through a loss of your own (a Finale, a sacrifice or a discard). */
function effectMechanics(effect: Effect, paid: boolean): Mechanic[] {
  switch (effect.type) {
    case 'damage':
    case 'damageHero':
    case 'damageUnits':
      return ['burn'];
    case 'drain':
      return ['drain'];
    case 'buff': {
      const fromKeywords = (effect.keywords ?? []).map((k) => KEYWORD_MECHANIC[k]);
      if (effect.target === 'friendlyUnit') return ['buff', ...fromKeywords];
      const stats: Mechanic[] = effect.health < 0 ? ['wither'] : effect.attack < 0 ? ['weaken'] : [];
      return [...stats, ...fromKeywords];
    }
    case 'setAttack':
      return [effect.target === 'friendlyUnit' ? 'buff' : 'weaken'];
    case 'weakenUnits':
      return ['weaken'];
    case 'buffSelf':
      return [effect.health > 0 ? 'grow' : 'growAttack'];
    case 'buffAll':
      return [
        effect.health > 0 || effect.keywords?.length ? 'teamBuff' : 'teamAttack',
        ...(effect.keywords ?? []).map((k) => KEYWORD_MECHANIC[k]),
      ];
    case 'rally':
      return ['teamAttack'];
    case 'spendAll':
      return ['grow'];
    case 'gainMaxMana':
      return ['ramp'];
    case 'tempMana':
      return ['burst'];
    case 'draw':
      return [paid ? 'paidDraw' : 'draw'];
    case 'healHero':
      return ['heal'];
    case 'stun':
      return ['stun'];
    case 'bounce':
      return ['bounce'];
    case 'mill':
      return ['mill'];
    case 'destroy':
      return [effect.minAttack !== undefined ? 'destroyBig' : effect.maxAttack !== undefined ? 'destroySmall' : 'destroyAny'];
    case 'fight':
      return ['fight'];
    case 'summon':
    case 'addCard':
      return ['tokens'];
    case 'raise':
      return ['graveyard'];
    case 'sacrifice':
      return ['sacrifice', ...effectMechanics(effect.then, true)];
    case 'discard':
      return ['discard', ...effectMechanics(effect.then, true)];
    case 'discountNext':
      return ['discount'];
    case 'draft':
      return ['draft'];
    case 'transform':
      return ['hex'];
    case 'breakArtifact':
      return ['shatter'];
    case 'upgrade':
    case 'upgradeSelf':
    case 'upgradeNext':
      return ['upgrade'];
    case 'drawUpgraded':
      return ['drawUnit', 'upgrade'];
    case 'destroyAll':
      return ['sweep', 'destroyBig'];
    case 'changeAll':
      return ['sweep', effect.health < 0 ? 'wither' : 'weaken'];
    case 'copyUnit':
      return ['copy'];
    case 'steal':
      return ['steal'];
    case 'addRandom':
      return ['evolve'];
    case 'ifUnitDied':
      return effectMechanics(effect.then, true);
  }
}

function trapMechanics(rule: TrapRule): Mechanic[] {
  switch (rule.do) {
    case 'counter':
      return ['counter'];
    case 'damageAttackers':
      return ['burn'];
    case 'destroyStrongest':
      return ['destroyBig'];
    case 'summon':
      return ['tokens'];
    case 'stun':
      return ['stun'];
    case 'weaken':
      return [rule.health < 0 ? 'wither' : 'weaken'];
    case 'buff':
      return ['fightBuff', ...(rule.keywords ?? []).map((k) => KEYWORD_MECHANIC[k])];
    case 'revive':
      return ['revive'];
  }
}

/** The colors of a card or a hero: one, or two. */
export const colorsOf = (def: { faction: Faction; secondFaction?: Faction }): Faction[] =>
  def.secondFaction ? [def.faction, def.secondFaction] : [def.faction];

/** Whether any of these colors is allowed the mechanic. A two-color card or hero may use what either color may. */
const allowed = (mechanic: Mechanic, colors: Faction[]): boolean => colors.some((c) => MECHANIC_COLORS[mechanic].includes(c));

/** The most a unit of these colors may cost: the higher of the two for a two-color card. */
export const maxUnitCost = (def: { faction: Faction; secondFaction?: Faction }): number =>
  Math.max(...colorsOf(def).map((c) => MAX_UNIT_COST[c]));

/** Every mechanic a card uses. */
export function mechanicsOf(def: CardDef): Mechanic[] {
  const found: Mechanic[] = (def.keywords ?? []).map((k) => KEYWORD_MECHANIC[k]);
  for (const effect of [def.effect, def.extra, def.onAttack]) if (effect) found.push(...effectMechanics(effect, false));
  if (def.finale) found.push(...effectMechanics(def.finale, true));
  if (def.trigger) found.push(...effectMechanics(def.trigger.effect, false));
  if (def.onReturn) found.push('graveyard');
  if (def.evolves) found.push('evolve');
  if (def.trap) found.push(...trapMechanics(def.trap));
  return [...new Set(found)];
}

/** The mechanics a hero's ability uses that its color is not allowed. */
export function abilityBreaks(heroDef: HeroDef): Mechanic[] {
  const passive = heroDef.ability;
  const found: Mechanic[] =
    passive.kind === 'combo'
      ? ['discount', ...(passive.effect ? effectMechanics(passive.effect, false) : [])]
      : passive.kind === 'opening' || passive.kind === 'power'
        ? effectMechanics(passive.effect, false)
        : [];
  return found.filter((m) => !allowed(m, colorsOf(heroDef)));
}

/** Cards allowed a mechanic their color is not, each decided on its own. The reasons are in docs/design.md. */
export const COLOR_EXCEPTIONS: Record<string, Mechanic[]> = { 'sapwell-druid': ['draw'], 'thirsting-oak': ['ward'] };

/** The mechanics a card uses that its color is not allowed. */
export function colorBreaks(def: CardDef): Mechanic[] {
  return mechanicsOf(def).filter((m) => !allowed(m, colorsOf(def)) && !COLOR_EXCEPTIONS[def.id]?.includes(m));
}

export const DECK_SIZE = 30;
export const MAX_COPIES = 2;

/** How many copies of this card a deck may hold, and so how many a player has a use for. */
export const copyLimit = (def: CardDef): number => (def.legendary ? 1 : MAX_COPIES);

/** Whether a deck of this hero may bring the land: one of the hero's colors, or of none. */
export const landFits = (heroDef: HeroDef, def: LandDef): boolean => !def.faction || colorsOf(heroDef).includes(def.faction);

/** The mechanics a land uses that its color is not allowed. */
export const landBreaks = (def: LandDef): Mechanic[] =>
  def.effect && def.faction ? effectMechanics(def.effect, false).filter((m) => !allowed(m, [def.faction!])) : [];

/** Which mechanic each keyword is, for checks on things that give one. */
export const keywordAllowed = (keyword: NonNullable<CardDef['keywords']>[number], color: Faction): boolean => allowed(KEYWORD_MECHANIC[keyword], [color]);

/** What is wrong with a deck for its hero, in words; empty when it is legal. */
export function deckBreaks(
  heroDef: HeroDef,
  cards: { id: string; count: number }[],
  lookup: (id: string) => CardDef,
): string[] {
  const breaks: string[] = [];
  const heroColors = colorsOf(heroDef);
  const size = cards.reduce((n, c) => n + c.count, 0);
  if (size !== DECK_SIZE) breaks.push(`has ${size} cards, not ${DECK_SIZE}`);
  for (const entry of cards) {
    const def = lookup(entry.id);
    if (def.token) breaks.push(`${def.id} is a token`);
    const missing = colorsOf(def).filter((c) => !heroColors.includes(c));
    if (missing.length > 0) {
      // A two-color card with one color the hero has is a different mistake from a card of the wrong color.
      const partly = missing.length < colorsOf(def).length;
      breaks.push(partly ? `${def.id} needs a hero that is also ${missing.join(' and ')}` : `${def.id} is not ${heroColors.join(' or ')}`);
    }
    if (entry.count > copyLimit(def)) breaks.push(`${def.id} has ${entry.count} copies, over ${copyLimit(def)}`);
  }
  return breaks;
}
