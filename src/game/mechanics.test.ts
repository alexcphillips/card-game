// Triggers, upgrades, lands, sweeps, artifact removal, copies and control, and the daily goals and saves.
import { afterEach, describe, expect, it } from 'vitest';
import { makeBackup, readBackup } from './backup';
import { newProfile, parseProfile, payMatch, refreshGoals, serializeProfile } from './collection';
import { COLOR_EXCEPTIONS, colorBreaks, copyLimit, deckBreaks, keywordAllowed, landBreaks, landFits, mechanicsOf } from './colors';
import { CARDS, DECKS, HARD_DECKS, HEROES, LANDS, UPGRADES, card, deckTerms, hero, landText, upgrade } from './content';
import { MAX_BOARD, MAX_MANA, applyAction, canActivate, canPlay, canUsePower, createGame, handBonus, legalActions } from './engine';
import { GOALS, GOALS_A_DAY, goalDef, goalsFor } from './goals';
import { AI_STYLES, chooseAction } from './ai';
import { newDeck, parseSavedDecks, serializeSavedDecks } from './saved-decks';
import { closeRecord, isRecord, newRecord, replay, writeDown } from './record';
import { parseMatch, serializeMatch } from './saved-match';
import { viewFor } from './view';
import type { Effect, GameState, PlayerId, Target, Unit } from './types';

function newGame(decks: [string, string], seed = 1): GameState {
  const state = createGame(decks, seed);
  applyAction(state, { type: 'mulligan', replace: [] });
  applyAction(state, { type: 'mulligan', replace: [] });
  // Lands are off unless a test is about them.
  for (const player of state.players) player.landId = 'open-ground';
  return state;
}

const mineOf = (state: GameState) => state.players[state.active];
const foeOf = (state: GameState): PlayerId => (state.active === 0 ? 1 : 0);

function addUnit(state: GameState, owner: PlayerId, cardId: string): Unit {
  const def = card(cardId);
  const unit: Unit = {
    uid: state.nextUid++, cardId, attack: def.attack!, health: def.health!, maxHealth: def.health!, tempAttack: 0,
    keywords: [...(def.keywords ?? [])], exhausted: false, stunTurns: 0,
  };
  state.players[owner].board.push(unit);
  return unit;
}

function play(state: GameState, cardId: string, target?: Target): void {
  const player = mineOf(state);
  player.hand = [cardId];
  player.mana = MAX_MANA;
  applyAction(state, { type: 'play', handIndex: 0, target });
}

const at = (unit: Unit): Target => ({ kind: 'unit', uid: unit.uid });

describe('setAttack', () => {
  // No card has the effect yet, so an artifact borrows it for the test.
  const artifact = Object.values(CARDS).find((def) => def.type === 'artifact')!;
  const original = { effect: artifact.effect, extra: artifact.extra };
  afterEach(() => void Object.assign(artifact, original));

  function activateOn(state: GameState, effect: Effect, unit: Unit): void {
    Object.assign(artifact, { effect, extra: undefined });
    const uid = state.nextUid++;
    mineOf(state).artifacts = [{ uid, cardId: artifact.id, charges: 1, used: false }];
    applyAction(state, { type: 'activate', artifact: uid, target: at(unit) });
  }

  it('makes the attack exactly the number, up or down, and leaves health alone', () => {
    for (const [attack, tempAttack] of [[1, 0], [8, 0], [3, 2]] as const) {
      const state = newGame(['red-rush', 'red-rush']);
      const unit = addUnit(state, state.active, 'field-medic');
      const { health } = unit;
      Object.assign(unit, { attack, tempAttack });
      activateOn(state, { type: 'setAttack', attack: 5, target: 'friendlyUnit' }, unit);
      expect(unit).toMatchObject({ attack: 5, tempAttack: 0, health });
    }
  });

  it('aims only at the side it names', () => {
    const state = newGame(['red-rush', 'red-rush']);
    const mine = addUnit(state, state.active, 'field-medic');
    const theirs = addUnit(state, foeOf(state), 'field-medic');
    expect(() => activateOn(state, { type: 'setAttack', attack: 5, target: 'friendlyUnit' }, theirs)).toThrow();
    expect(() => activateOn(state, { type: 'setAttack', attack: 0, target: 'enemyUnit' }, mine)).toThrow();
    activateOn(state, { type: 'setAttack', attack: 0, target: 'enemyUnit' }, theirs);
    expect(theirs.attack).toBe(0);
  });
});

