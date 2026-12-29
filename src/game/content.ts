// Loads the card, hero and deck data from content/ and builds each card's rules text from its data.
import cardsJson from '../../content/cards.json';
import heroesJson from '../../content/heroes.json';
import decksJson from '../../content/decks.json';
import hardDecksJson from '../../content/hard-decks.json';
import landsJson from '../../content/lands.json';
import upgradesJson from '../../content/upgrades.json';
import type { CardDef, CardType, DeckDef, Effect, HeroDef, Keyword, LandDef, Ability, TrapRule, TriggerEvent, UnitKind, UpgradeDef } from './types';

const byId = <T extends { id: string }>(list: T[]): Record<string, T> =>
  Object.fromEntries(list.map((x) => [x.id, x]));

export const CARDS = byId(cardsJson as unknown as CardDef[]);
export const HEROES = byId(heroesJson as unknown as HeroDef[]);
export const DECKS = byId(decksJson as unknown as DeckDef[]);

/** The hard opponent's decks: a stronger version of each ready-made one, made by scripts/tune-decks.ts. */
export const HARD_DECKS = byId(hardDecksJson as unknown as DeckDef[]);
export const LANDS = byId(landsJson as unknown as LandDef[]);
export const UPGRADES = byId(upgradesJson as unknown as UpgradeDef[]);
/** The land with no effect, open to every hero. */
export const PLAIN_LAND = 'open-ground';

export function land(id: string): LandDef {
  const def = LANDS[id];
  if (!def) throw new Error(`Unknown land: ${id}`);
  return def;
}

export function upgrade(id: string): UpgradeDef {
  const def = UPGRADES[id];
  if (!def) throw new Error(`Unknown upgrade: ${id}`);
  return def;
}

export function card(id: string): CardDef {
  const def = CARDS[id];
  if (!def) throw new Error(`Unknown card: ${id}`);
  return def;
}

export function hero(id: string): HeroDef {
  const def = HEROES[id];
  if (!def) throw new Error(`Unknown hero: ${id}`);
  return def;
}

export function deck(id: string): DeckDef {
  const def = DECKS[id];
  if (!def) throw new Error(`Unknown deck: ${id}`);
  return def;
}

export const TYPE_NAMES: Record<CardType, string> = { unit: 'Unit', spell: 'Spell', trap: 'Trap', artifact: 'Artifact' };

export const KIND_NAMES: Record<UnitKind, string> = { beast: 'Beast' };

export const KEYWORD_NAMES: Record<Keyword, string> = {
  haste: 'Haste',
  flying: 'Flying',
  reach: 'Reach',
  trample: 'Trample',
  armor: 'Armor',
  ward: 'Ward',
  sneak: 'Sneak',
  drain: 'Drain',
  relentless: 'Relentless',
  cantAttack: "Can't Attack",
  cantBlock: "Can't Block",
};

export const KEYWORD_RULES: Record<Keyword, string> = {
  haste: 'Haste: can attack the turn it is played.',
  flying: 'Flying: can be blocked only by units with Flying or Reach.',
  reach: 'Reach: can block units with Flying.',
  trample: 'Trample: damage beyond what kills its blocker hits the enemy hero.',
  armor: 'Armor: the first damage it would take is prevented, then Armor is lost.',
  ward: "Ward: can't be targeted by the opponent until your next turn.",
  sneak: "Sneak: can't be blocked the first time it attacks, then Sneak is lost.",
  drain: 'Drain: combat damage it deals also heals your hero.',
  relentless: "Relentless: the first time it dies it returns to play with Can't Block.",
  cantAttack: "Can't Attack.",
  cantBlock: "Can't Block.",
};

export const STUN_RULE = "A stunned unit can't attack or block until the end of its owner's next turn.";

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const stats = (attack: number, health: number) => `${signed(attack)}/${signed(health)}`;
const keywordList = (keywords: Keyword[] | undefined) => (keywords ?? []).map((k) => KEYWORD_NAMES[k]).join(' and ');

