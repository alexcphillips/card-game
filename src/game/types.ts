// Types for the rules engine. Nothing here or elsewhere in src/game may touch the DOM:
// the engine takes actions and returns state, so it can run on a server or in bot matches.

export type PlayerId = 0 | 1;
export type Faction = 'red' | 'green' | 'blue' | 'white' | 'black';

export type Keyword =
  | 'haste'
  | 'flying'
  | 'reach'
  | 'trample'
  | 'armor'
  | 'ward'
  | 'sneak'
  | 'drain'
  | 'relentless'
  | 'cantAttack'
  | 'cantBlock';

export type Effect =
  /** `splash` is dealt to every other enemy, the hero too. */
  | { type: 'damage'; amount: number; splash?: number; target: 'enemy' | 'enemyUnit' }
  | { type: 'damageHero'; amount: number }
  /** Damage to every enemy unit. */
  | { type: 'damageUnits'; amount: number }
  /** Damage to the enemy hero that also heals yours. */
  | { type: 'drain'; amount: number }
  /** A lasting change to one unit: stats (attack never below 0) and keywords. */
  | { type: 'buff'; attack: number; health: number; keywords?: Keyword[]; target: 'friendlyUnit' | 'enemyUnit' }
  /** Makes one unit's attack exactly this, lasting. A bonus it had this turn is gone; later changes add to the new number. */
  | { type: 'setAttack'; attack: number; target: 'friendlyUnit' | 'enemyUnit' }
  /** Lowers the attack of every enemy unit, lasting. */
  | { type: 'weakenUnits'; attack: number }
  /** A lasting change to the unit whose Debut or Attack this is. */
  | { type: 'buffSelf'; attack: number; health: number }
  /** Spends all the mana the player has left; the unit whose Debut this is gets this much for each, lasting. */
  | { type: 'spendAll'; attack: number; health: number }
  /** A lasting change to every other unit the player has on the board: stats and keywords. */
  | { type: 'buffAll'; attack: number; health: number; keywords?: Keyword[] }
  /** Attack bonus to every unit the player has, gone at the end of the turn. */
  | { type: 'rally'; attack: number }
  | { type: 'gainMaxMana'; amount: number }
  /** Extra mana for this turn only. */
  | { type: 'tempMana'; amount: number }
  | { type: 'draw'; amount: number }
  | { type: 'healHero'; amount: number }
  /** The unit can't attack or block until the end of its owner's next turn. */
  | { type: 'stun'; target: 'enemyUnit' }
  /** Returns the unit to its owner's hand as the plain card. */
  | { type: 'bounce'; target: 'enemyUnit' }
  /** Discards cards from the top of the opponent's deck. */
  | { type: 'mill'; amount: number }
  /** Destroys an enemy unit; the conditions limit what may be chosen. */
  | { type: 'destroy'; target: 'enemyUnit'; maxAttack?: number; minAttack?: number; flying?: boolean }
  /** The unit whose Debut this is (or, from a spell, your strongest unit) and the target deal damage to each other. */
  | { type: 'fight'; target: 'enemyUnit' }
  | { type: 'summon'; cardId: string; count: number }
  | { type: 'addCard'; cardId: string; count: number }
  /** Summons the strongest unit in your graveyard. With `other`, from a Finale, never the unit whose Finale it is. */
  | { type: 'raise'; other?: boolean }
  /** Destroys one of your own units, then does something. `then` never takes a target. */
  | { type: 'sacrifice'; target: 'friendlyUnit'; then: Effect }
  /** Puts the cheapest unit in your hand into your graveyard, then does something. `then` never takes a target. */
  | { type: 'discard'; then: Effect }
  /** The next card you play this turn costs less. Traps keep their cost. */
  | { type: 'discountNext'; amount: number }
  /**
   * Offers three random cards of the hero's colors; the player adds one to their hand. The match waits
   * for the pick, so only a card's or a power's main effect may draft: those happen in the player's own main phase.
   */
  | { type: 'draft'; cardType?: CardType; maxCost?: number }
  /** The unit becomes a new unit of this card, losing everything it had. No Finale and no Debut happens. */
  | { type: 'transform'; cardId: string; target: 'enemyUnit' }
  /** Takes charges off an enemy artifact, or destroys it when `charges` is left out. */
  | { type: 'breakArtifact'; charges?: number; target: 'enemyArtifact' }
  /** Offers three upgrades of the hero's colors; the unit gets the one picked. Waits for the pick, as a draft does. */
  | { type: 'upgrade'; target: 'friendlyUnit' }
  /** The same for the unit whose Debut this is. */
  | { type: 'upgradeSelf' }
  /** The same, kept for the next unit the player plays from their hand. Does nothing while one is kept already. */
  | { type: 'upgradeNext' }
  /** Puts the next unit in the deck into the hand, then offers three upgrades for it. The upgrade waits on the card. */
  | { type: 'drawUpgraded' }
  /** Destroys every unit on both sides with at least this much attack. */
  | { type: 'destroyAll'; minAttack: number }
  /** A lasting change to every unit on both sides. */
  | { type: 'changeAll'; attack: number; health: number }
  /** Summons a fresh copy of the unit's card beside it. */
  | { type: 'copyUnit'; target: 'friendlyUnit' }
  /** Takes control of an enemy unit with at most this much attack. */
  | { type: 'steal'; maxAttack: number; target: 'enemyUnit' }
  /** Adds a random unit of the kind, in the hero's colors, to your hand. */
  | { type: 'addRandom'; kind: UnitKind }
  /** Does something only if a unit of either side has died this turn. `then` never takes a target. */
  | { type: 'ifUnitDied'; then: Effect };