describe('triggers', () => {
  it('answers a spell once it has resolved, and not one that was countered', () => {
    const state = newGame(['red-rush', 'red-rush']);
    const foe = state.players[foeOf(state)];
    addUnit(state, state.active, 'cinder-chanter');
    const health = foe.health;
    play(state, 'flash-powder');
    expect(foe.health).toBe(health - 1);
    foe.traps = ['negate'];
    play(state, 'flash-powder');
    expect(foe.health).toBe(health - 1);
  });

  it('answers another unit played, not itself or a summoned one', () => {
    const state = newGame(['white-legion', 'red-rush']);
    const ally = addUnit(state, state.active, 'field-medic');
    play(state, 'castellan-orrin');
    expect(ally.attack).toBe(card('field-medic').attack);
    play(state, 'call-to-arms');
    expect(ally.attack).toBe(card('field-medic').attack);
    play(state, 'sky-lancer');
    expect(ally.attack).toBe(card('field-medic').attack! + 1);
    expect(mineOf(state).board[1]).toMatchObject({ cardId: 'castellan-orrin', attack: card('castellan-orrin').attack });
  });

  it("happens on every draw, and at the start and end of the owner's turn only", () => {
    const state = newGame(['blue-control', 'blue-control']);
    const me = state.active;
    const victim = addUnit(state, foeOf(state), 'canopy-titan');
    const attack = victim.attack;
    addUnit(state, me, 'ilmare-of-the-deep');
    const sapling = addUnit(state, me, 'slowroot-sapling');
    play(state, 'foresight');
    expect(victim.attack).toBe(attack - 2);
    addUnit(state, me, 'camp-provost');
    applyAction(state, { type: 'end' });
    expect(state.players[me].board.filter((u) => u.cardId === 'recruit')).toHaveLength(1);
    expect(sapling.attack).toBe(1);
    applyAction(state, { type: 'end' });
    expect(state.players[me].board.filter((u) => u.cardId === 'recruit')).toHaveLength(1);
    expect(sapling.attack).toBe(2);
  });

  it('checks whether a unit died this turn, on either side, and forgets it the next', () => {
    const state = newGame(['red-rush', 'red-rush']);
    const me = state.active;
    const foe = foeOf(state);
    addUnit(state, me, 'wake-tender');
    const health = state.players[foe].health;
    applyAction(state, { type: 'end' });
    expect(state.players[foe].health).toBe(health);
    applyAction(state, { type: 'end' });
    play(state, 'cull-the-weak', at(addUnit(state, foe, 'cinder-imp')));
    applyAction(state, { type: 'end' });
    expect(state.players[foe].health).toBe(health - 2);
    expect(state.unitDied).toBe(false);
  });

  it('never drafts, takes a target, or draws from drawing', () => {
    for (const def of Object.values(CARDS)) {
      if (!def.trigger) continue;
      const { when, effect } = def.trigger;
      expect('target' in effect, def.id).toBe(false);
      expect(['draft', 'upgradeSelf', 'upgradeNext', 'drawUpgraded'], def.id).not.toContain(effect.type);
      if (when === 'draw') expect(effect.type, def.id).not.toBe('draw');
    }
  });
});

