// Converts a card list (CSV, or tab-separated as pasted from a sheet) into card JSON in content/imported-cards.json.
// The first row must be the headers; columns are found by name, in any order: Image, Rarity, Color, Cost, Title,
// Power, Health, Type, SubType, Text, Exp, Legendary, Land Average Percentage to Hit. Only Color, Title and Type are required.
// The game doesn't load the output: rules text is kept as `text`, to be turned into effects by hand.
// Usage: npx tsx scripts/import-cards.ts <file>
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KEYWORD_NAMES } from '../src/game/content';

const COLORS: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };
const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const KEYWORDS = new Map(Object.keys(KEYWORD_NAMES).map((k) => [letters(k), k]));

/** Splits delimited text into rows. Quoted fields may hold the delimiter, line breaks and doubled quotes. */
function parseRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      rows.push([...row, field]);
      row = [];
      field = '';
    } else field += c;
  }
  if (quoted) throw new Error('A quoted field is never closed');
  if (field || row.length) rows.push([...row, field]);
  return rows.map((r) => r.map((f) => f.trim())).filter((r) => r.some(Boolean));
}

function wholeNumber(value: string, column: string): number | undefined {
  if (!value) return undefined;
  if (!/^\d+$/.test(value)) throw new Error(`${column} "${value}" isn't a whole number`);
  return Number(value);
}

function toCard(row: string[], headers: string[]) {
  if (row.length > headers.length) throw new Error(`${row.length} columns, but there are ${headers.length} headers`);
  const get = (header: string) => row[headers.indexOf(header)] ?? '';
  const color = get('color');
  const name = get('title');
  const type = get('type');
  const legendary = get('legendary').toUpperCase();
  if (!['', 'Y', 'N'].includes(legendary)) throw new Error(`legendary "${legendary}" isn't Y, N or empty`);
  if (!name || !type) throw new Error('title or type is empty');
  const factions = [...color].map((c) => COLORS[c]);
  if (!factions.length || factions.length > 2 || factions.includes(undefined)) throw new Error(`unknown color "${color}"`);

  // A line made only of keywords ("Ward,Flying") becomes keywords; every other line stays as text.
  const keywords: string[] = [];
  const text: string[] = [];
  for (const line of get('text').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const found = line.split(',').map((w) => KEYWORDS.get(letters(w)));
    if (found.every((k) => k !== undefined)) keywords.push(...found);
    else text.push(line);
  }

  return {
    id: name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    name,
    faction: factions[0],
    secondFaction: factions[1],
    type: type.toLowerCase() === 'creature' ? 'unit' : type.toLowerCase(),
    subtype: get('subtype') || undefined,
    rarity: get('rarity') || undefined,
    legendary: legendary === 'Y' || undefined,
    cost: wholeNumber(get('cost'), 'cost'),
    attack: wholeNumber(get('power'), 'power'),
    health: wholeNumber(get('health'), 'health'),
    keywords: keywords.length ? keywords : undefined,
    text: text.join('\n') || undefined,
    set: get('exp') || undefined,
    landHitPercent: wholeNumber(get('landaveragepercentagetohit'), 'land percentage'),
    image: get('image') || undefined,
  };
}

const input = process.argv[2];
if (!input) {
  console.error('Usage: npx tsx scripts/import-cards.ts <file>');
  process.exit(1);
}
const source = readFileSync(input, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const rows = parseRows(source, source.split('\n')[0]!.includes('\t') ? '\t' : ',');
const headers = (rows.shift() ?? []).map(letters);
const missing = ['color', 'title', 'type'].filter((h) => !headers.includes(h));
if (missing.length) {
  console.error(`The first row must be the headers. Missing: ${missing.join(', ')}`);
  process.exit(1);
}

const used = new Set<string>();
const problems: string[] = [];
const cards = rows.flatMap((row) => {
  try {
    const card = toCard(row, headers);
    const base = card.id;
    for (let n = 2; used.has(card.id); n++) card.id = `${base}-${n}`;
    if (card.id !== base) console.warn(`Repeated title "${card.name}": saved as ${card.id}`);
    used.add(card.id);
    return [card];
  } catch (error) {
    problems.push(`${row.join(' | ')}\n    ${(error as Error).message}`);
    return [];
  }
});
if (problems.length || !cards.length) {
  console.error(`Nothing written. ${problems.length} bad rows:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
const output = fileURLToPath(new URL('../content/imported-cards.json', import.meta.url));
writeFileSync(output, `[\n${cards.map((c) => `  ${JSON.stringify(c)}`).join(',\n')}\n]\n`);
console.log(`Wrote ${cards.length} cards to ${output}`);
