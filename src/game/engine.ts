// The rules. createGame builds a match, applyAction advances it, and the helpers say what a card,
// artifact, attack or block may be aimed at. Deterministic for a given seed.
import { colorsOf } from './colors';
import { CARDS, UPGRADES, card, deck, hero, land, upgrade } from './content';
import type { Bonus, KeptBonus, Action, Block, CardDef, DeckDef, Effect, Fired, GameState, Keyword, PlayerId, PlayerState, Target, TrapRule, TriggerEvent, Unit, UpgradeDef } from './types';

export const MAX_MANA = 10;
export const MAX_BOARD = 5;
export const MAX_ARTIFACTS = 3;
/** Cards in hand and set traps together. */
export const MAX_HAND = 8;
export const FIRST_PLAYER_HAND = 4;
export const SECOND_PLAYER_HAND = 5;
export const DRAFT_OPTIONS = 3;
const LOG_KEPT = 60;

export const other = (p: PlayerId): PlayerId => (p === 0 ? 1 : 0);
export const unitAttack = (u: Unit): number => u.attack + u.tempAttack;
export const has = (u: Unit, k: Keyword): boolean => u.keywords.includes(k);

/** The player who must act next: the defender while blocking, otherwise the player whose turn it is. */
export function decider(state: GameState): PlayerId {
  if (state.phase === 'mulligan') return state.mulliganed[0] ? 1 : 0;
  return state.phase === 'block' ? other(state.active) : state.active;
}

/** A deep copy of a match. Without the log it is cheaper, which is what the AI's look-ahead uses. */
export function cloneState(state: GameState, keepLog = true): GameState {
  const copy = (p: PlayerState): PlayerState => ({
    ...p,
    deck: [...p.deck],
    hand: [...p.hand],
    traps: [...p.traps],
    graveyard: [...p.graveyard],
    board: p.board.map((u) => ({ ...u, keywords: [...u.keywords] })),
    artifacts: p.artifacts.map((a) => ({ ...a })),
    played: { ...p.played },
    tally: { ...p.tally },
  });
  return {
    ...state,
    players: [copy(state.players[0]), copy(state.players[1])],
    mulliganed: [state.mulliganed[0], state.mulliganed[1]],
    combat: state.combat ? { attackers: [...state.combat.attackers] } : null,
    draft: state.draft ? { ...state.draft, options: [...state.draft.options] } : null,
    log: keepLog ? state.log.map((entry) => ({ ...entry })) : [],
  };
}

/** Mana a player can spend now, counting the spare gem. */
export const spendable = (player: PlayerState): number => player.mana + (player.gem ? 1 : 0);
/** Mana held back for a player's set traps. */
export const reserved = (player: PlayerState): number => player.traps.reduce((n, id) => n + card(id).cost, 0);

/** Whether the card would be the one a combo passive pays off: the next of its types to reach the count. */
function completesCombo(player: PlayerState, def: CardDef): boolean {
  const passive = hero(player.heroId).ability;
  if (passive.kind !== 'combo' || !passive.types.includes(def.type)) return false;
  const before = passive.types.reduce((n, type) => n + player.played[type], 0);
  return (before + 1) % passive.every === 0;
}

/** What a card would cost this player right now. A trap always keeps its cost, since it holds that mana while set. */
export function costOf(player: PlayerState, cardId: string): number {
  const def = card(cardId);
  if (def.type === 'trap') return def.cost;
  const passive = hero(player.heroId).ability;
  const combo = passive.kind === 'combo' && completesCombo(player, def) ? passive.discount : 0;
  return Math.max(0, def.cost - player.discount - combo);
}

function pay(player: PlayerState, cost: number): void {
  const fromMana = Math.min(player.mana, cost);
  player.mana -= fromMana;
  if (cost > fromMana) player.gem = false;
}

function nextRandom(state: GameState): number {
  state.rng = (state.rng + 0x6d2b79f5) | 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Every card a player can own that this player's hero could have in a deck. */
function cardsInColors(player: PlayerState): CardDef[] {
  const colors = colorsOf(hero(player.heroId));
  return Object.values(CARDS).filter((def) => !def.token && colorsOf(def).every((c) => colors.includes(c)));
}

/** What a draft may offer. A card that drafts is never offered, so drafts can't chain without end. */
function draftPool(player: PlayerState, effect: Extract<Effect, { type: 'draft' }>): string[] {
  return cardsInColors(player)
    .filter(
      (def) =>
        def.effect?.type !== 'draft' &&
        (!effect.cardType || def.type === effect.cardType) &&
        (effect.maxCost === undefined || def.cost <= effect.maxCost),
    )
    .map((def) => def.id);
}

function shuffle(state: GameState, list: string[]): void {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(state) * (i + 1));
    const a = list[i]!;
    list[i] = list[j]!;
    list[j] = a;
  }
}

function log(state: GameState, player: PlayerId, text: string, secret = false): void {
  state.log.push({ player, text, secret });
  if (state.log.length > LOG_KEPT) state.log.splice(0, state.log.length - LOG_KEPT);
}

function newPlayer(deckOrId: string | DeckDef): PlayerState {
  const deckDef = typeof deckOrId === 'string' ? deck(deckOrId) : deckOrId;
  const heroDef = hero(deckDef.heroId);
  const cards: string[] = [];
  for (const entry of deckDef.cards) {
    card(entry.id);
    for (let i = 0; i < entry.count; i++) cards.push(entry.id);
  }
  return {
    heroId: heroDef.id,
    landId: land(deckDef.landId).id,
    health: heroDef.health,
    maxHealth: heroDef.health,
    mana: 0,
    maxMana: 0,
    gem: false,
    deck: cards,
    hand: [],
    traps: [],
    board: [],
    artifacts: [],
    graveyard: [],
    passiveUsed: false,
    powerUsed: false,
    played: { unit: 0, spell: 0, trap: 0, artifact: 0 },
    tally: { unit: 0, spell: 0, trap: 0, artifact: 0, uses: 0, sprung: 0 },
    discount: 0,
    fatigue: 0,
  };
}

/**
 * A new match between two decks (ready-made ones by id, or a deck a player built), waiting on both players' opening-hand redraws (player 0 first).
 * The seed decides the shuffles and who goes first.
 */