describe('artifact removal', () => {
  it('destroys an enemy artifact, or takes charges off one', () => {
    const state = newGame(['green-growth', 'red-rush']);
    const foe = state.players[foeOf(state)];
    foe.artifacts = [{ uid: 900, cardId: 'ember-brazier', charges: 4, used: false }, { uid: 901, cardId: 'seers-orb', charges: 2, used: false }];
    play(state, 'rustbiter', { kind: 'artifact', uid: 900 });
    expect(foe.artifacts[0]!.charges).toBe(2);
    play(state, 'relic-render', { kind: 'artifact', uid: 900 });
    expect(foe.artifacts.map((a) => a.uid)).toEqual([901]);
    play(state, 'rustbiter', { kind: 'artifact', uid: 901 });
    expect(foe.artifacts).toEqual([]);
    play(state, 'relic-render'); // nothing to destroy: it is still a unit to play
    expect(mineOf(state).board).toHaveLength(4);
  });
});

describe('healing for mana gained', () => {
  it("pays for a card's mana, not for the turn's, and not past the most mana there is", () => {
    const state = newGame(['green-growth', 'green-growth']);
    const mine = mineOf(state);
    mine.health = 10;
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(mine.health).toBe(10);
    mine.maxMana = 4;
    play(state, 'sprout-tender');
    expect(mine).toMatchObject({ maxMana: 5, health: 11 });
    mine.maxMana = MAX_MANA;
    play(state, 'sprout-tender');
    expect(mine.health).toBe(11);
  });
});

describe('damage that splashes', () => {
  it('hits every enemy but the target for less, the hero and warded units too', () => {
    const cast = (aim: 'unit' | 'hero') => {
      const state = newGame(['red-rush', 'green-growth']);
      if (state.active !== 0) applyAction(state, { type: 'end' });
      const mine = addUnit(state, 0, 'elder-stag');
      const units = [addUnit(state, 1, 'elder-stag'), addUnit(state, 1, 'thirsting-oak'), addUnit(state, 1, 'elder-stag')];
      const was = [state.players[1].health, ...units.map((u) => u.health), mine.health];
      play(state, 'starburst-shot', aim === 'hero' ? { kind: 'hero', player: 1 } : at(units[0]!));
      return [state.players[1].health, ...units.map((u) => u.health), mine.health].map((h, i) => was[i]! - h);
    };
    expect(cast('unit')).toEqual([1, 3, 1, 1, 0]);
    expect(cast('hero')).toEqual([3, 1, 1, 1, 0]);
  });
});

describe('cards for extra mana', () => {
  it('draws for mana a card gains, not for the turn\'s, and not at the most mana', () => {
    const state = newGame(['green-growth', 'green-growth']);
    const mine = mineOf(state);
    const druid = addUnit(state, state.active, 'sapwell-druid');
    mine.maxMana = 4;
    const deck = mine.deck.length;
    play(state, 'greenswell');
    expect(mine).toMatchObject({ maxMana: 5 });
    expect(mine.deck).toHaveLength(deck - 1);
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(mine.deck).toHaveLength(deck - 2); // only the turn's own card
    mine.maxMana = MAX_MANA;
    mine.hand = ['greenswell'];
    expect(canPlay(state, 0)).toBe(false);
    expect(mine.board).toContain(druid);
  });

  it('spends all that is left, the spare mana too, but not what a set trap holds', () => {
    const state = newGame(['green-growth', 'green-growth']);
    const mine = mineOf(state);
    Object.assign(mine, { hand: ['thirsting-oak'], mana: 5, gem: true, traps: ['feral-surge'] });
    applyAction(state, { type: 'play', handIndex: 0 });
    expect(mine.board.at(-1)).toMatchObject({ attack: 6, health: 6, maxHealth: 6, keywords: ['trample', 'ward'] });
    expect(mine).toMatchObject({ mana: 0, gem: false, traps: ['feral-surge'] });
  });

  it('breaks its color only where that was decided', () => {
    for (const [id, broken] of Object.entries(COLOR_EXCEPTIONS)) expect(colorBreaks({ ...card(id), id: 'other' }), id).toEqual(broken);
  });
});