/** "a Recruit (1/1)" or "2 Recruits (1/1)". */
function tokens(cardId: string, count: number): string {
  const def = card(cardId);
  const size = def.type === 'unit' ? ` (${def.attack}/${def.health})` : '';
  return `${count === 1 ? (/^[aeiou]/i.test(def.name) ? 'an' : 'a') : count} ${def.name}${count === 1 ? '' : 's'}${size}`;
}

/** One effect in words. `onUnit` is true for a unit's Debut, Attack or Finale, where "this unit" is the subject. */
export function effectText(effect: Effect, onUnit = false): string {
  switch (effect.type) {
    case 'damage':
      return `Deal ${effect.amount} damage to ${effect.target === 'enemy' ? 'an enemy' : 'an enemy unit'}.`;
    case 'damageHero':
      return `Deal ${effect.amount} damage to the enemy hero.`;
    case 'damageUnits':
      return `Deal ${effect.amount} damage to each enemy unit.`;
    case 'drain':
      return `Drain ${effect.amount} from the enemy hero.`;
    case 'buff': {
      const gives: string[] = [];
      if (effect.attack !== 0 || effect.health !== 0) gives.push(stats(effect.attack, effect.health));
      if (effect.keywords?.length) gives.push(keywordList(effect.keywords));
      return `Give ${effect.target === 'enemyUnit' ? 'an enemy unit' : 'one of your units'} ${gives.join(' and ')}.`;
    }
    case 'setAttack':
      return `Set the attack of ${effect.target === 'enemyUnit' ? 'an enemy unit' : 'one of your units'} to ${effect.attack}.`;
    case 'weakenUnits':
      return `Enemy units get -${effect.attack} attack.`;
    case 'buffSelf':
      return `Gets ${stats(effect.attack, effect.health)}.`;
    case 'buffAll': {
      const gives = [effect.attack !== 0 || effect.health !== 0 ? stats(effect.attack, effect.health) : '', keywordList(effect.keywords)];
      return `Your other units get ${gives.filter(Boolean).join(' and ')}.`;
    }
    case 'rally':
      return `Your units get ${signed(effect.attack)} attack this turn.`;
    case 'gainMaxMana':
      return `Gain ${effect.amount} empty mana.`;
    case 'tempMana':
      return `Gain ${effect.amount} mana this turn.`;
    case 'draw':
      return effect.amount === 1 ? 'Draw a card.' : `Draw ${effect.amount} cards.`;
    case 'healHero':
      return `Restore ${effect.amount} health to your hero.`;
    case 'stun':
      return 'Stun an enemy unit.';
    case 'bounce':
      return "Return an enemy unit to its owner's hand.";
    case 'mill':
      return `Mill ${effect.amount}.`;
    case 'destroy': {
      const limits: string[] = [];
      if (effect.maxAttack !== undefined) limits.push(`${effect.maxAttack} attack or less`);
      if (effect.minAttack !== undefined) limits.push(`${effect.minAttack} attack or more`);
      if (effect.flying) limits.push('Flying');
      return `Destroy an enemy unit${limits.length ? ` with ${limits.join(' and ')}` : ''}.`;
    }
    case 'fight':
      return onUnit ? 'Fights an enemy unit.' : 'Your strongest unit fights an enemy unit.';
    case 'summon':
      return `Summon ${tokens(effect.cardId, effect.count)}.`;
    case 'addCard':
      return `Add ${tokens(effect.cardId, effect.count)} to your hand.`;
    case 'raise':
      return 'Summon the strongest unit from your graveyard.';
    case 'sacrifice':
      return `Destroy one of your units: ${effectText(effect.then)}`;
    case 'discard':
      return `Discard the cheapest unit in your hand: ${effectText(effect.then)}`;
    case 'discountNext':
      return `The next card you play this turn costs ${effect.amount} less.`;
    case 'draft': {
      const what = effect.cardType ? TYPE_NAMES[effect.cardType].toLowerCase() : 'card';
      const limit = effect.maxCost === undefined ? '' : ` that costs ${effect.maxCost} or less`;
      return `Draft ${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what}${limit}.`;
    }
    case 'transform':
      return `Transform an enemy unit into ${tokens(effect.cardId, 1)}.`;
    case 'breakArtifact':
      if (effect.charges === undefined) return 'Destroy an enemy artifact.';
      return `Remove ${effect.charges} ${effect.charges === 1 ? 'charge' : 'charges'} from an enemy artifact.`;
    case 'upgrade':
      return 'Draft an upgrade for one of your units.';
    case 'upgradeSelf':
      return 'Draft an upgrade for this unit.';
    case 'destroyAll':
      return `Destroy every unit with ${effect.minAttack} attack or more, yours too.`;
    case 'changeAll':
      return `Every unit gets ${stats(effect.attack, effect.health)}, yours too.`;
    case 'copyUnit':
      return 'Summon a copy of one of your units.';
    case 'steal':
      return `Take control of an enemy unit with ${effect.maxAttack} attack or less.`;
    case 'addRandom':
      return `Add a random ${KIND_NAMES[effect.kind]} to your hand.`;
    case 'ifUnitDied': {
      const then = effectText(effect.then, onUnit);
      return `If a unit died this turn, ${then[0]!.toLowerCase()}${then.slice(1)}`;
    }
  }
}