export function createGame(deckIds: [string | DeckDef, string | DeckDef], seed: number): GameState {
  const state: GameState = {
    players: [newPlayer(deckIds[0]), newPlayer(deckIds[1])],
    active: 0,
    turn: 1,
    phase: 'mulligan',
    mulliganed: [false, false],
    combat: null,
    draft: null,
    unitDied: false,
    attacked: false,
    winner: null,
    rng: seed | 0,
    nextUid: 1,
    fights: [],
    sprung: [],
    fired: [],
    log: [],
  };
  shuffle(state, state.players[0].deck);
  shuffle(state, state.players[1].deck);
  state.active = nextRandom(state) < 0.5 ? 0 : 1;
  const second = other(state.active);
  for (let i = 0; i < FIRST_PLAYER_HAND; i++) drawCard(state, state.active);
  for (let i = 0; i < SECOND_PLAYER_HAND; i++) drawCard(state, second);
  // Going first is an edge; the second player gets an extra card and one spare mana to make up for it.
  state.players[second].gem = true;
  return state;
}

const handFull = (player: PlayerState): boolean => player.hand.length + player.traps.length >= MAX_HAND;

function drawCard(state: GameState, p: PlayerId): void {
  const player = state.players[p];
  const id = player.deck.pop();
  if (id === undefined) {
    player.fatigue += 1;
    player.health -= player.fatigue;
    log(state, p, `had no cards to draw and took ${player.fatigue} damage`);
    return;
  }
  if (handFull(player)) {
    log(state, p, `had a full hand and discarded ${card(id).name}`);
    return;
  }
  player.hand.push(id);
  fire(state, p, 'draw');
}

/** Notes what happened by itself. Replaced and not pushed to, since a copy of the match shares it. */
function note(state: GameState, player: PlayerId, by: Fired['by'], uid?: number): void {
  state.fired = [...state.fired, { player, by, ...(uid === undefined ? {} : { uid }) }];
}

/** Lets this player's units that wait for `when` do what they do. `except` is a unit just played, which doesn't answer itself. */
function fire(state: GameState, p: PlayerId, when: TriggerEvent, except?: Unit): void {
  const player = state.players[p];
  for (const unit of [...player.board]) {
    const trigger = card(unit.cardId).trigger;
    if (trigger?.when !== when || unit === except || unit.health <= 0 || !player.board.includes(unit)) continue;
    if (trigger.effect.type !== 'ifUnitDied' || state.unitDied) note(state, p, 'unit', unit.uid);
    resolveEffect(state, p, trigger.effect, undefined, unit);
  }
}

function startTurn(state: GameState): void {
  const player = state.players[state.active];
  const ground = land(player.landId);
  const landEffect =
    ground.effect && Math.ceil(state.turn / 2) >= (ground.fromTurn ?? 1) && player.maxMana < MAX_MANA && nextRandom(state) * 100 < (ground.chance ?? 0)
      ? ground.effect
      : null;
  if (!landEffect) player.maxMana = Math.min(MAX_MANA, player.maxMana + 1);
  player.mana = Math.max(0, player.maxMana - reserved(player));
  state.attacked = false;
  state.unitDied = false;
  for (const side of state.players) {
    side.passiveUsed = false;
    const ability = hero(side.heroId).ability;
    if (ability.kind !== 'power' || !ability.oncePerGame) side.powerUsed = false;
    side.played = { unit: 0, spell: 0, trap: 0, artifact: 0 };
    side.discount = 0;
  }
  for (const unit of player.board) {
    unit.exhausted = false;
    unit.keywords = unit.keywords.filter((k) => k !== 'ward');
  }
  for (const artifact of player.artifacts) artifact.used = false;
  drawCard(state, state.active);
  if (landEffect) {
    log(state, state.active, `used ${ground.name} instead of gaining mana`);
    note(state, state.active, 'land');
    resolveEffect(state, state.active, landEffect, undefined);
  }
  fire(state, state.active, 'turnStart');
  settle(state);
}

function findUnit(state: GameState, uid: number): { unit: Unit; owner: PlayerId } | null {
  for (const p of [0, 1] as const) {
    const unit = state.players[p].board.find((u) => u.uid === uid);
    if (unit) return { unit, owner: p };
  }
  return null;
}

function newUnit(state: GameState, def: CardDef): Unit {
  const keywords = [...(def.keywords ?? [])];
  return {
    uid: state.nextUid++,
    cardId: def.id,
    attack: def.attack ?? 0,
    health: def.health ?? 1,
    maxHealth: def.health ?? 1,
    tempAttack: 0,
    keywords,
    exhausted: !keywords.includes('haste'),
    stunTurns: 0,
  };
}

/** Puts a new unit of this card on a player's board if there is room. */
function summon(state: GameState, p: PlayerId, cardId: string): Unit | null {
  const player = state.players[p];
  if (player.board.length >= MAX_BOARD) return null;
  const unit = newUnit(state, card(cardId));
  player.board.push(unit);
  return unit;
}

/** Gives a unit a bonus for the rest of the game. */
function growForGood(unit: Unit, { attack, health }: Bonus): void {
  changeUnit(unit, attack, health);
  unit.lasting = { attack: (unit.lasting?.attack ?? 0) + attack, health: (unit.lasting?.health ?? 0) + health };
}

/** Keeps a unit's bonus with its card as it leaves the board. */
function keepBonus(player: PlayerState, unit: Unit, zone: KeptBonus['zone']): void {
  if (unit.lasting) player.lasting = [...(player.lasting ?? []), { cardId: unit.cardId, zone, ...unit.lasting }];
}

/** The bonus of a card in the hand. With fewer bonuses than copies, the copies held longest have them. */
export function handBonus(player: PlayerState, index: number): KeptBonus | undefined {
  const id = player.hand[index];
  const copy = player.hand.slice(0, index).filter((other) => other === id).length;
  return player.lasting?.filter((b) => b.zone === 'hand' && b.cardId === id)[copy];
}

/** The hero's reward for a unit that came back. */
function rewardReturn(state: GameState, p: PlayerId, unit: Unit): void {
  const passive = hero(state.players[p].heroId).ability;
  if (passive.kind !== 'returnBuff') return;
  note(state, p, 'passive', unit.uid);
  growForGood(unit, passive);
  resolveEffect(state, p, { type: 'healHero', amount: passive.heal }, undefined);
}