describe('a hero whose id changed', () => {
  it('stays unlocked and keeps its decks', () => {
    const old = (text: string): string => text.replaceAll('rosalind', 'thicket-shaper').replaceAll('ophelia', 'bone-speaker');
    const profile = newProfile();
    profile.heroes.push('rosalind');
    expect(parseProfile(old(serializeProfile(profile))).heroes).toEqual(profile.heroes);
    expect(parseProfile(serializeProfile(newProfile()).replaceAll('sylvie', 'grove-keeper')).heroes).toEqual(newProfile().heroes);
    expect(parseProfile(serializeProfile(newProfile()).replaceAll('beatrice', 'ember-warlord')).heroes).toEqual(newProfile().heroes);
    const built = newDeck(hero('rosalind'), []);
    expect(parseSavedDecks(old(serializeSavedDecks([built])))[0]).toMatchObject({ heroId: 'rosalind', cards: built.cards });
  });
});

describe('upgrades', () => {
  it("waits for a pick from the hero's colors and gives it to the unit for good", () => {
    const state = newGame(['green-nurture', 'green-nurture']);
    const unit = addUnit(state, state.active, 'sprout-tender');
    play(state, 'wild-bounty', at(unit));
    expect(state.draft).toMatchObject({ kind: 'upgrade', unit: unit.uid });
    expect(legalActions(state)).toHaveLength(3);
    for (const id of state.draft!.options) expect(upgrade(id).faction).toBe('green');
    const got = upgrade(state.draft!.options[2]!);
    applyAction(state, { type: 'draft', index: 2 });
    expect(unit).toMatchObject({ attack: 1 + got.attack, health: 2 + got.health });
    expect(unit.keywords).toEqual(expect.arrayContaining(got.keywords ?? []));
    expect(state.phase).toBe('main');
  });

  it("a hero's power keeps one for the next unit played, and only one at a time", () => {
    const state = newGame(['green-nurture', 'green-nurture']);
    const mine = mineOf(state);
    const there = addUnit(state, state.active, 'sprout-tender');
    mine.mana = 10;
    applyAction(state, { type: 'power' });
    expect(state.draft).toMatchObject({ kind: 'upgrade', unit: null });
    const got = upgrade(state.draft!.options[1]!);
    applyAction(state, { type: 'draft', index: 1 });
    expect(mine.keptUpgrade).toBe(got.id);
    expect(there).toMatchObject({ attack: 1, health: 2 }); // units already there get nothing
    // It lasts past the turn, and no second one can be drafted while it waits.
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    mine.mana = 10;
    expect(canUsePower(state)).toBe(false);
    play(state, 'sprout-tender');
    const base = card('sprout-tender');
    const unit = mine.board.at(-1)!;
    expect(unit).toMatchObject({ attack: base.attack! + got.attack, health: base.health! + got.health });
    expect(unit.keywords).toEqual(expect.arrayContaining(got.keywords ?? []));
    expect(mine.keptUpgrade).toBeUndefined();
    mine.mana = 10;
    expect(canUsePower(state)).toBe(true);
    play(state, 'sprout-tender');
    expect(mine.board.at(-1)).toMatchObject({ attack: base.attack, health: base.health });
  });

  it('can go to a unit drawn from the deck, and waits on it in the hand out of sight', () => {
    const state = newGame(['green-nurture', 'green-nurture']);
    const me = state.active;
    const mine = mineOf(state);
    mine.hand = [];
    mine.deck = ['maul', 'sprout-tender', 'elder-stag', 'maul', 'bloom']; // the top is the end
    play(state, 'beastcall-arrow');
    expect(mine.hand).toEqual(['elder-stag']);
    expect(mine.deck).toEqual(['maul', 'sprout-tender', 'maul', 'bloom']);
    expect(state.draft).toMatchObject({ kind: 'upgrade', cardId: 'elder-stag' });
    const got = upgrade(state.draft!.options[0]!);
    applyAction(state, { type: 'draft', index: 0 });
    expect(handBonus(mine, 0)).toMatchObject({ upgrade: got.id });
    expect(JSON.stringify(viewFor(state, foeOf(state)).players[1])).not.toContain('elder-stag');
    expect(viewFor(state, me).players[0].lasting).toHaveLength(1);
    expect(parseMatch(serializeMatch({ state, level: 'normal' }))!.state).toEqual(state);
    mine.keptUpgrade = 'long-claws'; // one kept by the hero's power goes on top
    play(state, 'elder-stag');
    const [base, claws, unit] = [card('elder-stag'), upgrade('long-claws'), mine.board.at(-1)!];
    expect(unit).toMatchObject({ attack: base.attack! + got.attack + claws.attack, health: base.health! + got.health + claws.health });
    expect(unit.keywords).toEqual(expect.arrayContaining(got.keywords ?? []));
    expect(unit.lasting).toBeUndefined(); // lost if the unit dies, like any upgrade
    expect(mine.lasting).toEqual([]);

    mine.deck = ['maul'];
    play(state, 'beastcall-arrow');
    expect(state.phase).toBe('main'); // no unit left: nothing to draft for
    expect(mine.deck).toEqual(['maul']);
  });

  it('sets off the units that wait for one, once each, wherever it lands', () => {
    const state = newGame(['green-nurture', 'green-nurture']);
    const mine = mineOf(state);
    const elf = addUnit(state, state.active, 'packsworn');
    const theirs = addUnit(state, foeOf(state), 'packsworn');
    const other = addUnit(state, state.active, 'elder-stag');
    const pick = (id: string): void => {
      state.draft!.options[0] = id;
      applyAction(state, { type: 'draft', index: 0 });
    };
    play(state, 'ardensong');
    const bow = mine.artifacts[0]!;
    applyAction(state, { type: 'activate', artifact: bow.uid, target: at(other) });
    expect(elf.attack).toBe(2); // not until it is picked
    pick('thick-hide');
    expect(elf.attack).toBe(3);
    expect(other.health).toBe(card('elder-stag').health! + 3);
    expect(canActivate(state, bow.uid)).toBe(false); // once a turn

    mine.deck = ['sprout-tender'];
    play(state, 'beastcall-arrow');
    pick('thick-hide');
    expect(elf.attack).toBe(4);
    play(state, 'sprout-tender'); // the upgrade it got in the hand has been answered
    expect(elf.attack).toBe(4);

    mine.mana = MAX_MANA;
    applyAction(state, { type: 'power' });
    pick('thick-hide');
    expect(elf.attack).toBe(4); // kept, so no unit has it yet
    play(state, 'sprout-tender');
    expect(elf.attack).toBe(5);

    play(state, 'wild-bounty', at(elf)); // its own counts too
    pick('thick-hide');
    expect(elf).toMatchObject({ attack: 6, health: 6 });
    expect(theirs.attack).toBe(2);
  });

  it('is lost, without a fault, when a trap kills the unit first', () => {
    const state = newGame(['white-legion', 'white-legion']);
    state.players[foeOf(state)].traps = ['hex-snare'];
    play(state, 'outfitted-squire');
    expect(mineOf(state).board).toEqual([]);
    applyAction(state, { type: 'draft', index: 0 });
    expect(state.phase).toBe('main');
  });

  it('keeps to its color', () => {
    for (const def of Object.values(UPGRADES)) for (const k of def.keywords ?? []) expect(keywordAllowed(k, def.faction), def.id).toBe(true);
  });
});