export function trapText(rule: TrapRule): string {
  switch (rule.do) {
    case 'counter':
      return 'When your opponent plays a spell, trap or artifact, counter it.';
    case 'damageAttackers':
      return `When your opponent attacks, deal ${rule.amount} damage to each attacking unit.`;
    case 'destroyStrongest':
      return 'When your opponent attacks, destroy the strongest attacking unit.';
    case 'summon':
      return `${rule.when === 'enemyAttack' ? 'When your opponent attacks' : "At the end of your opponent's turn"}, summon ${tokens(rule.cardId, 1)}.`;
    case 'stun':
      return 'When your opponent plays a unit, stun it.';
    case 'weaken':
      return `When your opponent plays a unit, give it ${stats(rule.attack, rule.health)}.`;
    case 'buff': {
      const gives = [rule.attack !== 0 || rule.health !== 0 ? stats(rule.attack, rule.health) : '', keywordList(rule.keywords)];
      return `Before one of your units fights, give it ${gives.filter(Boolean).join(' and ')}.`;
    }
    case 'revive':
      return 'When one of your units dies, summon it again.';
  }
}

const TRIGGER_TEXT: Record<TriggerEvent, string> = {
  spell: 'After you play a spell',
  unit: 'After you play another unit',
  draw: 'After you draw a card',
  turnStart: 'At the start of your turn',
  turnEnd: 'At the end of your turn',
};

/** What an upgrade gives, in words. */
export const upgradeText = (def: UpgradeDef): string =>
  [def.attack !== 0 || def.health !== 0 ? stats(def.attack, def.health) : '', keywordList(def.keywords)].filter(Boolean).join(' and ');

export function landText(def: LandDef): string {
  if (!def.effect) return 'You gain mana on every turn.';
  return `From turn ${def.fromTurn}, each turn has a ${def.chance}% chance of this instead of new mana: ${effectText(def.effect)}`;
}

const ORDINALS: Record<number, string> = { 2: 'second', 3: 'third', 4: 'fourth' };