/** Brings a unit back from its owner's graveyard, where it was at `index`. */
function returnUnit(state: GameState, p: PlayerId, index: number): Unit | null {
  const player = state.players[p];
  if (player.board.length >= MAX_BOARD) return null;
  const unit = summon(state, p, player.graveyard.splice(index, 1)[0]!);
  if (!unit) return null;
  // Of several copies, the one that has grown the most comes back.
  const kept = player.lasting ?? [];
  const best = kept.filter((b) => b.zone === 'graveyard' && b.cardId === unit.cardId).sort((a, b) => b.attack + b.health - a.attack - a.health)[0];
  if (best) {
    player.lasting = kept.filter((b) => b !== best);
    growForGood(unit, best);
  }
  rewardReturn(state, p, unit);
  unit.attack *= card(unit.cardId).onReturn?.timesAttack ?? 1;
  return unit;
}

/** Deals damage to a unit and returns how much got through (none if Armor took it). */
function damageUnit(unit: Unit, amount: number): number {
  if (amount <= 0) return 0;
  if (has(unit, 'armor')) {
    unit.keywords = unit.keywords.filter((k) => k !== 'armor');
    return 0;
  }
  unit.health -= amount;
  return amount;
}

function changeUnit(unit: Unit, attack: number, health: number, keywords: Keyword[] = []): void {
  unit.attack = Math.max(0, unit.attack + attack);
  unit.health += health;
  if (health > 0) unit.maxHealth += health;
  for (const k of keywords) if (!unit.keywords.includes(k)) unit.keywords.push(k);
}

/** Turns a unit into a new one of this card, in the same place on the board. */
function transformUnit(unit: Unit, def: CardDef): void {
  unit.cardId = def.id;
  unit.attack = def.attack ?? 0;
  unit.health = unit.maxHealth = def.health ?? 1;
  unit.tempAttack = 0;
  unit.keywords = [...(def.keywords ?? [])];
  unit.stunTurns = 0;
  delete unit.lasting;
  if (has(unit, 'haste')) unit.exhausted = false;
}

/** After a unit is played: the first of its owner's other units that evolves one this small does so. */
function evolvePlayed(state: GameState, p: PlayerId, unit: Unit): void {
  const player = state.players[p];
  if (!player.board.includes(unit) || unit.health <= 0) return;
  for (const source of player.board) {
    const rule = card(source.cardId).evolves;
    if (!rule || source === unit || source.health <= 0 || unit.health > rule.maxHealth) continue;
    const pool = cardsInColors(player).filter((def) => def.kind === rule.kind);
    const into = pool[Math.floor(nextRandom(state) * pool.length)];
    if (!into) return;
    log(state, p, `had ${card(unit.cardId).name} transform into ${into.name}`);
    transformUnit(unit, into);
    return;
  }
}

function stunUnit(state: GameState, unit: Unit, owner: PlayerId): void {
  // Lasts to the end of the owner's next turn: one turn-end away, or two if it is their turn now.
  unit.stunTurns = Math.max(unit.stunTurns, owner === state.active ? 2 : 1);
}

const trapIndex = (player: PlayerState, when: TrapRule['when']): number =>
  player.traps.findIndex((id) => card(id).trap?.when === when);

/** Springs the first set trap of this player that waits for `when`: it leaves play and its rule is returned. */
function springTrap(state: GameState, owner: PlayerId, when: TrapRule['when']): TrapRule | null {
  const player = state.players[owner];
  const index = trapIndex(player, when);
  if (index < 0) return null;
  const def = card(player.traps.splice(index, 1)[0]!);
  player.tally.sprung += 1;
  // Replaced and not pushed to, since a copy of the match shares it.
  state.sprung = [...state.sprung, { player: owner, cardId: def.id }];
  log(state, owner, `sprang ${def.name}`);
  const passive = hero(player.heroId).ability;
  if (passive.kind === 'trapDraw') {
    note(state, owner, 'passive');
    for (let i = 0; i < passive.amount; i++) drawCard(state, owner);
  }
  return def.trap ?? null;
}

/** Two units deal their attack to each other. Either side's "before a fight" trap springs first. */
function fightUnits(state: GameState, a: Unit, ownerA: PlayerId, b: Unit, ownerB: PlayerId): void {
  for (const [unit, owner] of [
    [a, ownerA],
    [b, ownerB],
  ] as const) {
    const rule = springTrap(state, owner, 'friendlyFight');
    if (rule?.do === 'buff') changeUnit(unit, rule.attack, rule.health, rule.keywords);
  }
  const toB = unitAttack(a);
  const toA = unitAttack(b);
  damageUnit(b, toB);
  damageUnit(a, toA);
}

/** Handles deaths (Relentless, Finale, graveyard, death triggers) until nothing more dies, then decides the match if a hero is down. */
function settle(state: GameState): void {
  for (let pass = 0; pass < 20; pass++) {
    let died = false;
    for (const p of [0, 1] as const) {
      const player = state.players[p];
      for (const unit of player.board.filter((u) => u.health <= 0)) {
        died = true;
        const def = card(unit.cardId);
        if (has(unit, 'relentless')) {
          unit.attack = (def.attack ?? 0) + (unit.lasting?.attack ?? 0);
          unit.health = unit.maxHealth = (def.health ?? 1) + (unit.lasting?.health ?? 0);
          unit.tempAttack = 0;
          unit.keywords = [...(def.keywords ?? []).filter((k) => k !== 'relentless'), 'cantBlock'];
          unit.stunTurns = 0;
          unit.exhausted = true;
          log(state, p, `had ${def.name} return from death`);
          rewardReturn(state, p, unit);
          continue;
        }
        player.board = player.board.filter((u) => u !== unit);
        state.unitDied = true;
        if (!def.token) {
          player.graveyard.push(def.id);
          keepBonus(player, unit, 'graveyard');
        }
        log(state, p, `lost ${def.name}`);
        if (def.finale) resolveEffect(state, p, def.finale, undefined, unit);
        const passive = hero(player.heroId).ability;
        if (passive.kind === 'deathDrain' && !player.passiveUsed) {
          player.passiveUsed = true;
          note(state, p, 'passive', unit.uid);
          resolveEffect(state, p, { type: 'drain', amount: passive.amount }, undefined);
        }
        if (springTrap(state, p, 'friendlyDeath')?.do === 'revive') {
          // A token has no card to come back from the graveyard, so it is made anew.
          const at = def.token ? -1 : player.graveyard.lastIndexOf(def.id);
          if (at >= 0) returnUnit(state, p, at);
          else summon(state, p, def.id);
        }
      }
    }
    if (!died) break;
  }
  const dead0 = state.players[0].health <= 0;
  const dead1 = state.players[1].health <= 0;
  if (dead0 && dead1) state.winner = 'draw';
  else if (dead0) state.winner = 1;
  else if (dead1) state.winner = 0;
  if (state.winner !== null) {
    state.phase = 'main';
    state.combat = null;
    state.draft = null;
  }
}