describe('sweeps, copies and control', () => {
  it('sweeps hit both sides', () => {
    const state = newGame(['white-legion', 'white-legion']);
    const small = addUnit(state, state.active, 'field-medic');
    addUnit(state, state.active, 'dawn-seraph');
    addUnit(state, foeOf(state), 'slag-brute');
    play(state, 'level-the-field');
    expect(state.players.flatMap((p) => p.board)).toEqual([small]);
    const big = addUnit(state, foeOf(state), 'canopy-titan');
    play(state, 'creeping-blight');
    expect(state.players.flatMap((p) => p.board)).toEqual([big]);
    expect(big).toMatchObject({ attack: 7, health: 7 });
  });

  it('one black card, and no other, destroys a unit of any size', () => {
    expect(Object.values(CARDS).filter((def) => mechanicsOf(def).includes('destroyAny')).map((def) => def.id)).toEqual(['cold-verdict']);
    const state = newGame(['black-rites', 'green-growth']);
    const titan = addUnit(state, foeOf(state), 'canopy-titan');
    const mine = addUnit(state, state.active, 'field-medic');
    play(state, 'cold-verdict', at(titan));
    expect(state.players.flatMap((p) => p.board)).toEqual([mine]);
  });

  it('copies the plain card, and needs room for it', () => {
    const state = newGame(['blue-slipstream', 'red-rush']);
    const unit = addUnit(state, state.active, 'storm-drake');
    unit.attack = 9;
    play(state, 'second-reflection', at(unit));
    expect(mineOf(state).board[1]).toMatchObject({ cardId: 'storm-drake', attack: card('storm-drake').attack, exhausted: true });
    while (mineOf(state).board.length < MAX_BOARD) addUnit(state, state.active, 'recruit');
    mineOf(state).hand = ['second-reflection'];
    mineOf(state).mana = MAX_MANA;
    expect(canPlay(state, 0)).toBe(false);
  });

  it('takes a small enough enemy unit as it is, unable to attack that turn', () => {
    const state = newGame(['black-barrow', 'red-rush']);
    const foe = foeOf(state);
    const strong = addUnit(state, foe, 'slag-brute');
    const weak = addUnit(state, foe, 'ash-raider');
    weak.health = 1;
    expect(() => play(state, 'binding-debt', at(strong))).toThrow();
    play(state, 'binding-debt', at(weak));
    expect(state.players[foe].board).toEqual([strong]);
    expect(mineOf(state).board).toEqual([weak]);
    expect(weak).toMatchObject({ health: 1, exhausted: true });
  });
});