/**
 * When a unit in play does something by itself. spell and unit: after its owner plays one (another unit, not
 * itself). draw: after its owner draws a card. mana: after its owner gains
 * mana for good from anything but the land, once for each. upgrade: after a unit of
 * its owner's gets an upgrade, on the board (itself too) or in the hand. turnStart and turnEnd: in its owner's turn.
 */
export type TriggerEvent = 'spell' | 'unit' | 'draw' | 'mana' | 'upgrade' | 'turnStart' | 'turnEnd';

/** A small lasting bonus a unit can be given. */
export interface UpgradeDef {
  id: string;
  name: string;
  faction: Faction;
  attack: number;
  health: number;
  keywords?: Keyword[];
}

/**
 * The one land a deck brings. From the owner's turn `fromTurn` on, each turn has a `chance` (out of 100) of
 * the effect happening instead of that turn's new mana, until their mana is full. The plain land has none of these.
 */
export interface LandDef {
  id: string;
  name: string;
  faction?: Faction;
  fromTurn?: number;
  chance?: number;
  /** Never takes a target. */
  effect?: Effect;
}

/** What a set trap waits for, and what it does then. */
export type TrapRule =
  | { when: 'enemyCard'; do: 'counter' }
  | { when: 'enemyAttack'; do: 'damageAttackers'; amount: number }
  | { when: 'enemyAttack'; do: 'destroyStrongest' }
  | { when: 'enemyAttack' | 'enemyTurnEnd'; do: 'summon'; cardId: string }
  | { when: 'enemyUnit'; do: 'stun' }
  | { when: 'enemyUnit'; do: 'weaken'; attack: number; health: number }
  | { when: 'friendlyFight'; do: 'buff'; attack: number; health: number; keywords?: Keyword[] }
  | { when: 'friendlyDeath'; do: 'revive' };

/** What sort of creature a unit is, for cards that care. */
export type UnitKind = 'beast' | 'zombie' | 'elf-soldier' | 'fire-elemental';

export type CardType = 'unit' | 'spell' | 'trap' | 'artifact';

/** How hard a card is to find in a pack. It says nothing about how strong the card is. */
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic';