/** What an effect may be aimed at for this player, or null when it takes no target. Warded enemies are left out. */
export function effectTargets(state: GameState, p: PlayerId, effect: Effect | undefined): Target[] | null {
  if (!effect || !('target' in effect)) return null;
  const enemy = other(p);
  const asTargets = (units: Unit[]): Target[] => units.map((u) => ({ kind: 'unit', uid: u.uid }));
  let theirs = state.players[enemy].board.filter((u) => !has(u, 'ward'));
  if (effect.type === 'destroy') {
    theirs = theirs.filter(
      (u) =>
        (effect.maxAttack === undefined || unitAttack(u) <= effect.maxAttack) &&
        (effect.minAttack === undefined || unitAttack(u) >= effect.minAttack) &&
        (!effect.flying || has(u, 'flying')),
    );
  }
  if (effect.type === 'steal') theirs = theirs.filter((u) => unitAttack(u) <= effect.maxAttack);
  switch (effect.target) {
    case 'enemyArtifact':
      return state.players[enemy].artifacts.map((a) => ({ kind: 'artifact', uid: a.uid }));
    case 'enemy':
      return [{ kind: 'hero', player: enemy }, ...asTargets(theirs)];
    case 'enemyUnit':
      return asTargets(theirs);
    case 'friendlyUnit':
      return asTargets(state.players[p].board);
  }
}

export const sameTarget = (a: Target, b: Target): boolean =>
  a.kind === 'hero' ? b.kind === 'hero' && a.player === b.player : b.kind === a.kind && a.uid === b.uid;

/** Where the cheapest unit sits in the player's hand (the first of equals), or -1 with no unit in hand. */
function cheapestUnitInHand(player: PlayerState): number {
  let best = -1;
  player.hand.forEach((id, i) => {
    const def = card(id);
    if (def.type === 'unit' && (best < 0 || def.cost < card(player.hand[best]!).cost)) best = i;
  });
  return best;
}

/** Where the unit nearest the top of the player's deck is, or -1 with none left. */
const nextUnitInDeck = (player: PlayerState): number => player.deck.findLastIndex((id) => card(id).type === 'unit');

const inMain = (state: GameState): boolean => state.winner === null && state.phase === 'main';

/** Whether a spell's effect would do anything for this player right now. */
function spellUseful(state: GameState, p: PlayerId, effect: Effect | undefined): boolean {
  const player = state.players[p];
  const targets = effectTargets(state, p, effect);
  if (targets !== null && targets.length === 0) return false;
  if (effect?.type === 'fight') return player.board.length > 0;
  if (effect?.type === 'summon' || effect?.type === 'copyUnit' || effect?.type === 'steal') return player.board.length < MAX_BOARD;
  if (effect?.type === 'raise') return player.graveyard.length > 0 && player.board.length < MAX_BOARD;
  if (effect?.type === 'discard') return cheapestUnitInHand(player) >= 0;
  if (effect?.type === 'gainMaxMana') return player.maxMana < MAX_MANA;
  if (effect?.type === 'drawUpgraded') return player.deck.length > 0; // online, a player's own deck is hidden from their screen, so this can't ask for a unit
  if (effect?.type === 'upgradeNext') return player.keptUpgrade === undefined;
  return true;
}

/** The same for an artifact or a power, which frees no place in hand for a drafted card as a played card does. */
const usefulFromPlay = (state: GameState, effect: Effect | undefined): boolean =>
  !(effect?.type === 'draft' && handFull(state.players[state.active])) && spellUseful(state, state.active, effect);

/** Whether the active player can play (or, for a trap, set) this card from hand right now. */
export function canPlay(state: GameState, handIndex: number): boolean {
  if (!inMain(state)) return false;
  const player = state.players[state.active];
  const id = player.hand[handIndex];
  if (id === undefined) return false;
  const def = card(id);
  if (costOf(player, id) > spendable(player)) return false;
  if (def.type === 'unit') return player.board.length < MAX_BOARD;
  if (def.type === 'artifact') return player.artifacts.length < MAX_ARTIFACTS;
  if (def.type === 'trap') return true;
  return spellUseful(state, state.active, def.effect);
}

/** Targets to choose from when playing this card; empty when it is played without one. */
export function playTargets(state: GameState, handIndex: number): Target[] {
  const id = state.players[state.active].hand[handIndex];
  if (id === undefined) return [];
  const def = card(id);
  if (def.type === 'trap' || def.type === 'artifact') return [];
  return effectTargets(state, state.active, def.effect) ?? [];
}

export function canActivate(state: GameState, uid: number): boolean {
  if (!inMain(state)) return false;
  const artifact = state.players[state.active].artifacts.find((a) => a.uid === uid);
  if (!artifact || artifact.used || artifact.charges <= 0) return false;
  return usefulFromPlay(state, card(artifact.cardId).effect);
}

export function activateTargets(state: GameState, uid: number): Target[] {
  const artifact = state.players[state.active].artifacts.find((a) => a.uid === uid);
  if (!artifact) return [];
  return effectTargets(state, state.active, card(artifact.cardId).effect) ?? [];
}

/** Whether the active player can use their hero's power right now. */
export function canUsePower(state: GameState): boolean {
  if (!inMain(state)) return false;
  const player = state.players[state.active];
  const ability = hero(player.heroId).ability;
  if (ability.kind !== 'power' || player.powerUsed || ability.cost > spendable(player)) return false;
  return usefulFromPlay(state, ability.effect);
}

export function powerTargets(state: GameState): Target[] {
  const ability = hero(state.players[state.active].heroId).ability;
  return ability.kind === 'power' ? (effectTargets(state, state.active, ability.effect) ?? []) : [];
}

/** Whether this unit of the active player can be sent to attack now. There is one attack a turn. */
export function canAttack(state: GameState, unit: Unit): boolean {
  return (
    inMain(state) &&
    !state.attacked &&
    !unit.exhausted &&
    unit.stunTurns === 0 &&
    !has(unit, 'cantAttack') &&
    unitAttack(unit) > 0
  );
}

export function canBlock(blocker: Unit, attacker: Unit): boolean {
  if (blocker.stunTurns > 0 || has(blocker, 'cantBlock')) return false;
  if (has(attacker, 'sneak')) return false;
  if (has(attacker, 'flying') && !has(blocker, 'flying') && !has(blocker, 'reach')) return false;
  return true;
}