export function abilityText(passive: Ability): string {
  switch (passive.kind) {
    case 'attackBurn':
      return `At the end of your turn, if you attacked, deal ${passive.amount} damage to the enemy hero.`;
    case 'bigUnitBuff':
      return `Units you play that cost ${passive.minCost} or more get ${stats(passive.attack, passive.health)}.`;
    case 'trapDraw':
      return `When one of your traps springs, draw ${passive.amount === 1 ? 'a card' : `${passive.amount} cards`}.`;
    case 'wideAttack':
      return `When you attack with ${passive.units} or more units, they get ${signed(passive.attack)} attack this turn.`;
    case 'deathDrain':
      return `The first time one of your units dies each turn, drain ${passive.amount} from the enemy hero.`;
    case 'opening':
      return `Before the game starts: ${effectText(passive.effect)}`;
    case 'power':
      return `${passive.cost} mana, once a ${passive.oncePerGame ? 'game' : 'turn'}: ${effectText(passive.effect)}`;
    case 'combo': {
      const kinds = passive.types.map((t) => TYPE_NAMES[t].toLowerCase()).join(' or ');
      const then = passive.effect ? ` When you play it: ${effectText(passive.effect)}` : '';
      return `Every ${ORDINALS[passive.every] ?? `${passive.every}th`} ${kinds} you play in a turn costs ${passive.discount} less.${then}`;
    }
  }
}

/** What a card does, without its keywords: Debut, Attack, Finale, trap, artifact or plain effect. */
export function effectsText(def: CardDef): string {
  const parts: string[] = [];
  const onUnit = def.type === 'unit';
  const main = [def.effect, def.extra]
    .filter((e) => e !== undefined)
    .map((e) => effectText(e, onUnit))
    .join(' ');
  if (def.trap) parts.push(trapText(def.trap));
  else if (def.type === 'artifact') parts.push(`${def.charges} charges. Once a turn: ${main}`);
  else if (onUnit) {
    if (main) parts.push(`Debut: ${main}`);
  } else if (main) parts.push(main.replace('Your other units', 'Your units'));
  if (def.onAttack) parts.push(`Attack: ${effectText(def.onAttack, true)}`);
  if (def.finale) parts.push(`Finale: ${effectText(def.finale, true)}`);
  if (def.trigger) parts.push(`${TRIGGER_TEXT[def.trigger.when]}: ${effectText(def.trigger.effect, true)}`);
  if (def.evolves) {
    parts.push(`When you play another unit with ${def.evolves.maxHealth} health or less, transform it into a random ${KIND_NAMES[def.evolves.kind]}.`);
  }
  return parts.join(' ');
}

/** The full rules text of a card: keyword rules, what it does, and reminders for the terms it uses. */
export function cardText(def: CardDef): string {
  const parts: string[] = (def.keywords ?? []).map((k) => KEYWORD_RULES[k]);
  const text = effectsText(def);
  if (text) parts.push(text);
  if (/[Ss]tun/.test(text)) parts.push(`(${STUN_RULE})`);
  if (text.includes('Mill')) parts.push("(Mill: discard that many cards from the top of the opponent's deck.)");
  if (text.includes('Drain ')) parts.push('(Drain: deal that much damage to the enemy hero and heal yours by it.)');
  if (text.includes('ights')) parts.push('(Units that fight deal their attack to each other.)');
  if (text.includes('Debut:')) parts.push('(Debut happens when the unit is played.)');
  if (text.includes('Attack:')) parts.push('(Attack happens each time the unit is sent to attack.)');
  if (text.includes('Finale:')) parts.push('(Finale happens when the unit is destroyed.)');
  if (text.includes('Draft an upgrade')) parts.push('(You pick one of three upgrades. An upgrade lasts.)');
  else if (text.includes('Draft ')) parts.push('(Draft: pick one of three random cards in your colors to add to your hand. Cards that draft are never offered.)');
  if (/[Tt]ransform/.test(text)) parts.push('(A transformed unit loses everything it had. Its Finale and the new Debut do not happen.)');
  if (def.evolves) parts.push(`(The ${KIND_NAMES[def.evolves.kind]} is one in your colors, and comes after the Debut of the unit you played.)`);
  if (/costs \d+ less/.test(text)) parts.push('(A trap always keeps its cost.)');
  if (def.legendary) parts.push('(Legendary: one copy in a deck.)');
  if (def.signature) parts.push(`(A signature card of ${hero(def.signature).name}.)`);
  if (def.type === 'trap') parts.push('(A set trap is hidden and holds its mana back each turn until it springs.)');
  return parts.join(' ');
}
