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
  | { type: 'damage'; amount: number; target: 'enemy' | 'enemyUnit' }
  | { type: 'damageHero'; amount: number }
  /** Damage to every enemy unit. */
  | { type: 'damageUnits'; amount: number }
  /** Damage to the enemy hero that also heals yours. */
  | { type: 'drain'; amount: number }
  /** A lasting change to one unit: stats (attack never below 0) and keywords. */
  | { type: 'buff'; attack: number; health: number; keywords?: Keyword[]; target: 'friendlyUnit' | 'enemyUnit' }
  /** Lowers the attack of every enemy unit, lasting. */
  | { type: 'weakenUnits'; attack: number }
  /** A lasting change to the unit whose Debut or Attack this is. */
  | { type: 'buffSelf'; attack: number; health: number }
  /** Permanent buff to every other unit the player has on the board. */
  | { type: 'buffAll'; attack: number; health: number }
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
  /** Summons the strongest unit in your graveyard. */
  | { type: 'raise' }
  /** Destroys one of your own units, then does something. `then` never takes a target. */
  | { type: 'sacrifice'; target: 'friendlyUnit'; then: Effect }
  /** Puts the cheapest unit in your hand into your graveyard, then does something. `then` never takes a target. */
  | { type: 'discard'; then: Effect }
  /** The next card you play this turn costs less. Traps keep their cost. */
  | { type: 'discountNext'; amount: number };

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
  trap?: TrapRule;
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
  | { kind: 'bigUnitBuff'; minCost: number; attack: number; health: number }
  | { kind: 'trapDraw'; amount: number }
  | { kind: 'wideAttack'; units: number; attack: number }
  | { kind: 'deathDrain'; amount: number }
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
  ability: Ability;
}

export interface DeckDef {
  id: string;
  name: string;
  heroId: string;
  blurb: string;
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
}

export interface Artifact {
  uid: number;
  cardId: string;
  charges: number;
  /** Already used this turn. */
  used: boolean;
}

export interface PlayerState {
  heroId: string;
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
  /** A once-a-turn hero passive has already happened this turn. */
  passiveUsed: boolean;
  /** The hero's power has been used: this turn, or this game for a once-a-game power. */
  powerUsed: boolean;
  /** Cards this player has played this turn, by type. */
  played: Record<CardType, number>;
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

export interface GameState {
  players: [PlayerState, PlayerState];
  /** Whose turn it is. The player who must act next is decider(state), which differs while blocking. */
  active: PlayerId;
  turn: number;
  /** mulligan: both players redraw before turn 1. block: the defender is choosing blockers. */
  phase: 'mulligan' | 'main' | 'block';
  mulliganed: [boolean, boolean];
  /** The attack waiting on blockers. */
  combat: { attackers: number[] } | null;
  /** The active player has attacked this turn; there is one attack a turn. */
  attacked: boolean;
  winner: PlayerId | 'draw' | null;
  rng: number;
  nextUid: number;
  log: LogEntry[];
}

export type Target = { kind: 'hero'; player: PlayerId } | { kind: 'unit'; uid: number };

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
  | { type: 'attack'; attackers: number[] }
  | { type: 'block'; blocks: Block[] }
  | { type: 'end' };