/** While blocking: the defender's units that may block this attacker. */
export function blockersFor(state: GameState, attackerUid: number): Unit[] {
  if (state.phase !== 'block' || !state.combat?.attackers.includes(attackerUid)) return [];
  const attacker = state.players[state.active].board.find((u) => u.uid === attackerUid);
  if (!attacker) return [];
  return state.players[other(state.active)].board.filter((b) => canBlock(b, attacker));
}

/** The unit with the most attack; the later one wins a tie. */
const strongest = (units: Unit[]): Unit | undefined =>
  units.reduce<Unit | undefined>((best, u) => (!best || unitAttack(u) >= unitAttack(best) ? u : best), undefined);

/** Stops the match for the player to pick one of three upgrades in their hero's colors for this unit, for this card in their hand, or to keep for the next unit they play. */
function draftUpgrade(state: GameState, p: PlayerId, unit: Unit | null, cardId?: string): void {
  const colors = colorsOf(hero(state.players[p].heroId));
  const pool = Object.values(UPGRADES)
    .filter((def) => colors.includes(def.faction))
    .map((def) => def.id);
  shuffle(state, pool);
  if (pool.length === 0) return;
  state.draft = { kind: 'upgrade', options: pool.slice(0, DRAFT_OPTIONS), unit: unit?.uid ?? null, ...(cardId === undefined ? {} : { cardId }) };
  state.phase = 'draft';
}

function giveUpgrade(state: GameState, p: PlayerId, unit: Unit, def: UpgradeDef): void {
  changeUnit(unit, def.attack, def.health, def.keywords);
  log(state, p, `gave ${card(unit.cardId).name} ${def.name}`);
}

/** `self` is the unit whose Debut, Attack or Finale this is, when there is one. */
function resolveEffect(state: GameState, p: PlayerId, effect: Effect, target: Target | undefined, self?: Unit): void {
  const player = state.players[p];
  const foe = other(p);
  const foeSide = state.players[foe];
  const targetUnit = target?.kind === 'unit' ? findUnit(state, target.uid) : null;
  switch (effect.type) {
    case 'damage':
      if (target?.kind === 'hero') state.players[target.player].health -= effect.amount;
      else if (targetUnit) damageUnit(targetUnit.unit, effect.amount);
      if (effect.splash) {
        if (target?.kind !== 'hero') foeSide.health -= effect.splash;
        for (const unit of foeSide.board) if (unit !== targetUnit?.unit) damageUnit(unit, effect.splash);
      }
      return;
    case 'damageHero':
      foeSide.health -= effect.amount;
      return;
    case 'damageUnits':
      for (const unit of foeSide.board) damageUnit(unit, effect.amount);
      return;
    case 'drain':
      foeSide.health -= effect.amount;
      player.health += effect.amount;
      return;
    case 'buff':
      if (targetUnit) changeUnit(targetUnit.unit, effect.attack, effect.health, effect.keywords);
      return;
    case 'setAttack':
      if (targetUnit) {
        targetUnit.unit.attack = effect.attack;
        targetUnit.unit.tempAttack = 0;
      }
      return;
    case 'weakenUnits':
      for (const unit of foeSide.board) changeUnit(unit, -effect.attack, 0);
      return;
    case 'buffSelf':
      if (self && player.board.includes(self)) changeUnit(self, effect.attack, effect.health);
      return;
    case 'buffAll':
      for (const unit of player.board) if (unit !== self) changeUnit(unit, effect.attack, effect.health, effect.keywords);
      return;
    case 'rally':
      for (const unit of player.board) unit.tempAttack += effect.attack;
      return;
    case 'gainMaxMana': {
      const gained = Math.min(MAX_MANA - player.maxMana, effect.amount);
      player.maxMana += gained;
      const passive = hero(player.heroId).ability;
      if (passive.kind === 'manaHeal' && gained > 0) {
        note(state, p, 'passive');
        resolveEffect(state, p, { type: 'healHero', amount: gained * passive.amount }, undefined);
      }
      for (let i = 0; i < gained; i++) fire(state, p, 'mana');
      return;
    }
    case 'spendAll': {
      const spent = spendable(player);
      pay(player, spent);
      if (self) changeUnit(self, effect.attack * spent, effect.health * spent);
      return;
    }
    case 'tempMana':
      player.mana += effect.amount;
      return;
    case 'discountNext':
      player.discount += effect.amount;
      return;
    case 'draw':
      for (let i = 0; i < effect.amount; i++) drawCard(state, p);
      return;
    case 'healHero':
      player.health = Math.max(player.health, Math.min(player.maxHealth, player.health + effect.amount));
      return;
    case 'stun':
      if (targetUnit) stunUnit(state, targetUnit.unit, targetUnit.owner);
      return;
    case 'bounce': {
      if (!targetUnit) return;
      const owner = state.players[targetUnit.owner];
      owner.board = owner.board.filter((u) => u !== targetUnit.unit);
      const def = card(targetUnit.unit.cardId);
      if (def.token) return;
      if (!handFull(owner)) {
        owner.hand.push(def.id);
        keepBonus(owner, targetUnit.unit, 'hand');
      } else log(state, targetUnit.owner, `had a full hand and lost ${def.name}`);
      return;
    }
    case 'mill': {
      const gone = foeSide.deck.splice(-effect.amount, effect.amount);
      if (gone.length > 0) log(state, foe, `had ${gone.length} ${gone.length === 1 ? 'card' : 'cards'} milled`);
      return;
    }
    case 'destroy':
      if (targetUnit) targetUnit.unit.health = 0;
      return;
    case 'fight': {
      const fighter = self && player.board.includes(self) ? self : strongest(player.board);
      if (fighter && targetUnit) fightUnits(state, fighter, p, targetUnit.unit, targetUnit.owner);
      return;
    }
    case 'summon':
      for (let i = 0; i < effect.count; i++) summon(state, p, effect.cardId);
      return;
    case 'addCard':
      for (let i = 0; i < effect.count; i++) if (!handFull(player)) player.hand.push(effect.cardId);
      return;
    case 'raise': {
      if (player.board.length >= MAX_BOARD) return;
      let best = -1;
      // A unit is in the graveyard before its Finale happens, as the last of its copies there.
      const own = effect.other && self ? player.graveyard.lastIndexOf(self.cardId) : -1;
      player.graveyard.forEach((id, i) => {
        if (i === own) return;
        if (best < 0 || card(id).cost >= card(player.graveyard[best]!).cost) best = i;
      });
      if (best < 0) return;
      const id = player.graveyard[best]!;
      returnUnit(state, p, best);
      log(state, p, `raised ${card(id).name} from the graveyard`);
      return;
    }
    case 'draft': {
      const pool = draftPool(player, effect);
      shuffle(state, pool);
      if (pool.length === 0) return;
      state.draft = { kind: 'card', options: pool.slice(0, DRAFT_OPTIONS) };
      state.phase = 'draft';
      return;
    }
    case 'upgrade':
      if (targetUnit) draftUpgrade(state, p, targetUnit.unit);
      return;
    case 'upgradeSelf':
      if (self && player.board.includes(self)) draftUpgrade(state, p, self);
      return;
    case 'upgradeNext':
      if (player.keptUpgrade === undefined) draftUpgrade(state, p, null);
      return;
    case 'drawUpgraded': {
      const index = nextUnitInDeck(player);
      if (handFull(player)) return;
      if (index < 0) {
        log(state, p, 'had no units left to draw');
        return;
      }
      const id = player.deck.splice(index, 1)[0]!;
      player.hand.push(id);
      log(state, p, 'drew a unit');
      fire(state, p, 'draw');
      draftUpgrade(state, p, null, id);
      return;
    }
    case 'breakArtifact': {
      if (target?.kind !== 'artifact') return;
      const broken = foeSide.artifacts.find((a) => a.uid === target.uid);
      if (!broken) return;
      broken.charges = effect.charges === undefined ? 0 : Math.max(0, broken.charges - effect.charges);
      foeSide.artifacts = foeSide.artifacts.filter((a) => a.charges > 0);
      if (broken.charges === 0) log(state, foe, `lost ${card(broken.cardId).name}`);
      return;
    }
    case 'destroyAll':
      for (const unit of [...player.board, ...foeSide.board]) if (unitAttack(unit) >= effect.minAttack) unit.health = 0;
      return;
    case 'changeAll':
      for (const unit of [...player.board, ...foeSide.board]) changeUnit(unit, effect.attack, effect.health);
      return;
    case 'copyUnit':
      if (targetUnit) summon(state, p, targetUnit.unit.cardId);
      return;
    case 'steal': {
      if (!targetUnit || player.board.length >= MAX_BOARD) return;
      const from = state.players[targetUnit.owner];
      from.board = from.board.filter((u) => u !== targetUnit.unit);
      targetUnit.unit.exhausted = !has(targetUnit.unit, 'haste');
      player.board.push(targetUnit.unit);
      return;
    }
    case 'addRandom': {
      const pool = cardsInColors(player).filter((def) => def.kind === effect.kind);
      const def = pool[Math.floor(nextRandom(state) * pool.length)];
      if (def && !handFull(player)) player.hand.push(def.id);
      return;
    }
    case 'ifUnitDied':
      if (state.unitDied) resolveEffect(state, p, effect.then, undefined, self);
      return;
    case 'transform':
      if (targetUnit) transformUnit(targetUnit.unit, card(effect.cardId));
      return;
    case 'sacrifice':
      if (!targetUnit) return;
      targetUnit.unit.health = 0;
      // Relentless would bring it straight back; a sacrifice still pays off.
      settle(state);
      resolveEffect(state, p, effect.then, undefined, self);
      return;
    case 'discard': {
      const index = cheapestUnitInHand(player);
      if (index < 0) return;
      const bonus = handBonus(player, index);
      // An upgrade doesn't outlast a unit's death, so it doesn't outlast this either.
      if (bonus?.upgrade !== undefined) player.lasting = player.lasting!.filter((b) => b !== bonus);
      else if (bonus) player.lasting = player.lasting!.map((b) => (b === bonus ? { ...b, zone: 'graveyard' } : b));
      const id = player.hand.splice(index, 1)[0]!;
      player.graveyard.push(id);
      log(state, p, `discarded ${card(id).name}`);
      resolveEffect(state, p, effect.then, undefined, self);
      return;
    }
  }
}

