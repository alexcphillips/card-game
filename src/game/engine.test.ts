import { describe, expect, it } from 'vitest';
import { abilityBreaks, colorBreaks, colorsOf, copyLimit, deckBreaks, maxUnitCost, MECHANIC_COLORS, statBudget } from './colors';
import { CARDS, DECKS, HEROES, card, cardTerms, deckTerms, effectsText, hero, abilityText, splitTerms, termsIn } from './content';
import { handBonus, applyAction, blockersFor, canAttack, canPlay, canUsePower, costOf, createGame, DRAFT_OPTIONS, MAX_HAND, legalActions, powerTargets, decider, effectTargets, MAX_MANA, spendable } from './engine';
import {
  CHEST_SHARDS,
  CRAFT_COST,
  DUPLICATE_SHARDS,
  MATCH_GOLD,
  PACK_PRICE,
  PACK_SIZE,
  PROFILE_VERSION,
  RARITIES,
  STARTER_DECKS,
  STARTING_GOLD,
  WINS_PER_CHEST,
  canBuyPack,
  canCraft,
  collectible,
  collectionProgress,
  craftCard,
  craftCost,
  newProfile,
  openChest,
  openPack,
  ownedCount,
  ownsDeck,
  parseProfile,
  payMatch,
  serializeProfile, canUnlock, freeHeroes, heroUnlocked, unlockHero } from './collection';
import type { Profile } from './collection';
import { SAVED_DECKS_VERSION, changeCount, deckSize, legalCards, newDeck, parseSavedDecks, serializeSavedDecks } from './saved-decks';
import type { GameState, PlayerId, Unit } from './types';

const DECK_SIZE = 30;

const collectionCopies = (profile: Profile): number => Object.values(profile.owned).reduce((n, count) => n + count, 0);

/** A match past the opening-hand redraws, with nobody replacing a card. */
function newGame(decks: [string, string] = ['red-rush', 'green-growth'], seed = 1): GameState {
  const state = createGame(decks, seed);
  applyAction(state, { type: 'mulligan', replace: [] });
  applyAction(state, { type: 'mulligan', replace: [] });
  return state;
}

const foeOf = (state: GameState): PlayerId => (state.active === 0 ? 1 : 0);

function addUnit(state: GameState, owner: PlayerId, cardId: string, exhausted = false): Unit {
  const def = card(cardId);
  const unit: Unit = {
    uid: state.nextUid++,
    cardId,
    attack: def.attack!,
    health: def.health!,
    maxHealth: def.health!,
    tempAttack: 0,
    keywords: [...(def.keywords ?? [])],
    exhausted,
    stunTurns: 0,
  };
  state.players[owner].board.push(unit);
  return unit;
}

/** Plays a card the active player is handed, with the mana for it, at a unit or a hero if it takes a target. */
function play(state: GameState, cardId: string, target?: Unit | { hero: PlayerId }): void {
  const player = state.players[state.active];
  player.hand = [cardId];
  player.mana = MAX_MANA;
  applyAction(state, {
    type: 'play',
    handIndex: 0,
    target: !target ? undefined : 'hero' in target ? { kind: 'hero', player: target.hero } : { kind: 'unit', uid: target.uid },
  });
}

/** Attacks with the units, then makes the given blocks if the defender is asked. */
function fight(state: GameState, attackers: Unit[], blocks: [Unit, Unit][] = []): void {
  applyAction(state, { type: 'attack', attackers: attackers.map((u) => u.uid) });
  if (state.phase === 'block') {
    applyAction(state, { type: 'block', blocks: blocks.map(([blocker, attacker]) => ({ blocker: blocker.uid, attacker: attacker.uid })) });
  }
}

describe('content', () => {
  it("every deck holds 30 cards of its hero's color, two copies at most, and no tokens", () => {
    for (const d of Object.values(DECKS)) expect(deckBreaks(hero(d.heroId), d.cards, card), d.id).toEqual([]);
  });

  it('gives each hero three signature cards of its color, held to the usual two copies', () => {
    const signatures = Object.values(CARDS).filter((def) => def.signature);
    for (const h of Object.values(HEROES)) {
      expect(signatures.filter((def) => def.signature === h.id).length, h.id).toBe(3);
    }
    for (const def of signatures) expect(colorsOf(hero(def.signature!)), def.id).toEqual(colorsOf(def));
    const breaks = (count: number) => deckBreaks(hero('beatrice'), [{ id: 'kindling-hound', count }], card);
    expect(breaks(2).some((b) => b.includes('copies'))).toBe(false);
    expect(breaks(3)).toContain('kindling-hound has 3 copies, over 2');
    expect(deckBreaks(hero('sylvie'), [{ id: 'kindling-hound', count: 1 }], card)).toContain('kindling-hound is not green');
    expect(deckTerms(card('cinderkin')).map((t) => t.rule).join()).toContain('A card of Beatrice.');
  });

  it('finds every term in a rules text, each with its own meaning', () => {
    const names = (text: string) => termsIn(text).map((t) => t.name);
    expect(names("Give an enemy unit Can't Attack and Can't Block.")).toEqual(["Can't Attack", "Can't Block"]);
    expect(names('Drain. Attack: Drain 2 from the enemy hero.')).toEqual(['Drain', 'Attack']);
    expect(termsIn('Drain 2 from the enemy hero.')[0]!.rule).not.toBe(termsIn('Drain')[0]!.rule);
    expect(names('Debut: Draft an upgrade for this unit.')).toEqual(['Debut', 'Draft an upgrade']);
    expect(names('Set the attack of an enemy unit to 1.')).toEqual([]);
    // A term is always written with a capital, so none is missed and none looks like a plain word.
    const texts = [...Object.values(CARDS).map((def) => effectsText(def)), ...Object.values(HEROES).map((h) => abilityText(h.ability))];
    for (const text of texts) {
      expect(text).not.toMatch(/\b(stun|stunned|drain|mill|draft|transform|fights|counter)\b/);
      expect(splitTerms(text).map((part) => part.text).join('')).toBe(text);
    }
  });

  it('every card has what its type needs, and text that reads', () => {
    for (const def of Object.values(CARDS)) {
      if (def.type === 'unit') expect(def.attack !== undefined && def.health !== undefined, def.id).toBe(true);
      else if (def.type === 'trap') expect(def.trap, def.id).toBeDefined();
      else expect(def.effect, def.id).toBeDefined();
      if (def.type === 'artifact') expect(def.charges, def.id).toBeGreaterThan(0);
      for (const untargeted of [def.extra, def.onAttack, def.finale]) {
        if (untargeted) expect('target' in untargeted, def.id).toBe(false);
      }
      expect(effectsText(def) + JSON.stringify(cardTerms(def)), def.id).not.toContain('undefined');
      if (def.type !== 'unit') expect(effectsText(def), def.id).not.toBe('');
    }
    for (const h of Object.values(HEROES)) {
      expect(abilityText(h.ability)).not.toContain('undefined');
      expect(abilityBreaks(h), `${h.id}'s passive uses a mechanic ${h.faction} is not allowed`).toEqual([]);
    }
  });

  it('every card keeps to its color (docs/design.md)', () => {
    for (const def of Object.values(CARDS)) {
      expect(colorBreaks(def), `${def.id} uses a mechanic ${def.faction} is not allowed`).toEqual([]);
      if (def.type !== 'unit') continue;
      expect(def.cost, `${def.id} costs more than ${def.faction} units may`).toBeLessThanOrEqual(maxUnitCost(def));
      expect(def.attack! + def.health!, `${def.id} is over the stat budget`).toBeLessThanOrEqual(statBudget(def.cost));
    }
  });

  it('no card is simply worse than another its decks could hold', () => {
    const TEXT = ['effect', 'extra', 'onAttack', 'finale', 'trigger', 'evolves', 'onReturn', 'trap'] as const;
    /** The same text with numbers at least as good. Only amounts are compared; anything else must be equal. */
    const covers = (a: unknown, b: unknown, key = ''): boolean => {
      if (typeof a === 'number' && typeof b === 'number') return key === 'amount' || key === 'count' ? a >= b : a === b;
      if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b;
      const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
      return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => covers(x[k], y[k], k));
    };
    const cards = Object.values(CARDS).filter((def) => !def.token);
    const beaten = cards.flatMap((worse) =>
      cards
        .filter(
          (better) =>
            better !== worse &&
            better.type === worse.type &&
            better.cost <= worse.cost &&
            // Whoever can play the one can play the other. A hero's own card may be better than what everyone has.
            colorsOf(better).every((c) => colorsOf(worse).includes(c)) &&
            (!better.signature || better.signature === worse.signature) &&
            (better.attack ?? 0) >= (worse.attack ?? 0) &&
            (better.health ?? 0) >= (worse.health ?? 0) &&
            (better.charges ?? 0) >= (worse.charges ?? 0) &&
            (worse.keywords ?? []).every((k) => better.keywords?.includes(k)) &&
            TEXT.every((k) => worse[k] === undefined || covers(better[k], worse[k])),
        )
        .map((better) => `${worse.id} is beaten by ${better.id}`),
    );
    expect(beaten).toEqual([]);
  });

  it('a two-color hero takes cards of either color, and a two-color card needs a hero with both', () => {
    const one = (id: string) => [{ id, count: 1 }];
    const colorBreak = (heroId: string, id: string) => deckBreaks(hero(heroId), one(id), card).filter((b) => !b.startsWith('has '));
    expect(colorBreak('pyre-reaver', 'spark')).toEqual([]);
    expect(colorBreak('pyre-reaver', 'grave-rat')).toEqual([]);
    expect(colorBreak('pyre-reaver', 'cinder-leech')).toEqual([]);
    expect(colorBreak('pyre-reaver', 'tide-sprite')).toEqual(['tide-sprite is not red or black']);
    expect(colorBreak('beatrice', 'cinder-leech')).toEqual(['cinder-leech needs a hero that is also black']);
    expect(colorBreak('grave-warden', 'cinder-leech')).toEqual(['cinder-leech needs a hero that is also red']);
    expect(colorBreak('orchard-warden', 'cinder-leech')).toEqual(['cinder-leech is not green or white']);
  });

  it('a two-color card may use what either of its colors may, and uses something from each', () => {
    const twoColor = Object.values(CARDS).filter((def) => def.secondFaction);
    expect(twoColor.length).toBeGreaterThan(0);
    for (const def of twoColor) {
      expect(def.secondFaction, def.id).not.toBe(def.faction);
      // If one color alone could make the card, it should be a one-color card.
      for (const color of colorsOf(def)) {
        expect(colorBreaks({ ...def, faction: color, secondFaction: undefined }), `${def.id} could be only ${color}`).not.toEqual([]);
      }
    }
  });

  it('no mechanic belongs to more than two colors', () => {
    for (const [mechanic, colors] of Object.entries(MECHANIC_COLORS)) expect(colors.length, mechanic).toBeLessThanOrEqual(2);
  });
});

