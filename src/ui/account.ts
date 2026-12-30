// The player's account: signing in and out, and keeping what they own the same here and on the server. The browser's
// own storage stays the copy the game plays from, so a device that has signed in also works with no connection.
import { newProfile, parseProfile, serializeProfile } from '../game/collection';
import type { Profile } from '../game/collection';
import { parseSavedDecks, serializeSavedDecks } from '../game/saved-decks';
import { isRecord } from '../game/record';
import type { MatchRecord } from '../game/record';
import type { Me, Save, Trouble } from '../online/protocol';
import { getDecks, replaceDecks } from './builder';
import { getProfile, replaceProfile } from './profile';
import { MATCH_KEY, RECORDS_KEY, onSaved, readStored, writeStored } from './storage';

const ACCOUNT_KEY = 'card-game.account';
const PUSH_AFTER_MS = 1500;
const RETRY_MS = 20_000;

/** Who this device's progress belongs to, which of the account's saves it came from, and whether it has moved on since. */
interface Mine {
  name: string;
  rev: number;
  changed: boolean;
  /** Matches against the computer are sent to the server. */
  recorded?: boolean;
}

let mine: Mine | null = readMine();
let signedIn = false;
/** The server no longer knows this device, so the password is needed again. */
let expired = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let pushing: Promise<boolean> | null = null;
/** Set while the account's own save is being put in place, which is not a change to send back. */
let taking = false;

function readMine(): Mine | null {
  try {
    const saved = JSON.parse(readStored(ACCOUNT_KEY) ?? 'null') as Partial<Mine> | null;
    return saved && typeof saved.name === 'string' && typeof saved.rev === 'number' ? { name: saved.name, rev: saved.rev, changed: saved.changed === true, recorded: saved.recorded === true } : null;
  } catch {
    return null;
  }
}

function setMine(next: Mine | null): void {
  mine = next;
  writeStored(ACCOUNT_KEY, next && JSON.stringify(next));
}

/** The name signed in, or null. */
export const accountName = (): string | null => (signedIn ? mine!.name : null);
/** Whether the game waits for a sign-in. A device that has signed in may play without a connection. */
export const mustSignIn = (): boolean => mine === null || expired;
/** Cards or gold from before there were accounts, which signing in to an existing account would replace. */
export function hasOldProgress(): boolean {
  const [is, was] = [getProfile(), newProfile()];
  const what = (p: Profile): string => JSON.stringify([p.gold, p.shards, p.owned, p.heroes]);
  return mine === null && (getDecks().length > 0 || what(is) !== what(was));
}
/** Signed in before, but the server hasn't been reached yet or asks for the password again. */
export const lastName = (): string | null => mine?.name ?? null;

export class Failed extends Error {
  constructor(readonly why: Trouble | 'no-connection') {
    super(why);
  }
}

const SAYS: Partial<Record<Failed['why'], string>> = {
  'no-connection': "Can't reach the server. Check your connection.",
  'signed-out': 'You were signed out. Sign in again.',
  'wrong-login': 'Wrong name or password.',
  'name-taken': 'That name is taken.',
  'bad-name': 'A name is 3 to 16 letters, numbers or _.',
  'bad-password': 'A password is at least 8 characters.',
  'too-many': 'Too many tries. Wait a few minutes.',
  'no-such-player': 'No player has that name.',
  yourself: "That's you.",
  already: "You're already friends.",
  'not-friends': "You aren't friends anymore.",
  offline: 'They just went offline.',
  busy: 'One of you is already in a match.',
  'bad-deck': "That deck can't be played. Pick another.",
  gone: 'That challenge is over.',
  'old-page': 'The game was updated. Reload to play friends.',
  'old-save': 'The game was updated. Reload to keep saving.',
};
export const says = (e: unknown): string => (e instanceof Failed ? SAYS[e.why] : undefined) ?? 'Something went wrong. Try again.';