/** Checks a chosen target against what the effect allows; returns the target to resolve with. */
function checkTarget(allowed: Target[] | null, target: Target | undefined, what: string): Target | undefined {
  if (allowed === null || allowed.length === 0) return undefined;
  if (!target || !allowed.some((t) => sameTarget(t, target))) throw new Error(`${what} needs a valid target`);
  return target;
}

function targetName(state: GameState, target: Target | undefined): string {
  if (!target) return '';
  if (target.kind === 'hero') return ` on ${hero(state.players[target.player].heroId).name}`;
  if (target.kind === 'artifact') {
    const artifact = state.players.flatMap((side) => side.artifacts).find((a) => a.uid === target.uid);
    return artifact ? ` on ${card(artifact.cardId).name}` : '';
  }
  const found = findUnit(state, target.uid);
  return found ? ` on ${card(found.unit.cardId).name}` : '';
}

function unique(ids: number[]): boolean {
  return new Set(ids).size === ids.length;
}

/** Fights the declared attack with these blocks, then returns to the attacker's main phase. */
function resolveCombat(state: GameState, blocks: Block[]): void {
  const attackerSide = state.players[state.active];
  const defender = other(state.active);
  const defenderSide = state.players[defender];
  for (const uid of state.combat?.attackers ?? []) {
    const attacker = attackerSide.board.find((u) => u.uid === uid);
    if (!attacker) continue;
    const block = blocks.find((b) => b.attacker === uid);
    const blocker = block && defenderSide.board.find((u) => u.uid === block.blocker);
    let dealt: number;
    if (blocker) {
      for (const [unit, owner] of [
        [blocker, defender],
        [attacker, state.active],
      ] as const) {
        const rule = springTrap(state, owner, 'friendlyFight');
        if (rule?.do === 'buff') changeUnit(unit, rule.attack, rule.health, rule.keywords);
      }
      const power = unitAttack(attacker);
      const healthBefore = blocker.health;
      dealt = damageUnit(blocker, power);
      const back = damageUnit(attacker, unitAttack(blocker));
      if (has(blocker, 'drain')) defenderSide.health += back;
      if (dealt > 0 && has(attacker, 'trample') && power > healthBefore) defenderSide.health -= power - healthBefore;
    } else {
      dealt = unitAttack(attacker);
      defenderSide.health -= dealt;
    }
    if (has(attacker, 'drain')) attackerSide.health += dealt;
    attacker.keywords = attacker.keywords.filter((k) => k !== 'sneak');
    state.fights.push({ attacker: uid, blocker: blocker?.uid ?? null, health: [state.players[0].health, state.players[1].health] });
  }
  state.phase = 'main';
  state.combat = null;
  settle(state);
}

