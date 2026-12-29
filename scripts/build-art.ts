// Collects the pictures content/art.json names into src/ui/icons.json, so the game ships only the ones it uses.
// The pictures are from game-icons.net (CC BY 3.0); the Settings screen credits them, which the license asks for.
// Usage: npm run art    (after changing content/art.json)
import { readFileSync, writeFileSync } from 'node:fs';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown;
const art = read('content/art.json') as Record<string, Record<string, string>>;
const { icons } = read('node_modules/@iconify-json/game-icons/icons.json') as { icons: Record<string, { body: string }> };

const used = [...new Set(Object.values(art).flatMap((group) => Object.values(group)))].sort();
const missing = used.filter((name) => !icons[name]);
if (missing.length > 0) throw new Error(`No such picture: ${missing.join(', ')}`);
writeFileSync('src/ui/icons.json', `{\n${used.map((name) => `${JSON.stringify(name)}: ${JSON.stringify(icons[name]!.body)}`).join(',\n')}\n}\n`);
console.log(`${used.length} pictures`);