describe('start of the match', () => {
  it('lets each player replace opening cards, player 0 first, then starts turn 1', () => {
    const state = createGame(['red-rush', 'green-growth'], 4);
    expect(state.phase).toBe('mulligan');
    expect(decider(state)).toBe(0);
    const before = state.players[0].hand.length;
    applyAction(state, { type: 'mulligan', replace: [0, 1] });
    expect(state.players[0].hand.length).toBe(before);
    expect(state.players[0].deck.length).toBe(DECK_SIZE - before);
    expect(decider(state)).toBe(1);
    applyAction(state, { type: 'mulligan', replace: [] });
    expect(state.phase).toBe('main');
    expect(decider(state)).toBe(state.active);
  });

  it('gives the second player one more card and a spare mana that lasts until spent', () => {
    const state = newGame();
    const first = state.active;
    const second = foeOf(state);
    expect(state.players[first].hand.length).toBe(5); // 4 dealt + the turn's draw
    expect(state.players[second].hand.length).toBe(5);
    expect(spendable(state.players[first])).toBe(1);
    applyAction(state, { type: 'end' });
    expect(spendable(state.players[second])).toBe(2);
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(spendable(state.players[second])).toBe(3);
    state.players[second].hand = ['flame-lancer'];
    applyAction(state, { type: 'play', handIndex: 0 });
    expect(state.players[second].gem).toBe(false);
  });

  it('is the same match for the same seed, and mana stops at the cap', () => {
    expect(newGame(undefined, 7)).toEqual(newGame(undefined, 7));
    const state = newGame(undefined, 7);
    for (let i = 0; i < 30; i++) applyAction(state, { type: 'end' });
    expect(state.players[0].maxMana).toBe(MAX_MANA);
  });

  it('hurts more each time a player draws from an empty deck', () => {
    const state = newGame(['green-growth', 'green-growth']);
    const next = foeOf(state);
    state.players[next].deck = [];
    applyAction(state, { type: 'end' });
    expect(state.players[next].health).toBe(19);
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(state.players[next].health).toBe(17);
  });
});

describe('combat', () => {
  it('lets a unit attack the turn it is played only with haste, and attacks once a turn', () => {
    const state = newGame();
    play(state, 'cinder-imp');
    play(state, 'kiln-hound');
    const [imp, hound] = state.players[state.active].board;
    expect(canAttack(state, imp!)).toBe(false);
    expect(canAttack(state, hound!)).toBe(true);
    const spare = addUnit(state, state.active, 'cinder-imp');
    fight(state, [hound!]);
    expect(state.players[foeOf(state)].health).toBe(18);
    expect(canAttack(state, spare)).toBe(false);
  });

  it('asks the defender to block, trades damage both ways, and lets the unblocked through', () => {
    const state = newGame();
    const foe = foeOf(state);
    const a = addUnit(state, state.active, 'flame-lancer');
    const b = addUnit(state, state.active, 'cinder-imp');
    const wall = addUnit(state, foe, 'trail-stalker');
    applyAction(state, { type: 'attack', attackers: [a.uid, b.uid] });
    expect(state.phase).toBe('block');
    expect(decider(state)).toBe(foe);
    expect(() => applyAction(state, { type: 'end' })).toThrow();
    applyAction(state, { type: 'block', blocks: [{ blocker: wall.uid, attacker: a.uid }] });
    expect(state.fights.map((f) => [f.attacker, f.blocker])).toEqual([[a.uid, wall.uid], [b.uid, null]]);
    expect(state.fights.at(-1)!.health[foe]).toBe(state.players[foe].health);
    expect(state.fights[0]!.health[foe]).toBeGreaterThan(state.players[foe].health);
    expect(state.phase).toBe('main');
    expect(state.players[foe].health).toBe(18);
    expect(state.players[state.active].board.map((u) => u.cardId)).toEqual(['cinder-imp']);
    expect(state.players[foe].board).toEqual([]);
    expect(state.players[foe].graveyard).toEqual(['trail-stalker']);
  });

  it('refuses two blockers on one attacker and a blocker used twice', () => {
    const state = newGame();
    const foe = foeOf(state);
    const a = addUnit(state, state.active, 'flame-lancer');
    const b = addUnit(state, state.active, 'cinder-imp');
    const w1 = addUnit(state, foe, 'web-spinner');
    const w2 = addUnit(state, foe, 'web-spinner');
    applyAction(state, { type: 'attack', attackers: [a.uid, b.uid] });
    const block = (blocker: Unit, attacker: Unit) => ({ blocker: blocker.uid, attacker: attacker.uid });
    expect(() => applyAction(state, { type: 'block', blocks: [block(w1, a), block(w2, a)] })).toThrow();
    expect(() => applyAction(state, { type: 'block', blocks: [block(w1, a), block(w1, b)] })).toThrow();
  });

  it('flying is blocked only by flying or reach', () => {
    const state = newGame(['blue-control', 'green-growth']);
    const foe = foeOf(state);
    const drake = addUnit(state, state.active, 'storm-drake');
    addUnit(state, foe, 'elder-stag');
    const spinner = addUnit(state, foe, 'web-spinner');
    applyAction(state, { type: 'attack', attackers: [drake.uid] });
    expect(blockersFor(state, drake.uid).map((u) => u.uid)).toEqual([spinner.uid]);
  });

  it('trample carries past the blocker and armor stops the first damage', () => {
    const state = newGame();
    const foe = foeOf(state);
    const behemoth = addUnit(state, state.active, 'tusked-behemoth');
    const raider = addUnit(state, state.active, 'flame-lancer');
    const chump = addUnit(state, foe, 'web-spinner');
    const warden = addUnit(state, foe, 'bark-warden');
    fight(state, [behemoth, raider], [
      [chump, behemoth],
      [warden, raider],
    ]);
    expect(state.players[foe].health).toBe(20 - (7 - 3));
    expect(warden.health).toBe(card('bark-warden').health);
    expect(warden.keywords).not.toContain('armor');
  });

  it("sneak can't be blocked once, and relentless returns once without blocking", () => {
    const state = newGame(['red-rush', 'black-rites']);
    const foe = foeOf(state);
    const stalker = addUnit(state, state.active, 'smoke-stalker');
    const brute = addUnit(state, foe, 'undying-brute');
    fight(state, [stalker]);
    expect(state.players[foe].health).toBe(17);
    expect(stalker.keywords).not.toContain('sneak');

    play(state, 'scorch', brute);
    expect(state.players[foe].board).toHaveLength(1);
    expect(brute.keywords).toEqual(['cantBlock']);
    expect(state.players[foe].graveyard).toEqual([]);
    play(state, 'scorch', brute);
    expect(state.players[foe].board).toEqual([]);
  });

  it('runs an attack trigger each time the unit attacks', () => {
    const state = newGame();
    const raider = addUnit(state, state.active, 'ash-raider');
    fight(state, [raider]);
    expect(raider.attack).toBe(3);
    expect(state.players[foeOf(state)].health).toBe(17);
  });

  it('runs a finale when the unit is destroyed and ends the match when a hero falls', () => {
    const state = newGame();
    const me = state.active;
    const foe = foeOf(state);
    state.players[foe].health = 3;
    const carrier = addUnit(state, me, 'blast-carrier');
    const wall = addUnit(state, foe, 'trail-stalker');
    fight(state, [carrier], [[wall, carrier]]);
    expect(state.winner).toBe(me);
  });
});