/** Applies one action for the player who must act (see decider), changing the state in place. Throws if it isn't legal. */
export function applyAction(state: GameState, action: Action): GameState {
  if (state.winner !== null) throw new Error('The match is over');
  state.fights = [];
  state.sprung = [];
  state.fired = [];

  if (action.type === 'mulligan') {
    if (state.phase !== 'mulligan') throw new Error('The opening hands are settled');
    const p = decider(state);
    const player = state.players[p];
    const indexes = [...new Set(action.replace)].sort((a, b) => b - a);
    if (indexes.some((i) => !Number.isInteger(i) || i < 0 || i >= player.hand.length)) throw new Error('No such card in hand');
    for (const i of indexes) player.deck.push(player.hand.splice(i, 1)[0]!);
    if (indexes.length > 0) {
      shuffle(state, player.deck);
      for (let i = 0; i < indexes.length; i++) drawCard(state, p);
      log(state, p, `replaced ${indexes.length} ${indexes.length === 1 ? 'card' : 'cards'}`);
    }
    state.mulliganed[p] = true;
    if (state.mulliganed[0] && state.mulliganed[1]) {
      state.phase = 'main';
      for (const side of [0, 1] as const) {
        const ability = hero(state.players[side].heroId).ability;
        if (ability.kind !== 'opening') continue;
        log(state, side, `opened with ${ability.name}`);
        note(state, side, 'passive');
        resolveEffect(state, side, ability.effect, undefined);
      }
      settle(state);
      if (state.winner !== null) return state;
      startTurn(state);
    }
    return state;
  }

  if (action.type === 'block') {
    if (state.phase !== 'block' || !state.combat) throw new Error('There is no attack to block');
    const blockers = action.blocks.map((b) => b.blocker);
    const blocked = action.blocks.map((b) => b.attacker);
    if (!unique(blockers) || !unique(blocked)) throw new Error('Each unit blocks, and is blocked by, one unit');
    for (const block of action.blocks) {
      if (!blockersFor(state, block.attacker).some((u) => u.uid === block.blocker)) throw new Error('That block is not allowed');
    }
    if (action.blocks.length > 0) {
      const names = action.blocks.map((b) => {
        const blocker = findUnit(state, b.blocker)!.unit;
        const attacker = findUnit(state, b.attacker)!.unit;
        return `${card(attacker.cardId).name} with ${card(blocker.cardId).name}`;
      });
      log(state, other(state.active), `blocked ${names.join(', ')}`);
    } else log(state, other(state.active), 'did not block');
    resolveCombat(state, action.blocks);
    return state;
  }

  if (action.type === 'draft') {
    const draft = state.phase === 'draft' ? state.draft : null;
    const id = draft?.options[action.index];
    if (!draft || id === undefined) throw new Error('No such choice to draft');
    state.draft = null;
    state.phase = 'main';
    if (draft.kind === 'upgrade') {
      const def = upgrade(id);
      if (draft.cardId !== undefined) {
        const { attack, health, keywords } = def;
        const drafter = state.players[state.active];
        drafter.lasting = [...(drafter.lasting ?? []), { cardId: draft.cardId, zone: 'hand', upgrade: id, attack, health, ...(keywords ? { keywords } : {}) }];
        // The opponent can't know which unit it is until it is played.
        log(state, state.active, 'gave it an upgrade');
        fire(state, state.active, 'upgrade');
        return state;
      }
      if (draft.unit === null) {
        state.players[state.active].keptUpgrade = id;
        log(state, state.active, `kept ${def.name} for the next unit`);
        return state;
      }
      // The unit may be gone by now: a trap can spring on it as it is played.
      const found = findUnit(state, draft.unit);
      if (!found) return state;
      giveUpgrade(state, state.active, found.unit, def);
      fire(state, state.active, 'upgrade');
      return state;
    }
    state.players[state.active].hand.push(id);
    // The opponent sees that a card was drafted, not which.
    log(state, state.active, 'drafted a card');
    return state;
  }

  if (state.phase !== 'main') throw new Error('That cannot be done now');
  const p = state.active;
  const player = state.players[p];
  const foe = other(p);
  const foeSide = state.players[foe];

  switch (action.type) {
    case 'play': {
      if (!canPlay(state, action.handIndex)) throw new Error('That card cannot be played');
      const def = card(player.hand[action.handIndex]!);
      const targeted = def.type === 'unit' || def.type === 'spell' ? effectTargets(state, p, def.effect) : null;
      const target = checkTarget(targeted, action.target, def.name);
      const combo = completesCombo(player, def);
      pay(player, costOf(player, def.id));
      const bonus = handBonus(player, action.handIndex);
      player.hand.splice(action.handIndex, 1);
      if (def.type !== 'trap') player.discount = 0;
      player.played[def.type] += 1;
      player.tally[def.type] += 1;
      const comboPayoff = (): void => {
        const passive = hero(player.heroId).ability;
        if (!combo || passive.kind !== 'combo') return;
        note(state, p, 'passive');
        if (passive.effect) resolveEffect(state, p, passive.effect, undefined);
      };

      if (def.type === 'unit') {
        log(state, p, `played ${def.name}${targetName(state, target)}`);
        comboPayoff();
        const unit = newUnit(state, def);
        player.board.push(unit);
        if (bonus) {
          player.lasting = player.lasting!.filter((b) => b !== bonus);
          // It got this one while in the hand, so nothing answers it again.
          if (bonus.upgrade !== undefined) giveUpgrade(state, p, unit, upgrade(bonus.upgrade));
          else growForGood(unit, bonus);
        }
        // Before the Debut, so a unit that fights as it arrives fights with it.
        if (player.keptUpgrade !== undefined) {
          giveUpgrade(state, p, unit, upgrade(player.keptUpgrade));
          delete player.keptUpgrade;
          fire(state, p, 'upgrade');
        }
        if (def.effect) resolveEffect(state, p, def.effect, target, unit);
        if (def.extra) resolveEffect(state, p, def.extra, undefined, unit);
        evolvePlayed(state, p, unit);
        if (player.board.includes(unit) && unit.health > 0 && trapIndex(foeSide, 'enemyUnit') >= 0) {
          const rule = springTrap(state, foe, 'enemyUnit');
          if (rule?.do === 'stun') stunUnit(state, unit, p);
          if (rule?.do === 'weaken') changeUnit(unit, rule.attack, rule.health);
        }
        fire(state, p, 'unit', unit);
        break;
      }

      // A trap being set is secret unless it is countered.
      if (def.type !== 'trap') log(state, p, `played ${def.name}${targetName(state, target)}`);
      comboPayoff();
      if (springTrap(state, foe, 'enemyCard')?.do === 'counter') {
        log(state, foe, `countered ${def.name}`);
        break;
      }
      if (def.type === 'trap') {
        player.traps.push(def.id);
        log(state, p, `set ${def.name}`, true);
      } else if (def.type === 'artifact') {
        player.artifacts.push({ uid: state.nextUid++, cardId: def.id, charges: def.charges ?? 1, used: false });
      } else {
        if (def.effect) resolveEffect(state, p, def.effect, target);
        if (def.extra) resolveEffect(state, p, def.extra, undefined);
        fire(state, p, 'spell');
      }
      break;
    }

    case 'disarm': {
      const id = player.traps[action.trapIndex];
      if (id === undefined) throw new Error('No such trap');
      player.traps.splice(action.trapIndex, 1);
      player.hand.push(id);
      player.mana = Math.min(player.maxMana, player.mana + card(id).cost);
      log(state, p, `disarmed ${card(id).name}`, true);
      break;
    }

    case 'activate': {
      if (!canActivate(state, action.artifact)) throw new Error('That artifact cannot be used');
      const artifact = player.artifacts.find((a) => a.uid === action.artifact)!;
      const def = card(artifact.cardId);
      const target = checkTarget(effectTargets(state, p, def.effect), action.target, def.name);
      log(state, p, `used ${def.name}${targetName(state, target)}`);
      artifact.charges -= 1;
      artifact.used = true;
      player.tally.uses += 1;
      if (def.effect) resolveEffect(state, p, def.effect, target);
      if (def.extra) resolveEffect(state, p, def.extra, undefined);
      player.artifacts = player.artifacts.filter((a) => a.charges > 0);
      break;
    }

    case 'power': {
      if (!canUsePower(state)) throw new Error('The power cannot be used');
      const ability = hero(player.heroId).ability;
      if (ability.kind !== 'power') break;
      const target = checkTarget(effectTargets(state, p, ability.effect), action.target, ability.name);
      pay(player, ability.cost);
      player.powerUsed = true;
      log(state, p, `used ${ability.name}${targetName(state, target)}`);
      resolveEffect(state, p, ability.effect, target);
      break;
    }

    case 'attack': {
      const units = action.attackers.map((uid) => player.board.find((u) => u.uid === uid));
      if (units.length === 0 || !unique(action.attackers) || units.some((u) => !u || !canAttack(state, u))) {
        throw new Error('That attack is not allowed');
      }
      const attackers = units as Unit[];
      state.attacked = true;
      for (const unit of attackers) unit.exhausted = true;
      log(state, p, `attacked with ${attackers.map((u) => card(u.cardId).name).join(', ')}`);

      for (const unit of attackers) {
        const trigger = card(unit.cardId).onAttack;
        if (trigger) resolveEffect(state, p, trigger, undefined, unit);
      }
      const passive = hero(player.heroId).ability;
      if (passive.kind === 'wideAttack' && attackers.length >= passive.units) {
        note(state, p, 'passive');
        for (const unit of attackers) unit.tempAttack += passive.attack;
      }

      const rule = springTrap(state, foe, 'enemyAttack');
      if (rule?.do === 'damageAttackers') for (const unit of attackers) damageUnit(unit, rule.amount);
      if (rule?.do === 'destroyStrongest') {
        const victim = strongest(attackers);
        if (victim) victim.health = 0;
      }
      if (rule?.do === 'summon') summon(state, foe, rule.cardId);
      settle(state);
      if (state.winner !== null) return state;

      const standing = attackers.filter((u) => player.board.includes(u));
      if (standing.length === 0) break;
      state.combat = { attackers: standing.map((u) => u.uid) };
      // Only ask the defender when something of theirs is able to block.
      if (standing.some((a) => foeSide.board.some((b) => canBlock(b, a)))) state.phase = 'block';
      else resolveCombat(state, []);
      return state;
    }

    case 'end': {
      fire(state, p, 'turnEnd');
      settle(state);
      if (state.winner !== null) return state;
      const passive = hero(player.heroId).ability;
      if (passive.kind === 'attackBurn' && state.attacked) {
        note(state, p, 'passive');
        foeSide.health -= passive.amount;
      }
      for (const unit of player.board) {
        unit.tempAttack = 0;
        if (unit.stunTurns > 0) unit.stunTurns -= 1;
      }
      const rule = springTrap(state, foe, 'enemyTurnEnd');
      if (rule?.do === 'summon') summon(state, foe, rule.cardId);
      settle(state);
      if (state.winner !== null) return state;
      state.active = foe;
      state.turn += 1;
      startTurn(state);
      return state;
    }
  }

  settle(state);
  return state;
}

