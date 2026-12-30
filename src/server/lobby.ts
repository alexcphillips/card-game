// Accounts, what they own, friends, who is online and challenges. One object for all players, with its own database.
import { DurableObject } from 'cloudflare:workers';
import { heroUnlocked, isProfileSave, ownsDeck, parseProfile, serializeProfile } from '../game/collection';
import { deckBreaks } from '../game/colors';
import { DECKS, HEROES, card } from '../game/content';
import { isRecord } from '../game/record';
import { parseSavedDecks, serializeSavedDecks } from '../game/saved-decks';
import type { DeckDef } from '../game/types';
import { NAME_RULE, PASSWORD_MAX, PASSWORD_MIN, VERSION } from '../online/protocol';
import type { DeckPick, LobbyMessage, Me, Save, Social, Trouble } from '../online/protocol';
import type { Env } from './env';
import { checkPassword, hashPassword, newToken, tokenHash } from './password';

const DAY = 24 * 60 * 60_000;
const SESSION_MS = 180 * DAY;
const SESSIONS_MAX = 10;
const CHALLENGE_MS = 2 * 60_000;
const FRIENDS_MAX = 100;
const ASKED_MAX = 30;
const BODY_MAX = 100_000;
/** Recorded matches: how many are kept, and how many are read at a time. */
const RECORDS_MAX = 1000;
const RECORDS_PAGE = 50;
const COOKIE = 'card_session';
/** How often something may be tried from one place: at most `n` times in `ms`. */
const LIMITS = { register: { n: 10, ms: 60 * 60_000 }, login: { n: 20, ms: 10 * 60_000 }, account: { n: 10, ms: 10 * 60_000 }, ask: { n: 40, ms: 60 * 60_000 } };

/** A request that can't be done, and why. */
class Refused extends Error {
  constructor(
    readonly why: Trouble,
    readonly status = 400,
  ) {
    super(why);
  }
}

type Account = { id: number; name: string };
type Body = Record<string, unknown>;