describe('effects', () => {
  it('will not play a spell with nothing to do, or a targeted one without its target', () => {
    const state = newGame(['green-growth', 'red-rush']);
    const foe = foeOf(state);
    const player = state.players[state.active];
    player.mana = MAX_MANA;
    player.hand = ['maul'];
    expect(canPlay(state, 0)).toBe(false); // no enemy unit
    const enemy = addUnit(state, foe, 'cinder-imp');
    expect(canPlay(state, 0)).toBe(false); // and nothing of ours to fight with
    addUnit(state, state.active, 'elder-stag');
    expect(canPlay(state, 0)).toBe(true);
    expect(() => applyAction(state, { type: 'play', handIndex: 0 })).toThrow();
    play(state, 'maul', enemy);
    expect(state.players[foe].board).toEqual([]);
    expect(state.players[state.active].board[0]!.health).toBe(card('elder-stag').health! - 2);
  });

  it('a debut buff reaches the units already out, not the unit itself', () => {
    const state = newGame();
    const me = state.active;
    addUnit(state, me, 'cinder-imp');
    play(state, 'war-drummer');
    expect(state.players[me].board.map((u) => u.attack)).toEqual([3, 2]);
  });

  it("stun stops a unit blocking now and attacking on its owner's next turn", () => {
    const state = newGame(['blue-control', 'green-growth']);
    const foe = foeOf(state);
    const unit = addUnit(state, foe, 'trail-stalker');
    const mine = addUnit(state, state.active, 'mist-dancer');
    play(state, 'frost-lock', unit);
    applyAction(state, { type: 'attack', attackers: [mine.uid] });
    expect(state.phase).toBe('main'); // nothing could block, so the defender was not asked
    applyAction(state, { type: 'end' });
    expect(canAttack(state, unit)).toBe(false);
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(canAttack(state, unit)).toBe(true);
  });

  it('ward hides a unit from the opponent until its owner has had a turn', () => {
    const state = newGame(['blue-control', 'green-growth']);
    const me = state.active;
    play(state, 'scroll-keeper');
    applyAction(state, { type: 'end' });
    expect(effectTargets(state, state.active, { type: 'stun', target: 'enemyUnit' })).toEqual([]);
    applyAction(state, { type: 'end' });
    expect(state.players[me].board[0]!.keywords).not.toContain('ward');
  });

  it('weakens, binds, bounces and mills', () => {
    const state = newGame(['blue-control', 'red-rush']);
    const foe = foeOf(state);
    const small = addUnit(state, foe, 'cinder-imp');
    const big = addUnit(state, foe, 'slag-brute');
    play(state, 'waterlogged', small);
    expect(small.attack).toBe(0);
    play(state, 'tidal-surge');
    expect(big.attack).toBe(card('slag-brute').attack! - (card('tidal-surge').effect as { attack: number }).attack);
    play(state, 'stillwater-bind', big);
    expect(big.keywords).toEqual(expect.arrayContaining(['cantAttack', 'cantBlock']));
    state.players[foe].hand = [];
    play(state, 'riptide', big);
    expect(state.players[foe].hand).toEqual(['slag-brute']);
    const deckBefore = state.players[foe].deck.length;
    play(state, 'tide-sprite');
    expect(state.players[foe].deck.length).toBe(deckBefore - 2);
  });

  it('destroys only what its condition allows', () => {
    const state = newGame(['white-legion', 'red-rush']);
    const foe = foeOf(state);
    const small = addUnit(state, foe, 'cinder-imp');
    const big = addUnit(state, foe, 'slag-brute');
    expect(effectTargets(state, state.active, card('topple-the-mighty').effect)).toEqual([{ kind: 'unit', uid: big.uid }]);
    expect(effectTargets(state, state.active, card('cull-the-weak').effect)).toEqual([{ kind: 'unit', uid: small.uid }]);
    play(state, 'topple-the-mighty', big);
    expect(state.players[foe].board.map((u) => u.cardId)).toEqual(['cinder-imp']);
  });

  it('summons tokens up to the board limit and keeps them out of the graveyard', () => {
    const state = newGame(['white-legion', 'red-rush']);
    const me = state.active;
    play(state, 'drill-sergeant');
    play(state, 'call-to-arms');
    play(state, 'call-to-arms');
    expect(state.players[me].board.map((u) => u.cardId)).toEqual(['drill-sergeant', 'recruit', 'recruit', 'recruit', 'recruit']);
    state.players[me].board[1]!.health = 0;
    applyAction(state, { type: 'end' });
    expect(state.players[me].graveyard).toEqual([]);
  });

  it('sacrifices a unit for its payoff, and raises the strongest from the graveyard', () => {
    const state = newGame(['black-rites', 'red-rush']);
    const me = state.active;
    const player = state.players[me];
    const bearer = addUnit(state, me, 'pall-bearer');
    addUnit(state, me, 'soul-reaper').health = 0;
    player.deck = ['grave-rat', 'grave-rat', 'grave-rat', 'grave-rat'];
    play(state, 'dark-bargain', bearer);
    expect(player.board).toEqual([]);
    expect(player.hand.length).toBe(3); // two from the bargain, one from the bearer's finale
    expect(player.graveyard).toEqual(expect.arrayContaining(['pall-bearer', 'soul-reaper']));
    play(state, 'unearth');
    expect(player.board.map((u) => u.cardId)).toEqual(['soul-reaper']);
    expect(player.graveyard).toEqual(['pall-bearer']);
  });

  it('discards the cheapest unit in hand to the graveyard for its payoff, and not without one', () => {
    const state = newGame(['black-rites', 'red-rush']);
    const player = state.players[state.active];
    play(state, 'ravenous-urn');
    const urn = player.artifacts[0]!;
    player.hand = ['wither'];
    expect(() => applyAction(state, { type: 'activate', artifact: urn.uid })).toThrow();
    player.hand = ['abyss-lord', 'wither', 'grave-rat', 'soul-reaper'];
    player.deck = ['blood-rite', 'blood-rite'];
    applyAction(state, { type: 'activate', artifact: urn.uid });
    expect(player.hand).toEqual(['abyss-lord', 'wither', 'soul-reaper', 'blood-rite']);
    expect(player.graveyard).toEqual(['grave-rat']);
    expect(effectsText(card('ravenous-urn'))).toContain('Discard the cheapest unit in your hand: Draw a card.');
  });

  it('uses an artifact once a turn until its charges run out', () => {
    const state = newGame(['blue-control', 'red-rush']);
    const me = state.active;
    play(state, 'seers-orb');
    const orb = state.players[me].artifacts[0]!;
    const hand = state.players[me].hand.length;
    applyAction(state, { type: 'activate', artifact: orb.uid });
    expect(state.players[me].hand.length).toBe(hand + 1);
    expect(() => applyAction(state, { type: 'activate', artifact: orb.uid })).toThrow();
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'activate', artifact: orb.uid });
    expect(state.players[me].artifacts).toEqual([]);
  });
});

