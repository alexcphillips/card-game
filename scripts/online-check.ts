// Plays accounts, friends and a whole friend match against a running server, as two devices would, and tries what a
// cheat would try. Start one with `npm run dev:server`, then: npx tsx scripts/online-check.ts [address]
// It makes two new players each time, so point it at your own computer, not at the live game.
import { AI_STYLES, chooseAction } from '../src/game/ai';
import { newProfile, serializeProfile } from '../src/game/collection';
import { serializeSavedDecks } from '../src/game/saved-decks';
import { DECKS } from '../src/game/content';
import { decider } from '../src/game/engine';
import type { GameState } from '../src/game/types';
import type { FromRoom, Me, Social } from '../src/online/protocol';
import { VERSION } from '../src/online/protocol';

const base = process.argv[2] ?? 'http://localhost:5195';
let failed = 0;
const check = (what: string, ok: boolean, saw: unknown = ''): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` ${JSON.stringify(saw)}`}`);
};
const until = async (what: string, is: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms;
  while (!is() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  check(what, is());
};

class Player {
  cookie = '';
  social: Social | null = null;
  lobby?: WebSocket;
  room?: WebSocket;
  view: GameState | null = null;
  refused = 0;
  heard: FromRoom[] = [];
  constructor(readonly name: string) {}

  async call(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: any }> {
    const answer = await fetch(`${base}/api${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: this.cookie, 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const cookie = answer.headers.get('set-cookie');
    if (cookie) this.cookie = cookie.split(';')[0]!;
    return { status: answer.status, data: await answer.json().catch(() => null) };
  }
  open(path: string, hear: (message: any) => void, version = VERSION): WebSocket {
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api${path}?v=${version}`, { headers: { cookie: this.cookie } } as never);
    ws.onmessage = (e) => e.data !== 'pong' && hear(JSON.parse(e.data as string));
    return ws;
  }
  goOnline(): void {
    this.lobby = this.open('/lobby', (m: Social) => (this.social = m));
  }
  join(id: string): void {
    this.room = this.open(`/match/${id}`, (m: FromRoom) => {
      this.heard.push(m);
      if (m.type === 'state' || m.type === 'event') this.view = m.view;
      if (m.type === 'refused') this.refused++;
    });
  }
  act(action: unknown): void {
    this.room!.send(JSON.stringify({ type: 'act', action }));
  }
}

const tag = Date.now().toString(36).slice(-6);
const a = new Player(`Ann_${tag}`);
const b = new Player(`Bob_${tag}`);
const c = new Player(`Cat_${tag}`);
const save = { profile: serializeProfile(newProfile()), decks: serializeSavedDecks([]) };

check('a short password is refused', (await a.call('/register', { name: a.name, password: 'short', save })).data.error === 'bad-password');
check('a bad name is refused', (await a.call('/register', { name: 'a b', password: 'long enough', save })).data.error === 'bad-name');
for (const p of [a, b, c]) {
  const made = await p.call('/register', { name: p.name, password: 'long enough', save });
  check(`${p.name} is made`, made.status === 200 && (made.data as Me).name === p.name && p.cookie !== '', made);
}
check('a taken name is refused, in any case', (await new Player('x').call('/register', { name: a.name.toUpperCase(), password: 'long enough', save })).data.error === 'name-taken');
check('a wrong password is refused', (await new Player('x').call('/login', { name: a.name, password: 'not that one' })).data.error === 'wrong-login');
check('another site is refused', (await a.call('/friends/ask', { name: b.name }, { origin: 'https://example.com' })).status === 403);

// The same account on two devices.
const second = new Player(a.name);
const me = (await second.call('/login', { name: a.name, password: 'long enough' })).data as Me;
const wrote = await a.call('/save', { rev: me.rev, save: me.save });
check('a save is taken', wrote.status === 200 && wrote.data.rev > me.rev, wrote);
const stale = await second.call('/save', { rev: me.rev, save: me.save });
check('an older device gets the newer save instead', stale.status === 409 && stale.data.rev === wrote.data.rev, stale);

// Matches against the computer are kept for one player only, and read only with the key.
const played = { id: crypto.randomUUID(), at: Date.now(), version: VERSION, level: 'normal', decks: [DECKS['red-volley'], DECKS['green-growth']], seed: 1, actions: [], story: [], end: { result: 'win', turn: 9, health: [5, 0] } };
check("nobody else's matches are taken", me.recorded === false && (await a.call('/played', played)).status === 400);
const admin = new Player('admin');
const known = await admin.call('/register', { name: admin.name, password: 'long enough', save });
const adminMe = known.status === 200 ? known : await admin.call('/login', { name: admin.name, password: 'long enough' });
check('the recorded player is told so', (adminMe.data as Me).recorded === true, adminMe);
check('a match that is not one is refused', (await admin.call('/played', { ...played, end: null })).status === 400);
check('their match is taken, and once when sent twice', (await admin.call('/played', played)).status === 200 && (await admin.call('/played', played)).status === 200);
check('it cannot be read without the key', [401, 404].includes((await admin.call('/played')).status) && (await admin.call('/played', undefined, { authorization: 'Bearer wrong' })).status !== 200);
if (process.env.RECORDS_KEY) {
  const read = await admin.call('/played', undefined, { authorization: `Bearer ${process.env.RECORDS_KEY}` });
  check('it can be read with it', read.status === 200 && read.data.records.filter((r: { id: string }) => r.id === played.id).length === 1, read);
}

a.goOnline();
b.goOnline();
await until('both hear from the lobby', () => a.social !== null && b.social !== null);
check('a stranger cannot be challenged', (await a.call('/challenge', { name: b.name, deck: 'red-rush' })).data.error === 'not-friends');
await a.call('/friends/ask', { name: b.name });
await until('the ask arrives', () => b.social!.asking.includes(a.name));
await b.call('/friends/ask', { name: a.name });
await until('both are friends and online', () => a.social!.friends.some((f) => f.online) && b.social!.friends.some((f) => f.online));

const deck = 'red-rush';
check('an unknown deck is refused', (await a.call('/challenge', { name: b.name, deck: 'no-such-deck' })).data.error === 'bad-deck');
const sent = await a.call('/challenge', { name: b.name, deck });
check('the challenge is sent', sent.status === 200, sent);
await until('the challenge arrives', () => b.social!.challengedBy.includes(a.name));
await b.call('/challenge/decline', { name: a.name });
await until('declining clears it for both', () => a.social!.challenging === null && b.social!.challengedBy.length === 0);
await a.call('/challenge', { name: b.name, deck });
await b.call('/challenge/accept', { name: a.name, deck });
await until('both are sent to the same match', () => a.social!.match !== null && a.social!.match === b.social!.match);
const id = a.social!.match!;
check('a second challenge is refused meanwhile', (await b.call('/challenge', { name: a.name, deck })).data.error === 'busy');

c.join(id);
await new Promise((r) => setTimeout(r, 400));
check('somebody else sees nothing of the match', c.view === null);
const old: unknown[] = [];
a.open('/lobby', (m) => old.push(m), 'old');
a.join(id);
b.join(id);
await until('both see the match', () => a.view !== null && b.view !== null);
await until('an old page is told to reload', () => old.some((m) => (m as { type: string }).type === 'old-page'));
const hides = (v: GameState): boolean => v.players[1].hand.every((x) => x === 'hidden') && [...v.players[0].deck, ...v.players[1].deck].every((x) => x === 'hidden');
check("neither sees the other's hand or any deck", hides(a.view!) && hides(b.view!));

b.act({ type: 'mulligan', replace: [0] });
a.act({ type: 'mulligan', replace: [] });
await until('both hands are kept', () => a.view!.phase === 'main' && b.view!.phase === 'main');
const waiting = decider(a.view!) === 0 ? b : a;
waiting.act({ type: 'end' });
await until("ending the other's turn is refused", () => waiting.refused === 1);
waiting.room!.send('not json');
waiting.act({ type: 'play', handIndex: -1 });

// One of them drops out and comes back to the same match.
a.room!.close();
await until('the other is told who left', () => b.heard.some((m) => m.type === 'here' && !m.here));
a.view = null;
a.join(id);
await until('coming back shows the match again', () => a.view !== null && b.heard.some((m) => m.type === 'here' && m.here));

let moves = 0;
let leaked = false;
for (; moves < 600 && a.view!.winner === null; moves++) {
  const p = decider(a.view!) === 0 ? a : b;
  const before = p.heard.length;
  const heardFrom = (): boolean => p.heard.slice(before).some((m) => m.type === 'event' || m.type === 'state' || m.type === 'refused');
  const refused = p.refused;
  // Plays what it can see, and ends the turn when that isn't allowed after all.
  let action: unknown;
  try {
    // The computer thinks ahead, so it needs a card where a hidden one is.
    action = chooseAction(JSON.parse(JSON.stringify(p.view).replaceAll('"hidden"', '"cinder-imp"')) as GameState, AI_STYLES.red!);
  } catch {
    action = p.view!.phase === 'block' ? { type: 'block', blocks: [] } : { type: 'end' };
  }
  p.act(action);
  for (let i = 0; i < 200 && !heardFrom(); i++) await new Promise((r) => setTimeout(r, 5));
  if (p.refused > refused) p.act(p.view!.phase === 'block' ? { type: 'block', blocks: [] } : { type: 'end' });
  await new Promise((r) => setTimeout(r, 8));
  leaked ||= !hides(a.view!) || !hides(b.view!);
}
check(`a whole match plays to its end (${moves} moves)`, a.view!.winner !== null && b.view!.winner !== null && a.view!.winner !== b.view!.winner, [a.view!.winner, b.view!.winner]);
check('no hidden card was ever sent', !leaked);
await until('both are free again', () => a.social!.match === null && b.social!.match === null);

// Giving up, then the clock: nothing is done, so the hands are kept and the turn passes by itself.
await a.call('/challenge', { name: b.name, deck });
await b.call('/challenge/accept', { name: a.name, deck });
await until('a second match starts', () => a.social!.match !== null && a.social!.match !== id);
a.view = b.view = null;
a.join(a.social!.match!);
b.join(a.social!.match!);
await until('both see it', () => a.view !== null && b.view !== null);
const view = (): GameState => a.view!;
const start = Date.now();
await until('hands are kept when time runs out', () => view().phase === 'main', 40_000);
console.log(`     after ${Math.round((Date.now() - start) / 1000)} s`);
const turn = view().turn;
const from = Date.now();
await until('the turn ends when time runs out', () => view().turn > turn, 40_000);
console.log(`     after ${Math.round((Date.now() - from) / 1000)} s`);
b.room!.send(JSON.stringify({ type: 'concede' }));
await until('giving up ends it for both', () => a.view!.winner === 0 && b.view!.winner === 1);

await a.call('/friends/remove', { name: b.name });
await until('removing a friend removes both', () => a.social!.friends.length === 0 && b.social!.friends.length === 0);
await a.call('/logout', {});
check('signed out', (await a.call('/me')).status === 401);
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
