// Prints one AI-against-AI match turn by turn, for reading how the decks and the AI play.
// Usage: npx tsx scripts/trace.ts <deckA> <deckB> [seed]
import { AI_STYLES, chooseAction } from '../src/game/ai';
import { card, deck, hero } from '../src/game/content';
import { applyAction, createGame, decider } from '../src/game/engine';

const [deckA = 'red-rush', deckB = 'green-growth', seed = '1'] = process.argv.slice(2);
const names = [deckA, deckB];
const styles = names.map((id) => AI_STYLES[hero(deck(id).heroId).faction]!);
const state = createGame([deckA, deckB], Number(seed));
let shown = 0;
let turn = 0;
while (state.winner === null && state.turn < 200) {
  if (state.phase === 'main' && state.turn !== turn) {
    turn = state.turn;
    const line = state.players
      .map((p, i) => `${names[i]} ${p.health}hp ${p.maxMana}m [${p.board.map((u) => `${card(u.cardId).name} ${u.attack}/${u.health}`).join(', ')}]`)
      .join('  |  ');
    console.log(`\n-- turn ${turn} (${names[state.active]}): ${line}`);
  }
  applyAction(state, chooseAction(state, styles[decider(state)]!));
  for (; shown < state.log.length; shown++) console.log(`   ${names[state.log[shown]!.player]} ${state.log[shown]!.text}`);
}
console.log(`\nwinner: ${state.winner === 'draw' || state.winner === null ? 'draw' : names[state.winner]}`);