describe('lands', () => {
  it('sometimes does something instead of giving mana, only from its turn on and never once mana is full', () => {
    let used = 0;
    let turns = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const state = newGame(['red-rush', 'red-rush'], seed);
      for (const player of state.players) player.landId = 'smoking-ridge';
      for (let i = 0; i < 24 && state.winner === null; i++) {
        const next = state.players[foeOf(state)];
        const mana = next.maxMana;
        const mark = state.log.length;
        applyAction(state, { type: 'end' });
        const happened = state.log.slice(mark > 50 ? -3 : mark).some((entry) => entry.text.includes('Smoking Ridge'));
        const own = Math.ceil(state.turn / 2);
        expect(next.maxMana).toBe(Math.min(MAX_MANA, mana + (happened ? 0 : 1)));
        if (own < LANDS['smoking-ridge']!.fromTurn! || mana === MAX_MANA) expect(happened).toBe(false);
        else {
          turns++;
          if (happened) used++;
        }
      }
    }
    expect(used / turns).toBeGreaterThan(0.2);
    expect(used / turns).toBeLessThan(0.4);
  });

  it("fits its color, and every deck's land fits its hero", () => {
    for (const def of Object.values(LANDS)) {
      expect(landBreaks(def), def.id).toEqual([]);
      expect(landText(def)).not.toContain('undefined');
      if (def.effect) expect('target' in def.effect, def.id).toBe(false);
    }
    for (const deck of Object.values(DECKS)) expect(landFits(hero(deck.heroId), LANDS[deck.landId]!), deck.id).toBe(true);
    expect(landFits(HEROES['beatrice']!, LANDS['deep-grove']!)).toBe(false);
  });
});

