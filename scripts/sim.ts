// Balance check: plays AI-against-AI matches between two decks and prints win rates.
// Usage: npm run sim -- [games] [deckA deckB]   (every pairing when no decks are named)
import { AI_STYLES, playOut } from '../src/game/ai';
import { DECKS, deck, hero } from '../src/game/content';
import { createGame } from '../src/game/engine';

const games = Number(process.argv[2] ?? 2000);
const styleOf = (deckId: string) => AI_STYLES[hero(deck(deckId).heroId).faction]!;

function run(deckA: string, deckB: string): void {
  let winsA = 0;
  let winsB = 0;
  let draws = 0;
  let turns = 0;
  const firstWins = { first: 0, second: 0 };
  const byLength = new Map<string, { a: number; n: number }>();

  for (let seed = 1; seed <= games; seed++) {
    const start = createGame([deckA, deckB], seed);
    const first = start.active;
    const end = playOut(start, [styleOf(deckA), styleOf(deckB)]);
    turns += end.turn;
    if (end.winner === 0) winsA++;
    else if (end.winner === 1) winsB++;
    else draws++;
    if (end.winner === first) firstWins.first++;
    else if (end.winner !== 'draw' && end.winner !== null) firstWins.second++;
    // A "round" is one turn each.
    const rounds = Math.ceil(end.turn / 2);
    const band = rounds <= 6 ? 'rounds 1-6' : rounds <= 9 ? 'rounds 7-9' : 'rounds 10+';
    const row = byLength.get(band) ?? { a: 0, n: 0 };
    row.n++;
    if (end.winner === 0) row.a++;
    byLength.set(band, row);
  }

  const pct = (n: number, of: number) => `${((100 * n) / of).toFixed(1)}%`;
  console.log(`${games} matches, ${deckA} against ${deckB}`);
  console.log(`  ${deckA}: ${pct(winsA, games)}   ${deckB}: ${pct(winsB, games)}   draws: ${pct(draws, games)}`);
  console.log(`  going first wins ${pct(firstWins.first, firstWins.first + firstWins.second)}`);
  console.log(`  average length: ${(turns / games / 2).toFixed(1)} rounds`);
  for (const band of ['rounds 1-6', 'rounds 7-9', 'rounds 10+']) {
    const row = byLength.get(band);
    if (row) console.log(`  ended in ${band}: ${pct(row.n, games)} of matches, ${deckA} won ${pct(row.a, row.n)}`);
  }
}

const named = process.argv.slice(3, 5);
if (named.length === 2) run(named[0]!, named[1]!);
else {
  const ids = Object.keys(DECKS);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) run(ids[i]!, ids[j]!);
}