describe('draft', () => {
  it('offers three different cards the effect allows, in the colors of the hero, and waits for the pick', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const state = newGame(['blue-control', 'blue-control'], seed);
      play(state, 'sift-the-current');
      expect(state.phase).toBe('draft');
      expect(new Set(state.draft!.options).size).toBe(DRAFT_OPTIONS);
      for (const id of state.draft!.options) {
        expect(card(id).type).toBe('spell');
        expect(colorsOf(card(id))).toEqual(['blue']);
        expect(card(id).effect?.type).not.toBe('draft');
      }
      expect(() => applyAction(state, { type: 'end' })).toThrow();
      expect(() => applyAction(state, { type: 'draft', index: DRAFT_OPTIONS })).toThrow();
      const picked = state.draft!.options[1]!;
      applyAction(state, { type: 'draft', index: 1 });
      expect(state.players[state.active].hand).toEqual([picked]);
      expect(state.phase).toBe('main');
      expect(state.draft).toBeNull();
      expect(state.log.some((entry) => !entry.secret && entry.text.includes(card(picked).name))).toBe(false);
    }
  });

  it('from an artifact keeps to its cost limit, and needs room in hand', () => {
    const state = newGame(['blue-control', 'blue-control']);
    play(state, 'harbor-ledger');
    const player = state.players[state.active];
    const ledger = player.artifacts[0]!;
    player.hand = Array.from({ length: MAX_HAND }, () => 'tide-sprite');
    expect(() => applyAction(state, { type: 'activate', artifact: ledger.uid })).toThrow();
    player.hand.pop();
    applyAction(state, { type: 'activate', artifact: ledger.uid });
    for (const id of state.draft!.options) expect(card(id).cost).toBeLessThanOrEqual(3);
    applyAction(state, { type: 'draft', index: 0 });
    expect(player.hand).toHaveLength(MAX_HAND);
    expect(ledger.charges).toBe(card('harbor-ledger').charges! - 1);
  });

  it('only happens where the player can stop to choose', () => {
    for (const def of Object.values(CARDS)) {
      for (const effect of [def.extra, def.onAttack, def.finale]) expect(effect?.type, def.id).not.toBe('draft');
      if (def.effect && 'then' in def.effect) expect(def.effect.then.type, def.id).not.toBe('draft');
    }
    for (const { id, ability } of Object.values(HEROES)) {
      if (ability.kind === 'opening' || ability.kind === 'combo') expect(ability.effect?.type, id).not.toBe('draft');
    }
  });
});

describe('transform and team keywords', () => {
  it('turns an enemy unit into the token, with no Finale and nothing kept', () => {
    const state = newGame(['blue-control', 'black-rites']);
    const foe = foeOf(state);
    const victim = addUnit(state, foe, 'abyss-lord');
    victim.tempAttack = 2;
    play(state, 'driftwood-curse', victim);
    expect(state.players[foe].board).toHaveLength(1);
    expect(victim).toMatchObject({ cardId: 'driftwood', attack: 0, tempAttack: 0, health: card('driftwood').health, keywords: [] });
    expect(state.players[foe].graveyard).toEqual([]);
  });

  it('evolves a small unit played beside it into a unit of its kind in the hero\'s colors, after its Debut', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const state = newGame(['green-nurture', 'green-nurture'], seed);
      const player = state.players[state.active];
      const matriarch = addUnit(state, state.active, 'wildheart-matriarch');
      const maxMana = player.maxMana;
      play(state, 'sprout-tender');
      expect(player.maxMana).toBe(maxMana + 1);
      expect(player.board).toHaveLength(2);
      const into = card(player.board[1]!.cardId);
      expect(into.kind).toBe('beast');
      expect(colorsOf(into)).toEqual(['green']);
      expect(player.board[1]).toMatchObject({ attack: into.attack, health: into.health, exhausted: true });
      expect(matriarch.cardId).toBe('wildheart-matriarch');
    }
  });

  it('leaves larger units, summoned units and the opponent\'s units alone', () => {
    const state = newGame(['green-nurture', 'green-nurture']);
    addUnit(state, state.active, 'wildheart-matriarch');
    play(state, 'bark-warden');
    play(state, 'call-to-arms');
    expect(state.players[state.active].board.map((u) => u.cardId)).toEqual(['wildheart-matriarch', 'bark-warden', 'recruit', 'recruit']);
    applyAction(state, { type: 'end' });
    play(state, 'sprout-tender');
    expect(state.players[state.active].board.map((u) => u.cardId)).toEqual(['sprout-tender']);
  });

  it('gives a keyword to the other units already out', () => {
    const state = newGame(['white-legion', 'red-rush']);
    const ally = addUnit(state, state.active, 'field-medic');
    play(state, 'bulwark-captain');
    expect(ally).toMatchObject({ attack: card('field-medic').attack, keywords: ['armor'] });
    expect(state.players[state.active].board[1]!.keywords).toEqual([]);
  });
});

