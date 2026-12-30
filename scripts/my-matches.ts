// Reads the recorded matches against the computer from the live game and sets them beside what the computer does with
// the same decks. The player whose matches are kept is named in wrangler.jsonc.
// Usage: npx tsx scripts/my-matches.ts                every deck played, then the matches, newest last
//        npx tsx scripts/my-matches.ts --show 3       one match, turn by turn, by its number in that list
//        --from <address>                             another server than the live one
// It needs the server's RECORDS_KEY, from .dev.vars or the environment.
import { existsSync, readFileSync } from 'node:fs';
import { AI_STYLES, LEVEL_NAMES, playOut } from '../src/game/ai';
import type { Level } from '../src/game/ai';
import { card, hero } from '../src/game/content';
import { createGame } from '../src/game/engine';
import { isRecord, replay } from '../src/game/record';
import type { MatchRecord } from '../src/game/record';
import type { DeckDef } from '../src/game/types';

const LIVE = 'https://card-game.alexphillipsdev.workers.dev';
/** How long the computer plays the same pairings, in all. */
const COMPARE_MS = 40_000;
/** A match given up this early was started over, not lost. */
const RESTART_TURNS = 4;

const option = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const key = process.env.RECORDS_KEY ?? (existsSync('.dev.vars') ? /^RECORDS_KEY="?([^"\n]+)/m.exec(readFileSync('.dev.vars', 'utf8'))?.[1] : undefined);
if (!key) throw new Error('No RECORDS_KEY in .dev.vars or the environment');

const records: MatchRecord[] = [];
for (let after: number | null = 0; after !== null; ) {
  const answer = await fetch(`${option('--from') ?? LIVE}/api/played?after=${after}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!answer.ok) throw new Error(`The server said ${answer.status}`);
  const page = (await answer.json()) as { last: number | null; records: unknown[] };
  records.push(...page.records.filter(isRecord));
  after = page.last;
}

const rounds = (r: MatchRecord): number => Math.ceil(r.end!.turn / 2);
const percent = (won: number, of: number): string => `${Math.round((100 * won) / of)}%`;
/** The range the true win rate is likely in (95%, Wilson). Few matches say little, and this shows how little. */
function range(won: number, of: number): string {
  const [p, z] = [won / of, 1.96];
  const middle = p + (z * z) / (2 * of);
  const wide = z * Math.sqrt((p * (1 - p)) / of + (z * z) / (4 * of * of));
  const at = (x: number): number => Math.round((100 * x) / (1 + (z * z) / of));
  return `${at(middle - wide)}-${at(middle + wide)}%`;
}

const show = option('--show');
if (show !== undefined) {
  const record = records[Number(show) - 1];
  if (!record) throw new Error(`There are ${records.length} matches`);
  const [mine, theirs] = record.decks;
  console.log(`${mine.name} against ${theirs.name}, ${LEVEL_NAMES[record.level]}: ${record.end!.result}, health ${record.end!.health.join(' to ')}`);
  let turn = 0;
  for (const line of record.story) {
    if (line.turn !== turn) console.log(`\n-- turn ${(turn = line.turn)}`);
    console.log(`   ${line.player === 0 ? 'player  ' : 'computer'} ${line.text}`);
  }
  try {
    const end = replay(record);
    const same = end.turn === record.end!.turn && end.players[0].health === record.end!.health[0] && end.players[1].health === record.end!.health[1];
    console.log(same ? '\nIt plays again the same with the cards as they are now.' : '\nThe cards or rules have changed since: it no longer plays the same.');
  } catch {
    console.log('\nThe cards or rules have changed since: it can no longer be played again.');
  }
  process.exit(0);
}

const counted = records.filter((r) => r.end!.result !== 'gave-up' || r.end!.turn > RESTART_TURNS);
console.log(`${records.length} matches, ${records.length - counted.length} of them started over at once and not counted\n`);

const groups = new Map<string, MatchRecord[]>();
for (const r of counted) {
  const same = `${r.level}|${r.decks[0].id}`;
  groups.set(same, [...(groups.get(same) ?? []), r]);
}
const style = (d: DeckDef) => AI_STYLES[hero(d.heroId).faction]!;
for (const list of [...groups.values()].sort((a, b) => b.length - a.length)) {
  const { level, decks } = list[0]!;
  const won = list.filter((r) => r.end!.result === 'win').length;
  // The computer in the player's place, against the same decks as often as they were met, thinking as well as it can.
  const until = Date.now() + COMPARE_MS / groups.size;
  let [wins, played] = [0, 0];
  for (let seed = 1; Date.now() < until; seed++) {
    for (const r of list) {
      const levels: [Level, Level] = ['normal', level];
      if (playOut(createGame(r.decks, seed), [style(r.decks[0]), style(r.decks[1])], 200, levels).winner === 0) wins++;
      played++;
    }
  }
  console.log(`${decks[0].name} (${hero(decks[0].heroId).name}), ${LEVEL_NAMES[level]}: won ${won} of ${list.length}, ${percent(won, list.length)} (likely ${range(won, list.length)}). The computer with it: ${percent(wins, played)}. ${(list.reduce((n, r) => n + rounds(r), 0) / list.length).toFixed(1)} rounds`);

  // Which cards were played in wins and in losses.
  const cards = new Map<string, [number, number]>();
  for (const r of list) {
    const names = new Set(r.decks[0].cards.map((c) => card(c.id).name));
    for (const name of new Set(r.story.filter((l) => l.player === 0).map((l) => /^played (.+?)(?: on .+)?$/.exec(l.text)?.[1] ?? '').filter((n) => names.has(n)))) {
      const seen = cards.get(name) ?? [0, 0];
      seen[r.end!.result === 'win' ? 0 : 1]++;
      cards.set(name, seen);
    }
  }
  if (list.length >= 5) console.log(`   played in wins-losses: ${[...cards].sort((a, b) => b[1][0] - b[1][1] - (a[1][0] - a[1][1])).map(([name, [w, l]]) => `${name} ${w}-${l}`).join(', ')}`);
}
console.log('');
records.forEach((r, i) => console.log(`${String(i + 1).padStart(3)}  ${new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')}  ${r.end!.result.padEnd(7)}  ${r.decks[0].name} against ${r.decks[1].name}, ${LEVEL_NAMES[r.level]}, ${rounds(r)} rounds, health ${r.end!.health.join(' to ')}`));