describe('legendary cards', () => {
  it('are held to one copy in a deck', () => {
    const legends = Object.values(CARDS).filter((def) => def.legendary);
    expect(legends.length).toBeGreaterThan(0);
    for (const def of legends) {
      expect(copyLimit(def)).toBe(1);
      expect(colorBreaks(def), def.id).toEqual([]);
      expect(deckTerms(def).some((t) => t.rule === 'One copy in a deck.')).toBe(true);
    }
    expect(deckBreaks(hero('beatrice'), [{ id: 'vashka-emberborn', count: 2 }], card)).toContain('vashka-emberborn has 2 copies, over 1');
  });
});

describe('hard decks', () => {
  it("are legal decks, one for each ready-made deck and with its hero", () => {
    expect(Object.keys(HARD_DECKS).sort()).toEqual(Object.keys(DECKS).map((id) => `hard-${id}`).sort());
    for (const deck of Object.values(HARD_DECKS)) {
      expect(deckBreaks(hero(deck.heroId), deck.cards, card), deck.id).toEqual([]);
      expect(landFits(hero(deck.heroId), LANDS[deck.landId]!), deck.id).toBe(true);
      expect(deck.heroId).toBe(DECKS[deck.id.replace('hard-', '')]!.heroId);
    }
  });
});

describe('daily goals', () => {
  const tally = { unit: 0, spell: 0, trap: 0, artifact: 0, uses: 0, sprung: 0 };

  it('are three different ones a day, the same all day, at most one asking for a color', () => {
    const seen = new Set<string>();
    for (let d = 1; d <= 60; d++) {
      const goals = goalsFor(`day ${d}`);
      expect(goals).toEqual(goalsFor(`day ${d}`));
      expect(new Set(goals.list.map((g) => g.id)).size).toBe(GOALS_A_DAY);
      expect(goals.list.filter((g) => /^win-[a-z]/.test(g.id)).length).toBeLessThanOrEqual(1);
      for (const g of goals.list) seen.add(g.id);
    }
    expect(seen.size).toBe(GOALS.length);
  });

  it('pay once when finished, and start over the next day', () => {
    const profile = newProfile();
    profile.goals = { day: 'today', list: [{ id: 'units-20', progress: 0 }, { id: 'win-red', progress: 0 }] };
    const report = { result: 'win' as const, colors: ['blue' as const], tally: { ...tally, unit: 12 } };
    expect(payMatch(profile, report, 'normal', 'today').goals).toEqual([]);
    const gold = profile.gold;
    const pay = payMatch(profile, report, 'normal', 'today');
    expect(pay.goals.map((g) => g.text)).toEqual([goalDef('units-20')!.text]);
    expect(profile.gold).toBe(gold + pay.gold + goalDef('units-20')!.gold);
    expect(payMatch(profile, report, 'normal', 'today').goals).toEqual([]);
    expect(refreshGoals(profile, 'today')).toBe(false);
    expect(refreshGoals(profile, 'tomorrow')).toBe(true);
    expect(profile.goals.list.every((g) => g.progress === 0)).toBe(true);
  });

  it('count what the player did over the whole match', () => {
    const state = newGame(['red-rush', 'red-rush']);
    const player = mineOf(state);
    play(state, 'cinder-imp');
    play(state, 'flash-powder');
    applyAction(state, { type: 'end' });
    applyAction(state, { type: 'end' });
    expect(player.tally).toMatchObject({ unit: 1, spell: 1, trap: 0 });
  });
});

describe('saving', () => {
  it('reads a match back exactly and carries on, and drops one it cannot trust', () => {
    const state = newGame(['green-nurture', 'green-nurture'], 5);
    play(state, 'wild-bounty', at(addUnit(state, state.active, 'sprout-tender')));
    const back = parseMatch(serializeMatch({ state, level: 'hard' }))!;
    expect(back).toEqual({ state, level: 'hard' });
    expect(applyAction(back.state, { type: 'draft', index: 0 })).toEqual(applyAction(state, { type: 'draft', index: 0 }));
    state.players[0].deck.push('no-such-card');
    expect(parseMatch(serializeMatch({ state, level: 'hard' }))).toBeNull();
    expect(parseMatch('{')).toBeNull();
    expect(parseMatch('{}')).toBeNull();
    expect(parseMatch(null)).toBeNull();
  });

  it('moves a profile and decks in a backup, whatever the deck is called, and refuses a damaged one', () => {
    const profile = newProfile();
    profile.gold = 777;
    const deck = { ...newDeck(hero('beatrice'), []), name: 'Größe 火' };
    const code = makeBackup(profile, [deck]);
    expect(readBackup(` ${code.slice(0, 40)}\n${code.slice(40)} `)).toEqual({ profile, decks: [deck] });
    expect(readBackup(code.slice(0, -30))).toBeNull();
    expect(readBackup('hello')).toBeNull();
    expect(readBackup('')).toBeNull();
  });
});