describe('traps', () => {
  it("holds a set trap's mana back every turn, in secret, until it is disarmed", () => {
    const state = newGame(['blue-control', 'red-rush']);
    const me = state.active;
    const player = state.players[me];
    player.maxMana = 5;
    play(state, 'negate');
    expect(player.traps).toEqual(['negate']);
    expect(player.mana).toBe(MAX_MANA - 2);
    expect(state.log.at(-1)).toMatchObject({ player: me, secret: true });
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(player.maxMana).toBe(6);
    expect(player.mana).toBe(4);
    applyAction(state, { type: 'disarm', trapIndex: 0 });
    expect(player.mana).toBe(6);
    expect(player.hand).toContain('negate');
  });

  it('negate counters a spell, an artifact or a trap as it is played, once, and never a unit', () => {
    const state = newGame(['blue-control', 'red-rush']);
    const blue = state.active;
    const foe = foeOf(state);
    state.players[blue].traps = ['negate', 'negate', 'negate'];
    applyAction(state, { type: 'end' });

    play(state, 'cinder-imp');
    expect(state.players[foe].board).toHaveLength(1);
    expect(state.players[blue].traps).toHaveLength(3);

    play(state, 'ember-brazier');
    expect(state.players[foe].artifacts).toEqual([]);
    play(state, 'tripwire-blast');
    expect(state.players[foe].traps).toEqual([]);
    play(state, 'spark', { hero: blue });
    expect(state.players[blue].health).toBe(20);
    expect(state.players[blue].traps).toEqual([]);

    play(state, 'spark', { hero: blue });
    expect(state.players[blue].health).toBe(18);
  });

  it('springs on an attack, on a played unit, before a fight and on a death', () => {
    const state = newGame(['green-growth', 'red-rush']);
    const me = state.active;
    const foe = foeOf(state);
    state.players[foe].traps = ['tripwire-blast'];
    const small = addUnit(state, me, 'sprout-tender');
    const big = addUnit(state, me, 'trail-stalker');
    fight(state, [small, big]);
    expect(state.players[me].board.map((u) => u.cardId)).toEqual(['trail-stalker']);
    expect(big.health).toBe(1);
    expect(state.players[foe].health).toBe(17);

    state.players[foe].traps = ['undertow'];
    play(state, 'elder-stag');
    expect(state.players[me].board.at(-1)!.stunTurns).toBeGreaterThan(0);

    state.players[foe].traps = ['hex-snare'];
    play(state, 'sprout-tender');
    expect(state.players[me].board.map((u) => u.cardId)).not.toContain('sprout-tender');

    state.players[me].traps = ['feral-surge', 'second-wind'];
    const enemy = addUnit(state, foe, 'slag-brute');
    play(state, 'maul', enemy);
    expect(state.players[me].traps).toEqual(['second-wind']);
    expect(state.players[foe].board).not.toContain(enemy); // the stag hit for 4 + 2

    big.health = 0;
    applyAction(state, { type: 'end' });
    expect(state.players[me].traps).toEqual([]);
    expect(state.players[me].board.filter((u) => u.cardId === 'trail-stalker')).toHaveLength(1);
  });

  it("springs a summon trap on the attack, in time to block, and at the end of the opponent's turn", () => {
    const state = newGame(['red-rush', 'white-legion']);
    const foe = foeOf(state);
    state.players[foe].traps = ['reinforcements'];
    const imp = addUnit(state, state.active, 'cinder-imp');
    applyAction(state, { type: 'attack', attackers: [imp.uid] });
    expect(state.phase).toBe('block');
    expect(blockersFor(state, imp.uid).map((u) => u.cardId)).toEqual(['recruit']);
  });
});

describe('hero passives', () => {
  it('red burns at the end of a turn it attacked in', () => {
    const state = newGame(['red-rush', 'green-growth']);
    const red = state.active === 0 ? state.active : foeOf(state);
    if (state.active !== red) applyAction(state, { type: 'end' });
    const foe = foeOf(state);
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(state.players[foe].health).toBe(20);
    fight(state, [addUnit(state, red, 'fuse-runner')]);
    applyAction(state, { type: 'end' });
    expect(state.players[foe].health).toBe(20 - 1 - 1);
  });

  it('blue draws when a trap springs', () => {
    const blue = newGame(['blue-control', 'blue-control']);
    const owner = blue.active;
    blue.players[owner].traps = ['undertow'];
    applyAction(blue, { type: 'end' });
    const hand = blue.players[owner].hand.length;
    play(blue, 'tide-sprite');
    expect(blue.players[owner].hand.length).toBe(hand + 1);
  });

  it('white rallies a wide attack, black drains on the first death of a turn', () => {
    const white = newGame(['white-legion', 'white-legion']);
    const three = [0, 1, 2].map(() => addUnit(white, white.active, 'recruit'));
    fight(white, three);
    expect(white.players[foeOf(white)].health).toBe(hero('dawn-marshal').health - 3 * 2);

    const black = newGame(['black-rites', 'black-rites']);
    const me = black.active;
    const blackFoe = foeOf(black);
    const a = addUnit(black, me, 'night-stalker');
    const b = addUnit(black, me, 'night-stalker');
    black.players[me].health = 10;
    a.health = 0;
    b.health = 0;
    applyAction(black, { type: 'end' });
    expect(black.players[me].health).toBe(11);
    expect(black.players[blackFoe].health).toBe(19);
  });
});