export interface CardDef {
  id: string;
  name: string;
  faction: Faction;
  /** A second color. A two-color card needs a hero with both; a two-color hero's deck may hold cards of either. */
  secondFaction?: Faction;
  type: CardType;
  /** Every card a player can own has one; a token has none. */
  rarity?: Rarity;
  cost: number;
  attack?: number;
  health?: number;
  keywords?: Keyword[];
  /** A spell's effect, a unit's Debut (when played), or what an artifact does when used. */
  effect?: Effect;
  /** A second effect that follows the first. It never takes a target. */
  extra?: Effect;
  /** A unit's Attack: what happens each time it is sent to attack. It never takes a target. */
  onAttack?: Effect;
  /** A unit's Finale: what happens when it is destroyed. It never takes a target. */
  finale?: Effect;
  /** What changes on a unit each time it comes back from the graveyard, after its hero's bonus. It is lost when the unit dies. */
  onReturn?: { timesAttack: number };
  trap?: TrapRule;
  kind?: UnitKind;
  /** What a unit does by itself while it is in play. The effect never takes a target. */
  trigger?: { when: TriggerEvent; effect: Effect };
  /** A deck may hold only one copy. */
  legendary?: boolean;
  /**
   * While this unit is in play, another unit its owner plays from hand with this much health or less
   * transforms, after its Debut, into a random unit of the kind in the hero's colors.
   */
  evolves?: { maxHealth: number; kind: UnitKind };
  /** An artifact's uses before it leaves play. */
  charges?: number;
  /** Made by other cards; never in a deck and never goes to the graveyard. */
  token?: boolean;
  /** A signature card: the id of the hero it is themed on. Any hero of its color may use it. */
  signature?: string;
}

/** A hero's one ability: a standing passive, something that happens before the game starts, or a power the player uses. */
export type Ability = { name: string } & (
  | { kind: 'attackBurn'; amount: number }
  /** For each mana gained for good by anything but the turn's own, which is the land's. */
  | { kind: 'manaHeal'; amount: number }
  | { kind: 'trapDraw'; amount: number }
  | { kind: 'wideAttack'; units: number; attack: number }
  | { kind: 'deathDrain'; amount: number }
  /** Each unit that comes back from a graveyard or by Relentless gets this on top of what it got before, and the hero heals. */
  | { kind: 'returnBuff'; attack: number; health: number; heal: number }
  /** Every `every`th card of these types played in a turn costs less, and `effect` (which never takes a target) follows it. */
  | { kind: 'combo'; types: CardType[]; every: number; discount: number; effect?: Effect }
  /** Happens once, after the opening hands are settled and before the first turn. `effect` never takes a target. */
  | { kind: 'opening'; effect: Effect }
  /** Used by the player in their own turn for mana, once a turn or once a game. `effect` may take a target. */
  | { kind: 'power'; cost: number; oncePerGame?: boolean; effect: Effect }
);

export interface HeroDef {
  id: string;
  name: string;
  faction: Faction;
  /** A second color. A two-color card needs a hero with both; a two-color hero's deck may hold cards of either. */
  secondFaction?: Faction;
  health: number;
  /** Gold to unlock the hero. One without a price is free from the start. */
  price?: number;
  ability: Ability;
}

export interface DeckDef {
  id: string;
  name: string;
  heroId: string;
  blurb: string;
  landId: string;
  cards: { id: string; count: number }[];
}

/** A unit on the board. It holds its own stats, so a content change never alters a unit in play. */
export interface Unit {
  uid: number;
  cardId: string;
  attack: number;
  health: number;
  maxHealth: number;
  /** Attack bonus that ends with the owner's turn. */
  tempAttack: number;
  keywords: Keyword[];
  /** True when it can't attack this turn: just played without haste, or already attacked. */
  exhausted: boolean;
  /** How many more of its owner's turns must end before a stun wears off; 0 when not stunned. */
  stunTurns: number;
  /** What it has gained for the rest of the game, already in its numbers. It is kept through death and in the hand. */
  lasting?: Bonus;
}

export interface Bonus {
  attack: number;
  health: number;
}

/** A bonus for the rest of the game, waiting on a card that is not on the board. */
export interface KeptBonus extends Bonus {
  cardId: string;
  zone: 'graveyard' | 'hand';
  /** This is an upgrade drafted for a card in the hand. The unit gets it when played, and loses it as any upgrade is lost. */
  upgrade?: string;
  keywords?: Keyword[];
}

export interface Artifact {
  uid: number;
  cardId: string;
  charges: number;
  /** Already used this turn. */
  used: boolean;
}

/** Cards played by type, artifact uses and traps sprung. */
export type Tally = Record<CardType | 'uses' | 'sprung', number>;