async function send(path: string, body?: unknown, keepalive = false): Promise<Response> {
  try {
    return await fetch(`/api${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive });
  } catch {
    throw new Failed('no-connection');
  }
}

export async function call<T>(path: string, body?: unknown): Promise<T> {
  const answer = await send(path, body);
  const data = (await answer.json().catch(() => null)) as (T & { error?: Trouble }) | null;
  if (answer.ok && data) return data;
  if (data?.error === 'signed-out') lose();
  throw new Failed(data?.error ?? 'no-connection');
}

function lose(): void {
  signedIn = false;
  expired = true;
}

const saveHere = (): Save => ({ profile: serializeProfile(getProfile()), decks: serializeSavedDecks(getDecks()) });

/** Puts the account's save in place of what is on this device. */
function take(me: Me): void {
  taking = true;
  const built = parseSavedDecks(me.save.decks);
  replaceProfile(parseProfile(me.save.profile, built.map((d) => d.heroId)));
  replaceDecks(built);
  taking = false;
  setMine({ name: me.name, rev: me.rev, changed: false, recorded: me.recorded });
}

/** Signed in: takes the newer of the two saves. */
function settle(me: Me): void {
  expired = false;
  // Someone else's match against the computer is not this player's to finish.
  if (mine && mine.name !== me.name) for (const key of [MATCH_KEY, RECORDS_KEY]) writeStored(key, null);
  // Played here since, and nowhere else: what is here is newer.
  if (mine?.name === me.name && mine.rev === me.rev) {
    setMine({ ...mine, recorded: me.recorded });
    if (mine.changed) pushSoon();
  } else take(me);
  signedIn = true;
  void sendRecords();
}

/** Signs in again with what the browser remembers. Throws when the server can't be reached. */
export async function rejoin(): Promise<boolean> {
  if (!mine) return false;
  try {
    settle(await call<Me>('/me'));
  } catch (e) {
    if (e instanceof Failed && e.why === 'signed-out') return false;
    throw e;
  }
  return true;
}

/** Makes an account. It starts with what is on this device, unless that belongs to another account. */
export async function register(name: string, password: string): Promise<void> {
  const save = mine ? { profile: serializeProfile(newProfile()), decks: serializeSavedDecks([]) } : saveHere();
  const me = await call<Me>('/register', { name, password, save });
  if (mine) for (const key of [MATCH_KEY, RECORDS_KEY]) writeStored(key, null);
  take(me);
  expired = false;
  signedIn = true;
}

export async function login(name: string, password: string): Promise<void> {
  settle(await call<Me>('/login', { name, password }));
}

/** Signs out once everything is saved to the account, and leaves this device as new. */
export async function logout(): Promise<void> {
  if (!(await pushNow())) throw new Failed('no-connection');
  await call('/logout', {});
  signedIn = false;
  taking = true;
  replaceProfile(parseProfile(null));
  replaceDecks([]);
  taking = false;
  setMine(null);
  writeStored(MATCH_KEY, null);
  writeStored(RECORDS_KEY, null);
}

// Recorded matches

const WAITING_MAX = 40;

function waitingRecords(): MatchRecord[] {
  try {
    const list = JSON.parse(readStored(RECORDS_KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter(isRecord) : [];
  } catch {
    return [];
  }
}

/** Sends a finished match against the computer, now or when there is a connection. Does nothing for a player who isn't recorded. */
export function keepRecord(record: MatchRecord): void {
  if (!mine?.recorded) return;
  writeStored(RECORDS_KEY, JSON.stringify([...waitingRecords(), record].slice(-WAITING_MAX)));
  void sendRecords();
}

let sending = false;
async function sendRecords(): Promise<void> {
  if (sending || !signedIn || !mine?.recorded) return;
  sending = true;
  try {
    for (let next = waitingRecords()[0]; next; next = waitingRecords()[0]) {
      try {
        await call('/played', next);
      } catch (e) {
        // One the server won't have is dropped, so it doesn't hold up the rest.
        if (!(e instanceof Failed) || e.why !== 'bad-request') return;
      }
      const { id } = next;
      writeStored(RECORDS_KEY, JSON.stringify(waitingRecords().filter((r) => r.id !== id)));
    }
  } finally {
    sending = false;
  }
}

function pushSoon(ms = PUSH_AFTER_MS): void {
  clearTimeout(timer);
  timer = setTimeout(() => void pushNow(), ms);
}

/** Told of an account save from another device that took the place of this one's. */
let onTaken: () => void = () => undefined;
export const onSaveTaken = (fn: () => void): void => {
  onTaken = fn;
};

/** Sends what has changed. Returns whether the account now has everything. */
export async function pushNow(): Promise<boolean> {
  clearTimeout(timer);
  if (pushing) await pushing;
  if (!signedIn || !mine) return false;
  if (!mine.changed) return true;
  pushing = push();
  const done = await pushing;
  pushing = null;
  return done;
}

async function push(): Promise<boolean> {
  const { rev } = mine!;
  mine!.changed = false;
  try {
    const answer = await send('/save', { rev, save: saveHere() });
    if (answer.ok) {
      setMine({ ...mine!, rev: ((await answer.json()) as { rev: number }).rev });
      return !mine!.changed || (pushSoon(), true);
    }
    const data = (await answer.json().catch(() => null)) as (Partial<Me> & { error?: Trouble }) | null;
    if (answer.status === 409 && data?.save) {
      take(data as Me);
      onTaken();
      return true;
    }
    if (answer.status === 401) lose();
  } catch {
    pushSoon(RETRY_MS);
  }
  if (mine) setMine({ ...mine, changed: true });
  return false;
}

onSaved(() => {
  if (taking || !mine) return;
  setMine({ ...mine, changed: true });
  if (signedIn) pushSoon();
});

// Leaving the page: whatever hasn't been sent goes now. If it doesn't arrive, it is sent the next time.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && signedIn && mine?.changed && !pushing) void pushNow();
});