describe('hero abilities that are not passives', () => {
  it('an opening happens once, after the opening hands and before the first turn', () => {
    const state = createGame(['white-muster', 'red-rush'], 3);
    expect(state.players[0].board).toEqual([]);
    applyAction(state, { type: 'mulligan', replace: [] });
    expect(state.players[0].board).toEqual([]);
    applyAction(state, { type: 'mulligan', replace: [] });
    expect(state.players[0].board.map((u) => u.cardId)).toEqual(['recruit']);
    expect(state.players[1].board).toEqual([]);
    expect(abilityText(hero('levy-captain').ability)).toMatch(/^Before the game starts: Summon a/);
    for (let i = 0; i < 4; i++) applyAction(state, { type: 'end' });
    expect(state.players[0].board).toHaveLength(1);
  });

  /** A match where the player to move is the red hero with the power. */
  function marksmanGame(): GameState {
    const state = newGame(['red-volley', 'green-growth']);
    state.players[state.active].heroId = 'ash-marksman';
    state.players[foeOf(state)].heroId = 'sylvie';
    return state;
  }

  it('a power costs mana, takes its target, and is used once a turn', () => {
    const state = marksmanGame();
    const me = state.active;
    const player = state.players[me];
    const foe = foeOf(state);
    const cost = (hero('ash-marksman').ability as { cost: number }).cost;
    player.gem = false;
    player.mana = cost - 1;
    expect(canUsePower(state)).toBe(false);
    player.mana = cost + 1;
    const sprout = addUnit(state, foe, 'sprout-tender');
    expect(powerTargets(state)).toEqual(
      expect.arrayContaining([
        { kind: 'hero', player: foe },
        { kind: 'unit', uid: sprout.uid },
      ]),
    );
    expect(() => applyAction(state, { type: 'power' })).toThrow();
    expect(legalActions(state).filter((a) => a.type === 'power')).toHaveLength(2);

    const foeHealth = state.players[foe].health;
    applyAction(state, { type: 'power', target: { kind: 'hero', player: foe } });
    expect(state.players[foe].health).toBe(foeHealth - 1);
    expect(player.mana).toBe(1);
    expect(canUsePower(state)).toBe(false);
    expect(player.played).toEqual({ unit: 0, spell: 0, trap: 0, artifact: 0 }); // a power is not a card

    applyAction(state, { type: 'end' });
    expect(canUsePower(state)).toBe(false); // the other hero has no power
    applyAction(state, { type: 'end' });
    expect(canUsePower(state)).toBe(true);
  });

  it('a once-a-game power does not come back', () => {
    const ability = hero('ash-marksman').ability as { oncePerGame?: boolean };
    ability.oncePerGame = true;
    try {
      const state = marksmanGame();
      const foe = foeOf(state);
      state.players[state.active].mana = MAX_MANA;
      applyAction(state, { type: 'power', target: { kind: 'hero', player: foe } });
      applyAction(state, { type: 'end' });
      applyAction(state, { type: 'end' });
      expect(canUsePower(state)).toBe(false);
      expect(abilityText(hero('ash-marksman').ability)).toContain('once a game');
    } finally {
      delete ability.oncePerGame;
    }
  });

  it('a unit that comes back from the graveyard is stronger for good, and heals the hero', () => {
    const state = newGame(['black-barrow', 'red-rush']);
    const player = state.players[state.active];
    player.heroId = 'ophelia';
    player.health = 10;
    player.graveyard = ['grave-rat', 'barrow-giant'];
    play(state, 'unearth');
    const giant = card('barrow-giant');
    expect(player.board).toMatchObject([{ cardId: 'barrow-giant', attack: giant.attack! + 1, health: giant.health! + 1, maxHealth: giant.health! + 1 }]);
    expect(player.graveyard).not.toContain('barrow-giant');
    expect(player.health).toBe(11);
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(player.board[0]!.attack).toBe(giant.attack! + 1);
    // It keeps that when it dies, and gets it again the next time. A copy that never came back doesn't share it.
    for (const times of [2, 3]) {
      player.board.find((u) => u.cardId === 'barrow-giant')!.health = 0;
      play(state, 'grave-rat'); // the dead are gathered after an action
      expect(player.graveyard).toContain('barrow-giant');
      play(state, 'unearth');
      expect(player.board.find((u) => u.cardId === 'barrow-giant')).toMatchObject({ attack: giant.attack! + times, health: giant.health! + times });
    }
    player.board = [];
    play(state, 'barrow-giant');
    expect(player.board[0]!.attack).toBe(giant.attack);
    // Sent back to the hand and played again, it is still as strong. So is one discarded from there and raised.
    player.board = [];
    const grown = addUnit(state, state.active, 'grave-rat');
    grown.lasting = { attack: 2, health: 2 };
    applyAction(state, { type: 'end' });
    const foe = state.players[state.active];
    foe.heroId = 'tide-seer';
    const bounce = Object.values(CARDS).find((def) => def.type === 'spell' && def.effect?.type === 'bounce')!;
    player.hand = ['grave-rat'];
    play(state, bounce.id, grown);
    expect(player.hand.filter((id) => id === 'grave-rat')).toHaveLength(2);
    expect([handBonus(player, 0)?.attack, handBonus(player, 1)?.attack]).toEqual([2, undefined]);
    applyAction(state, { type: 'end' });
    player.mana = MAX_MANA;
    const rat = card('grave-rat');
    applyAction(state, { type: 'play', handIndex: 0 });
    expect(player.board.at(-1)).toMatchObject({ attack: rat.attack! + 2, health: rat.health! + 2 });
    expect(handBonus(player, 0)).toBeUndefined();
    // Relentless is a return too.
    const brute = addUnit(state, state.active, 'undying-brute');
    const health = player.health;
    brute.health = 0;
    play(state, 'grave-rat');
    expect(brute).toMatchObject({ attack: card('undying-brute').attack! + 1, health: card('undying-brute').health! + 1 });
    expect(player.health).toBe(health + 1);
    // Not for a unit that never was in a graveyard.
    play(state, 'grave-rat');
    expect(player.board.at(-1)!.attack).toBe(card('grave-rat').attack);
  });

  it('a Finale that raises another unit never raises its own', () => {
    expect(effectsText(card('abyss-lord'))).toBe('Finale: Summon the strongest other unit from your graveyard.');
    const boardAfter = (graveyard: string[]) => {
      const state = newGame(['black-barrow', 'red-rush']);
      const player = state.players[state.active];
      player.graveyard = graveyard;
      play(state, 'abyss-lord');
      player.board[0]!.health = 0;
      play(state, 'grave-rat'); // the dead are gathered after an action
      return { board: player.board.map((u) => u.cardId).sort(), graveyard: player.graveyard };
    };
    expect(boardAfter([])).toEqual({ board: ['grave-rat'], graveyard: ['abyss-lord'] });
    expect(boardAfter(['soul-reaper', 'pall-bearer'])).toEqual({ board: ['grave-rat', 'soul-reaper'], graveyard: ['pall-bearer', 'abyss-lord'] });
    // A second copy that was already there is another unit.
    expect(boardAfter(['abyss-lord'])).toEqual({ board: ['abyss-lord', 'grave-rat'], graveyard: ['abyss-lord'] });
  });

  it('doubles the attack of a unit that says so when it leaves the graveyard, not when Relentless returns it', () => {
    const def = card('bone-goliath');
    expect(effectsText(def)).toBe('After this leaves your graveyard, double its attack.');
    for (const [heroId, bonus] of [['grave-warden', 0], ['ophelia', 1]] as const) {
      const state = newGame(['black-barrow', 'red-rush']);
      const player = state.players[state.active];
      player.heroId = heroId;
      player.board = [];
      const die = () => {
        player.board.find((u) => u.cardId === def.id)!.health = 0;
        play(state, 'grave-rat'); // the dead are gathered after an action
      };
      const it = () => player.board.find((u) => u.cardId === def.id);
      play(state, def.id);
      expect(it()).toMatchObject({ attack: 4, health: 2 });
      // The hero's bonus comes with every return, Relentless included. The doubling comes only from the graveyard.
      die();
      expect(it()).toMatchObject({ attack: 4 + bonus, keywords: ['cantBlock'] });
      die();
      expect(it()).toBeUndefined();
      play(state, 'unearth');
      expect(it()).toMatchObject({ attack: (4 + bonus * 2) * 2, health: 2 + bonus * 2, keywords: ['relentless'] });
      // The doubling is lost with the body; the hero's bonus isn't.
      die();
      expect(it()).toMatchObject({ attack: 4 + bonus * 3 });
      die();
      play(state, 'unearth');
      expect(it()).toMatchObject({ attack: (4 + bonus * 4) * 2 });
    }
  });

  it("negate does not answer a power, since it is not a card", () => {
    const state = marksmanGame();
    const foe = foeOf(state);
    state.players[foe].traps = ['negate'];
    state.players[state.active].mana = MAX_MANA;
    const foeHealth = state.players[foe].health;
    applyAction(state, { type: 'power', target: { kind: 'hero', player: foe } });
    expect(state.players[foe].traps).toEqual(['negate']);
    expect(state.players[foe].health).toBe(foeHealth - 1);
  });
});

describe('cost changes', () => {
  /** Leaves a hand in place, unlike `play`, so costs can be read between plays. */
  function setHand(state: GameState, hand: string[]): void {
    const player = state.players[state.active];
    player.hand = [...hand];
    player.maxMana = MAX_MANA;
    player.mana = MAX_MANA;
  }

  it('a combo passive makes every second spell or artifact of a turn cheaper, with its payoff', () => {
    const state = newGame(['blue-slipstream', 'red-rush']);
    const me = state.active;
    const player = state.players[me];
    const foe = state.players[foeOf(state)];
    player.heroId = 'eddy-savant'; // whichever side moves first plays the hero under test
    setHand(state, ['foresight', 'tide-sprite', 'foresight', 'negate', 'seers-orb']);
    player.deck = Array(10).fill('mist-dancer');
    const printed = card('foresight').cost;
    expect(costOf(player, 'foresight')).toBe(printed);

    applyAction(state, { type: 'play', handIndex: 0 }); // first spell: full cost, draws 2
    expect(player.mana).toBe(MAX_MANA - printed);
    expect(costOf(player, 'foresight')).toBe(printed - 1);
    expect(costOf(player, 'seers-orb')).toBe(card('seers-orb').cost - 1);
    expect(costOf(player, 'tide-sprite')).toBe(card('tide-sprite').cost); // a unit is not part of it
    expect(costOf(player, 'negate')).toBe(card('negate').cost); // a trap keeps its cost

    const foeDeck = foe.deck.length;
    applyAction(state, { type: 'play', handIndex: player.hand.indexOf('tide-sprite') });
    expect(foe.deck.length).toBe(foeDeck - 2); // the unit's own mill
    expect(player.hand).toEqual(expect.arrayContaining(['foresight', 'negate', 'seers-orb'])); // no payoff, and it did not count
    expect(costOf(player, 'foresight')).toBe(printed - 1);

    const mana = player.mana;
    const hand = player.hand.length;
    applyAction(state, { type: 'play', handIndex: player.hand.indexOf('foresight') });
    expect(player.mana).toBe(mana - (printed - 1));
    expect(player.hand.length).toBe(hand - 1 + 2 + 1); // the spell's two cards and the payoff's one
    expect(costOf(player, 'seers-orb')).toBe(card('seers-orb').cost); // the third is full cost again

    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(player.played).toEqual({ unit: 0, spell: 0, trap: 0, artifact: 0 });
  });

  it('a discount takes mana off the next card only, never off a trap, and is gone at the end of the turn', () => {
    const state = newGame(['blue-control', 'red-rush']);
    const player = state.players[state.active];
    setHand(state, ['slipstream-adept', 'negate', 'storm-drake', 'storm-drake']);
    applyAction(state, { type: 'play', handIndex: 0 });
    const drake = card('storm-drake').cost;
    expect(costOf(player, 'storm-drake')).toBe(drake - 1);

    const mana = player.mana;
    applyAction(state, { type: 'play', handIndex: 0 }); // the trap pays in full and leaves the discount waiting
    expect(player.mana).toBe(mana - card('negate').cost);
    expect(player.discount).toBe(1);

    applyAction(state, { type: 'play', handIndex: 0 });
    expect(player.mana).toBe(mana - card('negate').cost - (drake - 1));
    expect(costOf(player, 'storm-drake')).toBe(drake);

    play(state, 'slipstream-adept');
    expect(player.discount).toBe(1);
    applyAction(state, { type: 'end' });
    expect(player.discount).toBe(0);
  });

  it('never lowers a cost below nothing, and makes a card playable that was not', () => {
    const state = newGame(['blue-control', 'red-rush']);
    const player = state.players[state.active];
    player.hand = ['quick-study', 'storm-drake'];
    player.discount = 3;
    expect(costOf(player, 'quick-study')).toBe(0);
    player.mana = card('storm-drake').cost - 3;
    player.gem = false;
    expect(canPlay(state, 1)).toBe(true);
    player.discount = 2;
    expect(canPlay(state, 1)).toBe(false);
  });
});

