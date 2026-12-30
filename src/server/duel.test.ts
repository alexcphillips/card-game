import { describe, expect, it } from 'vitest';
import { AI_STYLES, chooseAction } from '../game/ai';
import { decider, other } from '../game/engine';
import type { PlayerId } from '../game/types';
import { HIDDEN, readAction, turnAction, viewFor } from '../game/view';
import { TURN_MS } from '../online/protocol';
import type { RoomEvent } from '../online/protocol';
import { act, concede, newDuel, timeUp } from './duel';
import type { DuelSave, Outbox } from './duel';

const NOW = 1_000_000;
const open = (seed = 5): DuelSave => newDuel(['ann', 'bob'], ['blue-control', 'white-legion'], seed, NOW);
const started = (seed = 5): DuelSave => {
  const duel = open(seed);
  act(duel, 1, { type: 'mulligan', replace: [] }, NOW);
  act(duel, 0, { type: 'mulligan', replace: [] }, NOW);
  return duel;
};
const events = (out: Outbox | null, to: PlayerId): RoomEvent[] => (out ?? []).filter((o) => o.to === to).map((o) => o.message as RoomEvent);

describe('what a player is told', () => {
  it('never holds a card the player may not know', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const duel = started(seed);
      for (let i = 0; i < 400 && duel.state.winner === null; i++) {
        const p = decider(duel.state);
        const action = chooseAction(duel.state, AI_STYLES.blue!, 'easy');
        // The computer numbers players as the server does; a player sends it their own way round.
        const before = duel.state;
        const out = act(duel, p, turnAction(action, p), NOW);
        expect(out).not.toBeNull();
        for (const me of [0, 1] as const) {
          const view = viewFor(duel.state, me);
          const foe = duel.state.players[other(me)];
          expect(new Set([...view.players[1].hand, ...view.players[1].deck, ...view.players[0].deck].filter((id) => id !== HIDDEN)).size).toBe(0);
          expect(view.players[1].traps).toEqual([]);
          expect(view.players[1].hand.length).toBe(foe.hand.length + foe.traps.length);
          expect(view.players[1].played.trap + view.players[1].tally.trap + view.rng).toBe(0);
          expect(view.log.some((e) => e.player === 1 && e.secret)).toBe(false);
          expect(view.players[0].hand).toEqual(duel.state.players[me].hand);
          if (duel.state.active !== me) expect(view.draft).toBeNull();
        }
        const told = events(out, other(p));
        const trapSet = duel.state.players[p].traps.length > before.players[p].traps.length;
        if (trapSet || action.type === 'disarm') expect(told).toEqual([]);
        else {
          expect(told[0]!.who).toBe(1);
          if (action.type === 'draft') expect(told[0]!.action).toEqual({ type: 'draft', index: 0 });
          expect(told[0]!.news.every((e) => !(e.player === 1 && e.secret))).toBe(true);
        }
      }
      expect(duel.state.winner).not.toBeNull();
    }
  });

  it('is numbered from their own side', () => {
    const duel = started();
    const [a, b] = [viewFor(duel.state, 0), viewFor(duel.state, 1)];
    expect([a.players[0].heroId, b.players[0].heroId]).toEqual(['tide-seer', 'dawn-marshal']);
    expect(a.active).toBe(other(b.active));
    concede(duel, 0, NOW);
    expect([viewFor(duel.state, 0).winner, viewFor(duel.state, 1).winner]).toEqual([1, 0]);
    expect(turnAction({ type: 'power', target: { kind: 'hero', player: 1 } }, 1)).toEqual({ type: 'power', target: { kind: 'hero', player: 0 } });
  });
});

describe('playing in turn', () => {
  it('takes both opening hands in any order, and starts once both are in', () => {
    const duel = open();
    const early = act(duel, 1, { type: 'mulligan', replace: [0] }, NOW)!;
    expect(early.map((o) => o.to)).toEqual([1]);
    expect(decider(early[0]!.message.type === 'state' ? early[0]!.message.view : duel.state)).toBe(1);
    expect(act(duel, 1, { type: 'mulligan', replace: [] }, NOW)).toBeNull();
    expect(act(duel, 0, { type: 'mulligan', replace: [] }, NOW)!.map((o) => o.to)).toEqual([0, 1]);
    expect(duel.state.phase).toBe('main');
  });

  it('refuses what is not a player\'s to do, and leaves the match as it was', () => {
    const duel = started();
    const before = structuredClone(duel.state);
    const p = duel.state.active;
    expect(act(duel, other(p), { type: 'end' }, NOW)).toBeNull();
    expect(act(duel, p, { type: 'play', handIndex: 99 }, NOW)).toBeNull();
    expect(act(duel, p, { type: 'attack', attackers: [12345] }, NOW)).toBeNull();
    expect(duel.state).toEqual(before);
  });

  it('reads only whole actions from the network', () => {
    for (const bad of [null, 'end', {}, { type: 'play' }, { type: 'play', handIndex: '0' }, { type: 'play', handIndex: 0, target: { kind: 'hero', player: 2 } }, { type: 'attack', attackers: 'x' }, { type: 'block', blocks: [{ blocker: 1 }] }, { type: 'mulligan', replace: [-1] }]) {
      expect(readAction(bad)).toBeNull();
    }
    expect(readAction({ type: 'end', extra: 1 })).toEqual({ type: 'end' });
  });
});

describe('the clock', () => {
  it('ends a turn nobody plays, and not a moment sooner', () => {
    const duel = started();
    const p = duel.state.active;
    expect(timeUp(duel, NOW + TURN_MS - 1)).toEqual([]);
    const out = timeUp(duel, NOW + TURN_MS);
    expect(events(out, p)[0]).toMatchObject({ action: { type: 'end' }, who: 0 });
    expect(duel.state.active).toBe(other(p));
    // The next player's time starts once they have seen the turn end.
    expect(duel.deadline).toBeGreaterThan(NOW + 2 * TURN_MS);
  });

  it('is not wound up again by playing', () => {
    const duel = started();
    const p = duel.state.active;
    duel.state.players[p].hand = ['field-medic'];
    duel.state.players[p].mana = 10;
    act(duel, p, { type: 'play', handIndex: 0 }, NOW + 20_000);
    expect(duel.deadline).toBe(NOW + TURN_MS);
  });

  it('keeps the opening hands and blocks nothing when time runs out', () => {
    const duel = open();
    timeUp(duel, NOW + TURN_MS);
    expect(duel.state.phase).toBe('main');
    // Nobody plays at all: the match still comes to an end by itself.
    let now = NOW;
    for (let i = 0; i < 300 && duel.state.winner === null; i++) timeUp(duel, (now = duel.deadline));
    expect(duel.state.winner).not.toBeNull();
    expect(now).toBeGreaterThan(NOW);
  });

  it('gives an attacker the rest of their turn back after the blocks', () => {
    for (let seed = 1; seed < 40; seed++) {
      const duel = started(seed);
      let now = NOW;
      for (let i = 0; i < 200 && duel.state.winner === null; i++) {
        const p = decider(duel.state);
        const was = duel.state.phase;
        const turn = duel.state.turn;
        now += 100;
        act(duel, p, turnAction(chooseAction(duel.state, AI_STYLES.white!, 'normal'), p), now);
        if (was === 'block' && duel.state.phase === 'main' && duel.state.turn === turn && duel.state.winner === null) {
          expect(duel.deadline - now).toBeGreaterThanOrEqual(10_000);
          return;
        }
      }
    }
    throw new Error('No attack was ever blocked');
  });
});