/**
 * The active player's main-phase choices other than attacking and disarming: cards, artifacts,
 * and "end turn" last. While drafting, the cards to pick from. Empty in the other phases.
 */
export function legalActions(state: GameState): Action[] {
  if (state.phase === 'draft' && state.draft) return state.draft.options.map((_, index) => ({ type: 'draft', index }));
  if (!inMain(state)) return [];
  const actions: Action[] = [];
  const player = state.players[state.active];

  const seen = new Set<string>();
  player.hand.forEach((id, handIndex) => {
    // Two copies of a card in hand are the same choice.
    if (seen.has(id) || !canPlay(state, handIndex)) return;
    seen.add(id);
    const targets = playTargets(state, handIndex);
    if (targets.length === 0) actions.push({ type: 'play', handIndex });
    else for (const target of targets) actions.push({ type: 'play', handIndex, target });
  });

  for (const artifact of player.artifacts) {
    if (!canActivate(state, artifact.uid)) continue;
    const targets = activateTargets(state, artifact.uid);
    if (targets.length === 0) actions.push({ type: 'activate', artifact: artifact.uid });
    else for (const target of targets) actions.push({ type: 'activate', artifact: artifact.uid, target });
  }

  if (canUsePower(state)) {
    const targets = powerTargets(state);
    if (targets.length === 0) actions.push({ type: 'power' });
    else for (const target of targets) actions.push({ type: 'power', target });
  }

  actions.push({ type: 'end' });
  return actions;
}