describe('built decks', () => {
  it("offers a hero only the cards of its colors, and two-color cards only to a hero with both", () => {
    const ids = (heroId: string) => legalCards(hero(heroId)).map((def) => def.id);
    expect(ids('beatrice')).toContain('spark');
    expect(ids('beatrice')).not.toContain('grave-rat');
    expect(ids('beatrice')).not.toContain('cinder-leech');
    expect(ids('beatrice')).not.toContain('recruit');
    expect(ids('beatrice')).toContain('tinder-scout'); // another red hero's signature card
    expect(ids('pyre-reaver')).toEqual(expect.arrayContaining(['spark', 'grave-rat', 'cinder-leech']));
    const costs = legalCards(hero('pyre-reaver')).map((def) => def.cost);
    expect(costs).toEqual([...costs].sort((a, b) => a - b));
  });

  it('starts a new deck from the hero\'s ready-made one, and keeps to the copy limit and the deck size', () => {
    const built = newDeck(hero('beatrice'), []);
    expect(built.id).toBe('custom-1');
    expect(deckBreaks(hero(built.heroId), built.cards, card)).toEqual([]);
    expect(newDeck(hero('beatrice'), [built]).id).toBe('custom-2');

    expect(changeCount(built, 'spark', 1)).toBe(false); // two already, and the deck is full
    expect(changeCount(built, 'spark', -1)).toBe(true);
    expect(changeCount(built, 'spark', -1)).toBe(true);
    expect(built.cards.some((entry) => entry.id === 'spark')).toBe(false);
    expect(changeCount(built, 'spark', -1)).toBe(false);
    expect(changeCount(built, 'tinder-scout', 1)).toBe(true);
    expect(changeCount(built, 'tinder-scout', 1)).toBe(true);
    expect(changeCount(built, 'tinder-scout', 1)).toBe(false);
    expect(deckSize(built)).toBe(30);
    expect(deckBreaks(hero(built.heroId), built.cards, card)).toEqual([]);
  });

  it('saves and reads decks back, and plays a match with one', () => {
    const built = newDeck(hero('pyre-reaver'), []);
    built.name = 'My pyre';
    const back = parseSavedDecks(serializeSavedDecks([built]));
    expect(back).toEqual([built]);
    const state = createGame([back[0]!, 'green-growth'], 5);
    expect(state.players[0].heroId).toBe('pyre-reaver');
    expect(state.players[0].deck.length + state.players[0].hand.length).toBe(30);
  });

  it('drops what it cannot trust from a save, without guessing', () => {
    expect(parseSavedDecks(null)).toEqual([]);
    expect(parseSavedDecks('not json')).toEqual([]);
    expect(parseSavedDecks(JSON.stringify({ version: 99, decks: [] }))).toEqual([]);
    const saved = {
      version: SAVED_DECKS_VERSION,
      decks: [
        { id: 'custom-1', name: '  ', heroId: 'beatrice', cards: [
          { id: 'spark', count: 2 },
          { id: 'spark', count: 1 }, // a repeat
          { id: 'grave-rat', count: 2 }, // not red
          { id: 'no-such-card', count: 1 },
          { id: 'scorch', count: 5 }, // over the limit
          { id: 'recruit', count: 1 }, // a token
        ] },
        { id: 'custom-2', name: 'Gone', heroId: 'no-such-hero', cards: [] },
        { id: 'red-rush', name: 'Shadows a ready-made deck', heroId: 'beatrice', cards: [] },
        { id: 'custom-1', name: 'Same id again', heroId: 'beatrice', cards: [] },
        'nonsense',
      ],
    };
    expect(parseSavedDecks(JSON.stringify(saved))).toEqual([
      { id: 'custom-1', name: 'Beatrice deck', heroId: 'beatrice', blurb: '', landId: 'open-ground', cards: [{ id: 'spark', count: 2 }] },
    ]);
    // A deck from before lands reads as one with the plain land.
    expect(parseSavedDecks(JSON.stringify({ ...saved, version: 1 }))[0]!.landId).toBe('open-ground');
  });
});