export class Lobby extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, profile TEXT NOT NULL, decks TEXT NOT NULL, rev INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, account INTEGER NOT NULL, ends INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account);
      CREATE TABLE IF NOT EXISTS friends (a INTEGER NOT NULL, b INTEGER NOT NULL, PRIMARY KEY (a, b)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS asks (a INTEGER NOT NULL, b INTEGER NOT NULL, PRIMARY KEY (a, b)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS asks_b ON asks (b);
      CREATE TABLE IF NOT EXISTS challenges (a INTEGER PRIMARY KEY, b INTEGER NOT NULL, deck TEXT NOT NULL, ends INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS matches (account INTEGER PRIMARY KEY, id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS played (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, record TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tries (key TEXT PRIMARY KEY, n INTEGER NOT NULL, ends INTEGER NOT NULL);
    `);
  }

  private rows<T extends Record<string, SqlStorageValue>>(query: string, ...values: unknown[]): T[] {
    return this.sql.exec<T>(query, ...values).toArray();
  }

  // Requests

  override async fetch(request: Request): Promise<Response> {
    try {
      return await this.answer(request);
    } catch (e) {
      if (e instanceof Refused) return Response.json({ error: e.why }, { status: e.status });
      throw e;
    }
  }

  private async answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.slice('/api'.length);
    if (request.headers.get('Upgrade') === 'websocket') {
      return path === '/lobby' ? this.join(await this.signedIn(request), url.searchParams.get('v')) : new Response(null, { status: 404 });
    }
    if (request.method === 'GET' && path === '/me') return Response.json(this.me((await this.signedIn(request)).id));
    if (request.method === 'GET' && path === '/played') return this.readPlayed(request, Number(url.searchParams.get('after')) || 0);
    if (request.method !== 'POST') throw new Refused('bad-request', 404);
    const body = await this.read(request);
    const from = request.headers.get('CF-Connecting-IP') ?? 'local';
    if (path === '/register') return this.register(body, from, url.protocol === 'https:');
    if (path === '/login') return this.login(body, from, url.protocol === 'https:');

    // Everything from here on needs an account.
    const me = await this.signedIn(request);
    switch (path) {
      case '/logout':
        this.sql.exec('DELETE FROM sessions WHERE token = ?', await tokenHash(tokenIn(request)));
        return Response.json({}, { headers: { 'Set-Cookie': `${COOKIE}=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0` } });
      case '/save':
        return this.save(me, body);
      case '/played':
        this.keepPlayed(me, body);
        break;
      case '/friends/ask':
        this.ask(me, this.named(body.name));
        break;
      case '/friends/remove': {
        // Also says no to someone who asked, and takes back an ask.
        const them = this.named(body.name);
        for (const table of ['friends', 'asks', 'challenges']) this.sql.exec(`DELETE FROM ${table} WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)`, me.id, them.id, them.id, me.id);
        this.tell(me.id, them.id);
        break;
      }
      case '/challenge':
        this.challenge(me, this.named(body.name), body.deck);
        break;
      case '/challenge/cancel': {
        const to = this.rows<{ b: number }>('DELETE FROM challenges WHERE a = ? RETURNING b', me.id);
        this.tell(me.id, ...to.map((r) => r.b));
        break;
      }
      case '/challenge/decline': {
        const them = this.named(body.name);
        this.sql.exec('DELETE FROM challenges WHERE a = ? AND b = ?', them.id, me.id);
        this.tell(me.id, them.id);
        break;
      }
      case '/challenge/accept':
        await this.accept(me, this.named(body.name), body.deck);
        break;
      default:
        throw new Refused('bad-request', 404);
    }
    return Response.json({});
  }

  /** Only as JSON, which another site's form can't send. */
  private async read(request: Request): Promise<Body> {
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw new Refused('bad-request');
    const text = await request.text();
    if (text.length > BODY_MAX) throw new Refused('bad-request', 413);
    try {
      const body: unknown = JSON.parse(text);
      if (typeof body === 'object' && body !== null) return body as Body;
    } catch {
      // Refused below.
    }
    throw new Refused('bad-request');
  }

  private limit(kind: keyof typeof LIMITS, who: string): void {
    const now = Date.now();
    const key = `${kind}:${who}`;
    const { n, ms } = LIMITS[kind];
    this.sql.exec('DELETE FROM tries WHERE ends < ?', now);
    const [row] = this.rows<{ n: number }>('INSERT INTO tries VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET n = n + 1 RETURNING n', key, now + ms);
    if (row!.n > n) throw new Refused('too-many', 429);
  }

  // Accounts

  private async register(body: Body, from: string, https: boolean): Promise<Response> {
    const { name, password } = body;
    if (typeof name !== 'string' || !NAME_RULE.test(name)) throw new Refused('bad-name');
    if (typeof password !== 'string' || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) throw new Refused('bad-password');
    const save = cleanSave(body.save);
    this.limit('register', from);
    const hash = await hashPassword(password);
    const made = this.rows<{ id: number }>(
      'INSERT INTO accounts (name, key, hash, profile, decks, rev, created) VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT (key) DO NOTHING RETURNING id',
      name, name.toLowerCase(), hash, save.profile, save.decks, Date.now(),
    )[0];
    if (!made) throw new Refused('name-taken', 409);
    return this.welcome(made.id, https);
  }

  private async login(body: Body, from: string, https: boolean): Promise<Response> {
    const { name, password } = body;
    if (typeof name !== 'string' || typeof password !== 'string' || password.length > PASSWORD_MAX) throw new Refused('wrong-login', 403);
    this.limit('login', from);
    // Counted with the place it comes from, so a stranger's guesses don't lock the owner out.
    this.limit('account', `${from}:${name.toLowerCase()}`);
    const found = this.rows<{ id: number; hash: string }>('SELECT id, hash FROM accounts WHERE key = ?', name.toLowerCase())[0];
    if (!found || !(await checkPassword(password, found.hash))) throw new Refused('wrong-login', 403);
    this.sql.exec('DELETE FROM tries WHERE key = ?', `account:${from}:${name.toLowerCase()}`);
    return this.welcome(found.id, https);
  }

  private async welcome(id: number, https: boolean): Promise<Response> {
    const token = newToken();
    this.sql.exec('INSERT INTO sessions VALUES (?, ?, ?)', await tokenHash(token), id, Date.now() + SESSION_MS);
    this.sql.exec('DELETE FROM sessions WHERE account = ? AND token NOT IN (SELECT token FROM sessions WHERE account = ? ORDER BY ends DESC LIMIT ?)', id, id, SESSIONS_MAX);
    const cookie = `${COOKIE}=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${https ? '; Secure' : ''}`;
    return Response.json(this.me(id), { headers: { 'Set-Cookie': cookie } });
  }

  private async signedIn(request: Request): Promise<Account> {
    const who = await this.whoHas(tokenIn(request));
    if (!who) throw new Refused('signed-out', 401);
    return who;
  }

  private async whoHas(token: string): Promise<Account | null> {
    if (!token) return null;
    const hash = await tokenHash(token);
    const [row] = this.rows<{ id: number; name: string }>('SELECT accounts.id, name FROM sessions JOIN accounts ON accounts.id = account WHERE token = ? AND ends > ?', hash, Date.now());
    return row ?? null;
  }

  /** The name of whoever sent this request, for the Worker to let them into their match. */
  async nameOf(cookie: string | null): Promise<string | null> {
    return (await this.whoHas(tokenFrom(cookie)))?.name ?? null;
  }

  private me(id: number): Me {
    const row = this.rows<{ name: string; profile: string; decks: string; rev: number }>('SELECT name, profile, decks, rev FROM accounts WHERE id = ?', id)[0]!;
    return { name: row.name, rev: row.rev, save: { profile: row.profile, decks: row.decks }, recorded: this.isRecorded(row.name) };
  }

  // Recorded matches

  private isRecorded = (name: string): boolean => name.toLowerCase() === this.env.RECORDED_PLAYER?.toLowerCase();

  /** Keeps a match against the computer. Sent again after a lost answer, it is kept once. */
  private keepPlayed(me: Account, body: Body): void {
    if (!this.isRecorded(me.name) || !isRecord(body)) throw new Refused('bad-request');
    this.sql.exec('INSERT INTO played (id, record) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', body.id, JSON.stringify(body));
    this.sql.exec('DELETE FROM played WHERE n <= (SELECT MAX(n) FROM played) - ?', RECORDS_MAX);
  }

  /** For scripts/my-matches.ts, which has the key. The oldest first, a page at a time. */
  private async readPlayed(request: Request, after: number): Promise<Response> {
    const key = this.env.RECORDS_KEY;
    if (!key) throw new Refused('bad-request', 404);
    // Compared as hashes, so the time it takes says nothing about the key.
    if ((await tokenHash(request.headers.get('Authorization') ?? '')) !== (await tokenHash(`Bearer ${key}`))) throw new Refused('signed-out', 401);
    const rows = this.rows<{ n: number; record: string }>('SELECT n, record FROM played WHERE n > ? ORDER BY n LIMIT ?', after, RECORDS_PAGE);
    return Response.json({ last: rows.at(-1)?.n ?? null, records: rows.map((r) => JSON.parse(r.record) as unknown) });
  }

  private save(me: Account, body: Body): Response {
    const now = this.me(me.id);
    // Another device has saved since: this one takes that save instead of writing over it.
    if (body.rev !== now.rev) return Response.json(now, { status: 409 });
    // A page from before an update would leave out what the update added.
    if (versionOf(body.save) < versionOf(now.save)) throw new Refused('old-save', 409);
    const save = cleanSave(body.save);
    this.sql.exec('UPDATE accounts SET profile = ?, decks = ?, rev = rev + 1 WHERE id = ?', save.profile, save.decks, me.id);
    return Response.json({ rev: now.rev + 1 });
  }

  private named(name: unknown): Account {
    const found = typeof name === 'string' ? this.rows<Account>('SELECT id, name FROM accounts WHERE key = ?', name.trim().toLowerCase())[0] : undefined;
    if (!found) throw new Refused('no-such-player', 404);
    return found;
  }

  // Friends

  private areFriends = (a: number, b: number): boolean => this.rows('SELECT 1 AS yes FROM friends WHERE a = ? AND b = ?', a, b).length > 0;

  private count(query: string, id: number): number {
    return this.rows<{ n: number }>(query, id)[0]!.n;
  }

  /** Asks to be friends. Two players who ask each other are friends at once, which is also how an ask is accepted. */
  private ask(me: Account, them: Account): void {
    if (me.id === them.id) throw new Refused('yourself');
    if (this.areFriends(me.id, them.id)) throw new Refused('already');
    this.limit('ask', `${me.id}`);
    if (this.rows('DELETE FROM asks WHERE a = ? AND b = ? RETURNING a', them.id, me.id).length > 0) {
      for (const { id } of [me, them]) if (this.count('SELECT COUNT(*) AS n FROM friends WHERE a = ?', id) >= FRIENDS_MAX) throw new Refused('too-many');
      this.sql.exec('INSERT INTO friends VALUES (?, ?), (?, ?)', me.id, them.id, them.id, me.id);
    } else {
      if (this.count('SELECT COUNT(*) AS n FROM asks WHERE a = ?', me.id) >= ASKED_MAX) throw new Refused('too-many');
      this.sql.exec('INSERT INTO asks VALUES (?, ?) ON CONFLICT DO NOTHING', me.id, them.id);
    }
    this.tell(me.id, them.id);
  }

  // Challenges and matches

  /** The deck as it may be played: a ready-made one of a hero they have, or their own, legal and made of cards they own. */
  private deckOf(id: number, picked: unknown): DeckPick {
    const profile = parseProfile(this.me(id).save.profile);
    if (typeof picked === 'string') {
      const ready = Object.hasOwn(DECKS, picked) ? DECKS[picked] : undefined;
      if (ready && heroUnlocked(profile, ready.heroId)) return picked;
      throw new Refused('bad-deck');
    }
    const [deck] = parseSavedDecks(serializeSavedDecks([picked as DeckDef]));
    if (!deck || !heroUnlocked(profile, deck.heroId) || !ownsDeck(profile, deck) || deckBreaks(HEROES[deck.heroId]!, deck.cards, card).length > 0) throw new Refused('bad-deck');
    return deck;
  }

  private matchOf(id: number): string | null {
    return this.rows<{ id: string }>('SELECT id FROM matches WHERE account = ?', id)[0]?.id ?? null;
  }

  private challenge(me: Account, them: Account, deck: unknown): void {
    if (!this.areFriends(me.id, them.id)) throw new Refused('not-friends');
    if (!this.online(them.id)) throw new Refused('offline');
    if (this.matchOf(me.id) || this.matchOf(them.id)) throw new Refused('busy');
    const picked = this.deckOf(me.id, deck);
    const before = this.rows<{ b: number }>('DELETE FROM challenges WHERE a = ? RETURNING b', me.id);
    const ends = Date.now() + CHALLENGE_MS;
    this.sql.exec('INSERT INTO challenges VALUES (?, ?, ?, ?)', me.id, them.id, JSON.stringify(picked), ends);
    this.ctx.waitUntil(this.wake());
    this.tell(me.id, them.id, ...before.map((r) => r.b));
  }

  private async accept(me: Account, them: Account, deck: unknown): Promise<void> {
    if (this.matchOf(me.id) || this.matchOf(them.id)) throw new Refused('busy');
    const picked = this.deckOf(me.id, deck);
    const [asked] = this.rows<{ deck: string }>('SELECT deck FROM challenges WHERE a = ? AND b = ? AND ends > ?', them.id, me.id, Date.now());
    if (!asked || !this.online(them.id)) throw new Refused('gone', 410);
    const id = crypto.randomUUID();
    // Both are taken before the match is made, so neither can start a second one meanwhile.
    this.sql.exec('INSERT INTO matches VALUES (?, ?), (?, ?)', me.id, id, them.id, id);
    const others = this.rows<{ a: number; b: number }>('DELETE FROM challenges WHERE a IN (?, ?) OR b IN (?, ?) RETURNING a, b', me.id, them.id, me.id, them.id);
    try {
      await this.env.ROOMS.get(this.env.ROOMS.idFromName(id)).open(id, [them.name, me.name], [JSON.parse(asked.deck) as DeckPick, picked]);
    } catch (e) {
      this.sql.exec('DELETE FROM matches WHERE id = ?', id);
      throw e;
    }
    this.tell(...others.flatMap((r) => [r.a, r.b]), me.id, them.id);
    this.tellFriends(me.id, them.id);
  }

  /** Called by the match when it ends. */
  matchOver(id: string): void {
    const players = this.rows<{ account: number }>('DELETE FROM matches WHERE id = ? RETURNING account', id).map((r) => r.account);
    this.tell(...players);
    this.tellFriends(...players);
  }

  /** Challenges run out by themselves. */
  private async wake(): Promise<void> {
    const [next] = this.rows<{ ends: number | null }>('SELECT MIN(ends) AS ends FROM challenges');
    if (next?.ends) await this.ctx.storage.setAlarm(next.ends);
  }

  override async alarm(): Promise<void> {
    const over = this.rows<{ a: number; b: number }>('DELETE FROM challenges WHERE ends <= ? RETURNING a, b', Date.now());
    this.sql.exec('DELETE FROM sessions WHERE ends <= ?', Date.now());
    this.tell(...over.flatMap((r) => [r.a, r.b]));
    await this.wake();
  }

  // Who is online

  private join(me: Account, version: string | null): Response {
    const { 0: client, 1: socket } = new WebSocketPair();
    if (version !== VERSION) {
      socket.accept();
      socket.send(JSON.stringify({ type: 'old-page' } satisfies LobbyMessage));
      socket.close(1000);
      return new Response(null, { status: 101, webSocket: client });
    }
    const was = this.online(me.id);
    this.ctx.acceptWebSocket(socket, [`${me.id}`]);
    this.tell(me.id);
    if (!was) this.tellFriends(me.id);
    return new Response(null, { status: 101, webSocket: client });
  }

  private online(id: number): boolean {
    return this.ctx.getWebSockets(`${id}`).some((ws) => ws.readyState === WebSocket.OPEN);
  }

  override webSocketClose(ws: WebSocket): void {
    const id = Number(this.ctx.getTags(ws)[0]);
    if (this.ctx.getWebSockets(`${id}`).some((other) => other !== ws && other.readyState === WebSocket.OPEN)) return;
    // Nobody is waiting for an answer anymore.
    const asked = this.rows<{ b: number }>('DELETE FROM challenges WHERE a = ? RETURNING b', id);
    this.tell(...asked.map((r) => r.b));
    this.tellFriends(id);
  }

  override webSocketError(ws: WebSocket): void {
    this.webSocketClose(ws);
  }

  private social(id: number): Social {
    const names = (query: string): string[] => this.rows<{ name: string }>(query, id).map((r) => r.name);
    const friends = this.rows<{ id: number; name: string; playing: number }>(
      'SELECT accounts.id, name, EXISTS (SELECT 1 FROM matches WHERE account = b) AS playing FROM friends JOIN accounts ON accounts.id = b WHERE a = ? ORDER BY key', id,
    ).map((f) => ({ name: f.name, online: this.online(f.id), playing: f.playing === 1 }));
    return {
      type: 'social',
      friends: friends.sort((x, y) => Number(y.online) - Number(x.online)),
      asking: names('SELECT name FROM asks JOIN accounts ON id = a WHERE b = ? ORDER BY key LIMIT 50'),
      asked: names('SELECT name FROM asks JOIN accounts ON id = b WHERE a = ? ORDER BY key'),
      challengedBy: names('SELECT name FROM challenges JOIN accounts ON id = a WHERE b = ?'),
      challenging: names('SELECT name FROM challenges JOIN accounts ON id = b WHERE a = ?')[0] ?? null,
      match: this.matchOf(id),
    };
  }

  private tell(...ids: number[]): void {
    for (const id of new Set(ids)) {
      const sockets = this.ctx.getWebSockets(`${id}`);
      if (sockets.length === 0) continue;
      const message = JSON.stringify(this.social(id));
      for (const ws of sockets) {
        try {
          ws.send(message);
        } catch {
          // Closing: it is told everything again when it is back.
        }
      }
    }
  }

  private tellFriends(...ids: number[]): void {
    this.tell(...ids.flatMap((id) => this.rows<{ b: number }>('SELECT b FROM friends WHERE a = ?', id).map((r) => r.b)));
  }
}

const tokenFrom = (cookie: string | null): string => new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(cookie ?? '')?.[1] ?? '';
const tokenIn = (request: Request): string => tokenFrom(request.headers.get('Cookie'));

/** The save with anything unreadable left out, as the game itself reads it. */
function cleanSave(raw: unknown): Save {
  const { profile, decks } = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof Save, unknown>>;
  try {
    if (isProfileSave(profile) && typeof decks === 'string') {
      const built = parseSavedDecks(decks);
      return { profile: serializeProfile(parseProfile(profile, built.map((d) => d.heroId))), decks: serializeSavedDecks(built) };
    }
  } catch {
    // Refused below.
  }
  throw new Refused('bad-save');
}

function versionOf(save: unknown): number {
  try {
    return Number((JSON.parse((save as Save).profile) as { version: unknown }).version) || 0;
  } catch {
    return 0;
  }
}