describe('what happened by itself', () => {
  const start = (heroId: string): GameState => {
    const state = newGame(['black-barrow', 'red-rush']);
    const me = state.players[state.active];
    Object.assign(me, { heroId, mana: 9, maxMana: 9, board: [], traps: [] });
    Object.assign(state.players[foeOf(state)], { board: [], traps: [], landId: 'open-ground' });
    return state;
  };

  it('is noted for a screen to show, and forgotten with the next action', () => {
    const state = start('beatrice');
    const p = state.active;
    state.attacked = true;
    applyAction(state, { type: 'end' });
    expect(state.fired).toEqual([{ player: p, by: 'passive' }]);
    applyAction(state, { type: 'end' });
    expect(state.fired).toEqual([]);
  });

  it('names the unit a passive was about, and the unit that answered', () => {
    const state = start('grave-warden');
    const p = state.active;
    const dead = addUnit(state, p, 'grave-rat');
    dead.keywords = [];
    dead.health = 0;
    const chanter = addUnit(state, p, 'cinder-chanter');
    state.players[p].hand = ['quick-study'];
    applyAction(state, { type: 'play', handIndex: 0 });
    expect(state.fired).toEqual([{ player: p, by: 'unit', uid: chanter.uid }, { player: p, by: 'passive', uid: dead.uid }]);
    const seen = viewFor(state, foeOf(state)).fired;
    expect(seen.map((f) => f.player)).toEqual([1, 1]);
  });
});

describe('a recorded match', () => {
  it('plays again to the same end, also when it was left and picked up halfway', () => {
    const decks: [typeof DECKS[string], typeof DECKS[string]] = [DECKS['red-volley']!, DECKS['green-growth']!];
    let state = createGame(decks, 11);
    let record = newRecord({ id: '00000000-0000-4000-8000-000000000000', at: 1, version: 'x', level: 'normal', decks, seed: 11 });
    for (let i = 0; state.winner === null && i < 2000; i++) {
      const action = chooseAction(state, i % 2 ? AI_STYLES.red! : AI_STYLES.green!);
      const { turn } = state;
      applyAction(state, action);
      writeDown(record, turn, action, [{ player: 0, text: 'x', secret: false }]);
      if (i === 20) {
        const back = parseMatch(serializeMatch({ state, level: 'normal', record }))!;
        [state, record] = [back.state, back.record!];
      }
    }
    expect(state.winner).not.toBeNull();
    expect(isRecord(record)).toBe(false);
    closeRecord(record, state);
    const sent: unknown = JSON.parse(JSON.stringify(record));
    if (!isRecord(sent)) throw new Error('not a record');
    const again = replay(sent);
    expect([again.winner, again.turn, again.players.map((p) => p.health)]).toEqual([state.winner, state.turn, state.players.map((p) => p.health)]);
    expect(sent.end!.result).toBe(state.winner === 0 ? 'win' : 'loss');
  });

  it('left before its end counts as given up', () => {
    const state = createGame(['red-volley', 'green-growth'], 1);
    const record = newRecord({ id: 'x', at: 1, version: 'x', level: 'normal', decks: [DECKS['red-volley']!, DECKS['green-growth']!], seed: 1 });
    closeRecord(record, state);
    expect(record.end!.result).toBe('gave-up');
  });
});