describe('collection and packs', () => {
  /** Random numbers from a fixed list, repeating. */
  const fixed = (...values: number[]) => {
    let i = 0;
    return () => values[i++ % values.length]!;
  };

  it('gives every ownable card a rarity and no token one', () => {
    for (const def of Object.values(CARDS)) expect(def.rarity !== undefined, def.id).toBe(!def.token);
    for (const rarity of RARITIES) expect(collectible().some((def) => def.rarity === rarity), rarity).toBe(true);
  });

  it('starts a player with the starter decks and enough gold for a pack', () => {
    const profile = newProfile();
    for (const id of STARTER_DECKS) expect(ownsDeck(profile, DECKS[id]!), id).toBe(true);
    expect(ownsDeck(profile, DECKS['blue-control']!)).toBe(false);
    expect(canBuyPack(profile)).toBe(true);
    const built = newDeck(hero('ash-marksman'), [], (id) => ownedCount(profile, id));
    expect(ownsDeck(profile, built)).toBe(true);
    expect(deckSize(built)).toBeLessThan(30); // that hero's signature cards are not owned yet
    expect(changeCount(built, 'cinder-imp', 1, ownedCount(profile, 'cinder-imp'))).toBe(false);
  });

  it('a pack costs gold, holds five cards with a rare or better last, and adds them to the collection', () => {
    const profile = newProfile();
    const before = collectionCopies(profile);
    const pack = openPack(profile, fixed(0.1, 0.5));
    expect(pack).toHaveLength(PACK_SIZE);
    expect(profile.gold).toBe(STARTING_GOLD - PACK_PRICE);
    expect(collectionCopies(profile)).toBe(before + PACK_SIZE);
    expect(['rare', 'epic']).toContain(card(pack.at(-1)!.cardId).rarity);
    for (const got of pack.slice(0, -1)) expect(card(got.cardId).rarity).toBe('common');
    profile.gold = PACK_PRICE - 1;
    expect(() => openPack(profile, fixed(0.5))).toThrow();
  });

  it('never repeats a finished card while its rarity has others, then pays shards', () => {
    const profile = newProfile();
    profile.gold = 1_000_000;
    for (let i = 0; i < 400; i++) openPack(profile, fixed((i % 97) / 97, (i % 89) / 89, (i % 83) / 83));
    for (const def of collectible()) expect(ownedCount(profile, def.id), def.id).toBe(copyLimit(def));
    const { gold, shards } = profile;
    const pack = openPack(profile, fixed(0.1, 0.5));
    expect(pack.every((got) => got.duplicateShards > 0)).toBe(true);
    expect(profile.gold).toBe(gold - PACK_PRICE);
    expect(profile.shards).toBe(shards + pack.reduce((n, got) => n + got.duplicateShards, 0));
    expect(collectionProgress(profile)).toEqual({ owned: collectible().length, total: collectible().length });
  });

  it('crafts a missing copy for shards, up to the copy limit', () => {
    const profile = newProfile();
    const legendary = collectible().find((def) => def.legendary && ownedCount(profile, def.id) === 0)!;
    const plain = collectible().find((def) => def.rarity === 'rare' && ownedCount(profile, def.id) === 0)!;
    profile.shards = CRAFT_COST.rare - 1;
    expect(canCraft(profile, plain.id)).toBe(false);
    expect(() => craftCard(profile, plain.id)).toThrow();
    profile.shards = 2 * CRAFT_COST.rare + CRAFT_COST.epic + 7;
    craftCard(profile, plain.id);
    craftCard(profile, plain.id);
    craftCard(profile, legendary.id);
    expect([ownedCount(profile, plain.id), ownedCount(profile, legendary.id), profile.shards]).toEqual([2, 1, 7]);
    profile.shards = 100_000;
    for (const id of [plain.id, legendary.id, 'recruit', 'no-such-card']) {
      expect(craftCost(profile, id), id).toBe(null);
      expect(() => craftCard(profile, id), id).toThrow();
    }
  });

  it('a card that has become legendary keeps one copy, and its second turns into shards', () => {
    const old = JSON.stringify({ version: PROFILE_VERSION, gold: 1, shards: 5, owned: { 'abyss-lord': 2, spark: 2 } });
    const profile = parseProfile(old);
    expect(profile).toMatchObject({ shards: 5 + DUPLICATE_SHARDS.epic, owned: { 'abyss-lord': 1, spark: 2 } });
    // Paid once: the save that follows holds one copy.
    expect(parseProfile(serializeProfile(profile)).shards).toBe(profile.shards);
    const deck = { ...DECKS['black-barrow']!, id: 'custom-1', cards: [{ id: 'abyss-lord', count: 2 }, { id: 'unearth', count: 2 }] };
    expect(parseSavedDecks(serializeSavedDecks([deck]))[0]!.cards).toEqual([{ id: 'abyss-lord', count: 1 }, { id: 'unearth', count: 2 }]);
  });

  it('earns a chest every few wins, which wait to be opened', () => {
    const profile = newProfile();
    const tally = { unit: 0, spell: 0, trap: 0, artifact: 0, uses: 0, sprung: 0 };
    const play = (result: 'win' | 'loss' | 'draw') => payMatch(profile, { result, colors: ['red'], tally }, 'easy', '2026-12-29').chestWins;
    expect(() => openChest(profile, fixed(0.5))).toThrow();
    for (let i = 1; i < WINS_PER_CHEST; i++) expect(play('win')).toBe(i);
    expect([play('loss'), play('draw'), profile.chestWins, profile.chests]).toEqual([null, null, WINS_PER_CHEST - 1, 0]);
    expect(play('win')).toBe(WINS_PER_CHEST);
    expect([profile.chestWins, profile.chests]).toEqual([0, 1]);
    for (let i = 0; i < WINS_PER_CHEST; i++) play('win');
    expect(parseProfile(serializeProfile(profile))).toMatchObject({ chests: 2 });
    const copies = collectionCopies(profile);
    expect(openChest(profile, fixed(0.1, 0.5)).duplicateShards).toBe(0);
    openChest(profile, fixed(0.1, 0.5));
    expect([profile.chests, profile.shards, collectionCopies(profile)]).toEqual([0, 2 * CHEST_SHARDS, copies + 2]);
  });

  it('reads a profile from before shards and chests, keeping its heroes', () => {
    const old = JSON.stringify({ version: 3, gold: 345, owned: { spark: 2 }, heroes: ['grave-warden'], level: 'hard', goals: { day: '', list: [] } });
    expect(parseProfile(old)).toMatchObject({ gold: 345, shards: 0, chestWins: 0, chests: 0, heroes: [...freeHeroes(), 'grave-warden'] });
    const odd = { version: PROFILE_VERSION, gold: 1, owned: {}, shards: -4, chestWins: 99, chests: 'two' };
    expect(parseProfile(JSON.stringify(odd))).toMatchObject({ shards: 0, chestWins: WINS_PER_CHEST - 1, chests: 0 });
  });

  it('gives one simple hero of each color for free, and unlocks the others for gold', () => {
    const free = freeHeroes().map((id) => hero(id));
    expect(free.map((h) => h.faction).sort()).toEqual(['black', 'blue', 'green', 'red', 'white']);
    for (const h of free) expect([h.secondFaction, h.ability.kind === 'power'], h.id).toEqual([undefined, false]);
    const profile = newProfile();
    profile.gold = hero('ash-marksman').price! - 1;
    expect(canUnlock(profile, 'ash-marksman')).toBe(false);
    expect(() => unlockHero(profile, 'ash-marksman')).toThrow();
    profile.gold += 11;
    unlockHero(profile, 'ash-marksman');
    expect(profile.gold).toBe(10);
    expect(heroUnlocked(parseProfile(serializeProfile(profile)), 'ash-marksman')).toBe(true);
    profile.gold = 100_000;
    for (const id of ['ash-marksman', 'beatrice', 'no-such-hero']) expect(canUnlock(profile, id), id).toBe(false);
  });

  it('keeps the heroes an older profile had built decks for', () => {
    const old = JSON.stringify({ version: 2, gold: 345, owned: { spark: 2 }, level: 'hard', goals: { day: '', list: [] } });
    // Grave Warden was free then, so he stays.
    expect(parseProfile(old).heroes).toEqual([...freeHeroes(), 'grave-warden']);
    expect(parseProfile(old, ['rosalind', 'tide-seer'])).toMatchObject({ gold: 345, owned: { spark: 2 }, level: 'hard', heroes: [...freeHeroes(), 'grave-warden', 'rosalind'] });
    expect(newProfile().heroes).toContain('ophelia');
    expect(newProfile().heroes).not.toContain('grave-warden');
    // From this version on, a deck alone unlocks nobody.
    expect(parseProfile(serializeProfile(newProfile()), ['rosalind']).heroes).toEqual(freeHeroes());
  });

  it('pays for a match whatever the result, and reads a profile back', () => {
    const profile = newProfile();
    const report = { result: 'loss' as const, colors: ['red' as const], tally: { unit: 0, spell: 0, trap: 0, artifact: 0, uses: 0, sprung: 0 } };
    const before = profile.gold;
    const pay = payMatch(profile, report, 'normal', '2026-12-29');
    expect(pay.gold).toBe(MATCH_GOLD.normal.loss);
    expect(profile.gold).toBe(before + pay.gold);
    expect(payMatch(profile, { ...report, result: 'win' }, 'hard', '2026-12-29').gold).toBeGreaterThan(MATCH_GOLD.normal.win);
    expect(parseProfile(serializeProfile(profile))).toEqual(profile);
    expect(parseProfile(null)).toEqual(newProfile());
    expect(parseProfile('{')).toEqual(newProfile());
    const odd = { version: PROFILE_VERSION, gold: 12.7, owned: { spark: 9, recruit: 2, 'no-such-card': 1, scorch: 0 } };
    expect(parseProfile(JSON.stringify(odd))).toMatchObject({ gold: 12, owned: { spark: 2 }, level: 'normal' });
    // A profile from before goals and levels keeps its gold and cards.
    expect(parseProfile(JSON.stringify({ version: 1, gold: 345, owned: { spark: 2 } }))).toMatchObject({ gold: 345, owned: { spark: 2 }, level: 'normal' });
  });
});
