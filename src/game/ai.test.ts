import { describe, expect, it } from 'vitest';
import { AI_STYLES, chooseAction, playOut } from './ai';
import { DECKS, hero } from './content';
import { applyAction, cloneState, createGame, decider } from './engine';
import type { GameState } from './types';

/** Every pairing of decks is played out, which outgrows the default as decks are added. */
const AI_MATCHES_TIMEOUT_MS = 60_000;
const styleOf = (deckId: string) => AI_STYLES[hero(DECKS[deckId]!.heroId).faction]!;

function started(decks: [string, string], seed = 1): GameState {
  const state = createGame(decks, seed);
  applyAction(state, { type: 'mulligan', replace: [] });
  applyAction(state, { type: 'mulligan', replace: [] });
  return state;
}

describe('ai', () => {
  it('picks a drafted card, and uses an artifact that gives cards', () => {
    const state = started(['blue-control', 'blue-control']);
    for (const id of ['harbor-ledger', 'seers-orb']) {
      const player = state.players[state.active];
      player.hand = [];
      player.mana = 0;
      player.artifacts = [{ uid: state.nextUid++, cardId: id, charges: 2, used: false }];
      const use = chooseAction(state, AI_STYLES.blue!);
      expect(use.type, id).toBe('activate');
      applyAction(state, use);
      if (state.phase === 'draft') applyAction(state, chooseAction(state, AI_STYLES.blue!));
      expect(player.hand).toHaveLength(1);
    }
  });

  it('plays whole matches to a result with every pairing of decks', () => {
    const ids = Object.keys(DECKS);
    for (let seed = 1; seed <= 3; seed++) {
      for (const a of ids) {
        for (const b of ids) {
          if (a >= b) continue;
          const styles = [a, b].map((id) => AI_STYLES[hero(DECKS[id]!.heroId).faction]!) as [(typeof AI_STYLES)[string], (typeof AI_STYLES)[string]];
          const end = playOut(createGame([a, b], seed), styles);
          expect(end.winner, `${a} against ${b}, seed ${seed}`).not.toBeNull();
        }
      }
    }
  }, AI_MATCHES_TIMEOUT_MS);

  it('leaves the match alone while it thinks, and plays the same way from the same match', () => {
    const state = started(['blue-control', 'red-rush'], 9);
    for (let i = 0; i < 40 && state.winner === null; i++) {
      const before = cloneState(state);
      const action = chooseAction(state, AI_STYLES.red!, 'hard');
      expect(state).toEqual(before);
      expect(chooseAction(state, AI_STYLES.red!, 'hard')).toEqual(action);
      applyAction(state, action);
    }
  });

  it("does not change its mind over what it can't see: the other hand, their traps, the order of the decks", () => {
    // Everything hidden is reshuffled in the AI's copy, so its score for the visible board can't depend on it.
    const state = started(['red-rush', 'blue-control'], 3);
    const me = decider(state);
    const foe = state.players[me === 0 ? 1 : 0];
    state.players[me].hand = ['cinder-imp'];
    foe.hand = [];
    foe.traps = ['negate'];
    const armed = chooseAction(state, AI_STYLES.red!, 'hard');
    foe.traps = [];
    foe.hand = ['negate'];
    expect(chooseAction(state, AI_STYLES.red!, 'hard')).toEqual(armed);
  });
});