export interface PlayerState {
  heroId: string;
  landId: string;
  health: number;
  maxHealth: number;
  /** Mana free to spend now. Mana held back for set traps is not in it. */
  mana: number;
  maxMana: number;
  /** One spare mana (the second player's), kept until it is spent. */
  gem: boolean;
  /** Top of the deck is the end of the array. */
  deck: string[];
  hand: string[];
  /** Set traps. Hidden from the opponent, to whom they look like cards in hand and unspent mana. */
  traps: string[];
  board: Unit[];
  artifacts: Artifact[];
  /** Card ids of this player's units that have died, oldest first. Tokens are left out. */
  graveyard: string[];
  /** The bonuses that cards in the graveyard and the hand keep. Copies of a card are alike, so a bonus is held by card id. The list is replaced, never changed. */
  lasting?: KeptBonus[];
  /** The upgrade kept for the next unit this player plays from their hand. It lies open on the table, so both players know it. */
  keptUpgrade?: string;
  /** A once-a-turn hero passive has already happened this turn. */
  passiveUsed: boolean;
  /** The hero's power has been used: this turn, or this game for a once-a-game power. */
  powerUsed: boolean;
  /** Cards this player has played this turn, by type. */
  played: Record<CardType, number>;
  /** What this player has done over the whole match, for daily goals. */
  tally: Tally;
  /** Mana off the next card this player plays this turn. */
  discount: number;
  /** Draws attempted from an empty deck; each one hurts more than the last. */
  fatigue: number;
}

export interface LogEntry {
  player: PlayerId;
  text: string;
  /** True for a play the other player must not be told about (a trap being set or disarmed). */
  secret: boolean;
}

/** An upgrade with no unit is for the card in the hand that `cardId` names, or else is kept for the next unit the player plays. */
export type Draft = { kind: 'card'; options: string[] } | { kind: 'upgrade'; options: string[]; unit: number | null; cardId?: string };

export interface Fight {
  attacker: number;
  /** Null when the attacker got through to the hero. */
  blocker: number | null;
  /** Both heroes' health once it was over. */
  health: [number, number];
}

/** A hero's passive (with the unit it was about, if one), the turn's land, or a unit that answered something (`uid`). */
export interface Fired {
  player: PlayerId;
  by: 'passive' | 'land' | 'unit';
  uid?: number;
}

export interface GameState {
  players: [PlayerState, PlayerState];
  /** Whose turn it is. The player who must act next is decider(state), which differs while blocking. */
  active: PlayerId;
  turn: number;
  /** mulligan: both players redraw before turn 1. block: the defender is choosing blockers. draft: the active player is picking a card. */
  phase: 'mulligan' | 'main' | 'block' | 'draft';
  mulliganed: [boolean, boolean];
  /** The attack waiting on blockers. */
  combat: { attackers: number[] } | null;
  /** What the active player is picking from while drafting: card ids, or upgrade ids for a unit. Secret from the opponent. */
  draft: Draft | null;
  /** A unit of either side has died this turn. */
  unitDied: boolean;
  /** The active player has attacked this turn; there is one attack a turn. */
  attacked: boolean;
  winner: PlayerId | 'draw' | null;
  /** The fights of the last action, in the order they happened, so a screen can show them one at a time. */
  fights: Fight[];
  /** The traps that sprang in the last action, in order. */
  sprung: { player: PlayerId; cardId: string }[];
  /** What happened by itself in the last action, in order, so a screen can show where it came from. */
  fired: Fired[];
  rng: number;
  nextUid: number;
  log: LogEntry[];
}

export type Target = { kind: 'hero'; player: PlayerId } | { kind: 'unit'; uid: number } | { kind: 'artifact'; uid: number };

export interface Block {
  blocker: number;
  attacker: number;
}

export type Action =
  | { type: 'mulligan'; replace: number[] }
  /** Plays a card from hand. For a trap this sets it. */
  | { type: 'play'; handIndex: number; target?: Target }
  /** Takes a set trap back into hand and frees its mana. */
  | { type: 'disarm'; trapIndex: number }
  | { type: 'activate'; artifact: number; target?: Target }
  /** Uses the hero's power. */
  | { type: 'power'; target?: Target }
  /** Takes one of the drafted cards or upgrades. */
  | { type: 'draft'; index: number }
  | { type: 'attack'; attackers: number[] }
  | { type: 'block'; blocks: Block[] }
  | { type: 'end' };
