// The Friends tab: signing in, friends, and challenging one to a match. What waits between friends comes from the
// server whole (Social), so this only draws it.
import { hero } from '../game/content';
import type { Social } from '../online/protocol';
import { NAME_RULE, PASSWORD_MIN } from '../online/protocol';
import { accountName, call, hasOldProgress, lastName, login, logout, onSaveTaken, pushNow, register, rejoin, says } from './account';
import { picture, ui } from './art';
import { colorClasses, esc } from './common';
import { chosenDeck } from './home';
import { friendMatchId, joinFriendMatch, matchIsOn } from './match';
import { openLobby } from './online';
import type { Line } from './online';
import { readStored, writeStored } from './storage';

/** A friend link opened before signing in, kept until then. */
const INVITE_KEY = 'card-game.invite';

let social: Social | null = null;
let lobby: Line<never> | null = null;
let up = false;
let outdated = false;
let mode: 'login' | 'register' = lastName() ? 'login' : 'register';
const typed = { name: lastName() ?? '', password: '', friend: '' };
let note = '';
let busy = false;
/** The friend whose row is open, to be removed. */
let removing: string | null = null;
let leaving = false;

let redraw: () => void = () => undefined;
let begin: () => void = () => undefined;

/** `start` opens the game once someone has signed in. */
export function startFriends(draw: () => void, start: () => void): void {
  redraw = draw;
  begin = start;
  const link = new URLSearchParams(location.search).get('friend');
  if (link !== null) {
    if (NAME_RULE.test(link)) writeStored(INVITE_KEY, link);
    history.replaceState(null, '', location.pathname);
  }
  onSaveTaken(draw);
  void comeBack();
}

/** Whether something here waits for the player, for a mark on the tab. */
export const friendsWaiting = (): number => (social ? social.asking.length + social.challengedBy.length : readStored(INVITE_KEY) ? 1 : 0);
export const openedByLink = (): boolean => readStored(INVITE_KEY) !== null;

async function comeBack(): Promise<void> {
  try {
    if (await rejoin()) return enter();
    if (lastName()) note = 'Sign in again to go on.';
  } catch {
    // No connection yet: the game goes on from what is on this device.
    setTimeout(() => void comeBack(), 10_000);
  }
  redraw();
}

function enter(): void {
  lobby?.close();
  outdated = false;
  lobby = openLobby(
    (message) => {
      if (message.type === 'old-page') {
        outdated = true;
        lobby?.close();
        return redraw();
      }
      social = message;
      if (message.match && message.match !== friendMatchId()) return joinFriendMatch(message.match);
      if (!matchIsOn()) redraw();
    },
    (now) => {
      if (up === now) return;
      up = now;
      if (!matchIsOn()) redraw();
    },
  );
  const invite = readStored(INVITE_KEY);
  writeStored(INVITE_KEY, null);
  if (invite && invite.toLowerCase() !== accountName()?.toLowerCase()) void run(() => call('/friends/ask', { name: invite }), `You asked ${invite} to be friends.`);
  redraw();
}

/** Does something on the server, one thing at a time, and says how it went. */
async function run(what: () => Promise<unknown>, done = ''): Promise<boolean> {
  if (busy) return false;
  busy = true;
  note = '';
  redraw();
  let went = false;
  try {
    await what();
    note = done;
    went = true;
  } catch (e) {
    note = says(e);
  }
  busy = false;
  if (!matchIsOn()) redraw();
  return went;
}

const renderNote = (): string => (note ? `<p class="note" role="status">${esc(note)}</p>` : '');

/** What everyone sees before they can play. */
export function renderSignIn(): string {
  const making = mode === 'register';
  const invite = readStored(INVITE_KEY);
  const about = making
    ? 'Your cards, gold and decks are saved to your account and follow you to any device.'
    : hasOldProgress()
      ? "This device has cards or gold from before you signed in. Your account's take their place. To keep them, make a new account instead."
      : '';
  return `<section class="screen">
    <header class="screen-head"><h1>${making ? 'Welcome' : 'Welcome back'}</h1></header>
    <div class="scroll" data-scroll="friends">
      ${invite ? `<p class="panel invite"><b>${esc(invite)}</b> wants to play you. ${making ? 'Make an account' : 'Sign in'} to be friends.</p>` : ''}
      <div class="segments"><button class="${making ? 'on' : ''}" data-act="fr-mode" data-mode="register">New account</button><button class="${making ? '' : 'on'}" data-act="fr-mode" data-mode="login">Sign in</button></div>
      <form class="panel stack sign-in" data-form="sign-in">
        <label>Name<input data-input="fr-name" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="16" value="${esc(typed.name)}" /></label>
        <label>Password<input data-input="fr-password" name="password" type="password" autocomplete="${making ? 'new-password' : 'current-password'}" maxlength="200" value="${esc(typed.password)}" /></label>
        ${renderNote()}
        <button class="btn primary wide" type="submit" ${busy ? 'disabled' : ''}>${making ? 'Make the account' : 'Sign in'}</button>
        ${about ? `<p>${about}</p>` : ''}
        ${making ? "<p>Write the password down: there is no email on the account, so a lost one can't be sent to you.</p>" : ''}
      </form>
    </div>
  </section>`;
}

export function renderFriends(): string {
  const name = accountName();
  if (!name) return `<section class="screen"><header class="screen-head"><h1>Friends</h1></header><div class="scroll" data-scroll="friends"><p class="note">Can't reach the server. Trying again…</p></div></section>`;
  const deck = chosenDeck();
  const h = hero(deck.heroId);
  const row = (who: string, about: string, buttons: string, look = ''): string => `<div class="friend ${look}"><span><b>${esc(who)}</b>${about ? `<small>${about}</small>` : ''}</span>${buttons}</div>`;
  const button = (act: string, who: string, text: string, look = ''): string => `<button class="btn small ${look}" data-act="${act}" data-name="${esc(who)}" ${busy ? 'disabled' : ''}>${text}</button>`;
  const asking = (social?.asking ?? []).map((who) => row(who, 'Wants to be friends', button('fr-remove', who, 'No') + button('fr-ask', who, 'Yes', 'primary'))).join('');
  const friends = (social?.friends ?? [])
    .map((f) => {
      if (removing === f.name) return row(f.name, 'Remove this friend?', button('fr-keep', f.name, 'Keep') + button('fr-remove', f.name, 'Remove', 'danger'));
      const about = f.playing ? 'In a match' : f.online ? 'Online' : 'Offline';
      return row(f.name, about, `<button class="icon-btn" data-act="fr-more" data-name="${esc(f.name)}" aria-label="Remove ${esc(f.name)}">×</button>${f.online && !f.playing ? button('fr-challenge', f.name, 'Challenge', 'primary') : ''}`, f.online ? 'online' : '');
    })
    .join('');
  const asked = (social?.asked ?? []).map((who) => row(who, "Hasn't answered yet", button('fr-remove', who, 'Take back'))).join('');
  const status = outdated ? '<p class="note">The game was updated. Reload to play friends. <button class="btn small" data-act="fr-reload">Reload</button></p>' : up ? '' : '<p class="note">Connecting…</p>';
  const none = social && !friends && !asking ? '<p class="empty-note">No friends yet. Add one by name, or send them your link.</p>' : '';
  return `<section class="screen">
    <header class="screen-head"><h1>Friends</h1><span class="count-chip">${esc(name)}</span></header>
    <div class="scroll" data-scroll="friends">
      ${status}${renderNote()}
      ${asking ? `<div class="panel stack">${asking}</div>` : ''}
      <button class="tile ${colorClasses(h)}" data-act="pick-open" aria-label="You play ${esc(h.name)}. Change"><span class="tile-art">${picture('heroes', h.id)}</span><span class="tile-text"><small>You play</small><b>${esc(h.name)}</b><small>${esc(deck.name)}</small></span></button>
      ${none}${friends ? `<div class="panel stack">${friends}</div>` : ''}
      <form class="panel stack" data-form="add-friend">
        <h2>Add a friend</h2>
        <div class="add-friend"><input data-input="fr-friend" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="16" placeholder="Their name" aria-label="Your friend's name" value="${esc(typed.friend)}" /><button class="btn primary small" type="submit" ${busy ? 'disabled' : ''}>Add</button></div>
        <button class="btn wide" type="button" data-act="fr-link">Send them your link</button>
        ${asked}
      </form>
      <p class="level-note">Matches with friends pay no gold and don't count for goals.</p>
      <div class="panel stack account"><h2>Account</h2><p>Signed in as <b>${esc(name)}</b>. Your cards, gold and decks are saved to your account.</p>
        ${leaving ? '<p>Your progress stays in the account, and this device starts as new.</p><button class="btn danger wide" data-act="fr-logout">Sign out</button>' : '<button class="btn wide" data-act="fr-leave">Sign out</button>'}</div>
    </div>
  </section>`;
}

/** A challenge, over whichever screen is open. */
export function renderChallenge(): string {
  if (!accountName() || !social) return '';
  if (social.challenging) {
    return `<div class="sheet challenge"><h2>Waiting for ${esc(social.challenging)}</h2><p>The match starts when they accept.</p><button class="btn wide" data-act="fr-cancel">Cancel</button></div>`;
  }
  const from = social.challengedBy[0];
  if (!from) return '';
  const deck = chosenDeck();
  const h = hero(deck.heroId);
  return `<div class="sheet challenge ${colorClasses(h)}"><h2>${esc(from)} challenges you</h2>
    <span class="portrait">${picture('heroes', h.id)}</span><p>You play <b>${esc(h.name)}</b>, ${esc(deck.name)}.</p>${renderNote()}
    <button class="btn primary wide" data-act="fr-accept" data-name="${esc(from)}" ${busy ? 'disabled' : ''}>${ui('play')}Play</button><button class="btn wide" data-act="fr-decline" data-name="${esc(from)}">Not now</button></div>`;
}

export function friendsInput(el: HTMLInputElement): void {
  if (el.dataset.input === 'fr-name') typed.name = el.value;
  if (el.dataset.input === 'fr-password') typed.password = el.value;
  if (el.dataset.input === 'fr-friend') typed.friend = el.value;
}

export function friendsForm(form: HTMLFormElement): void {
  // A password manager may fill a field without a key being pressed.
  form.querySelectorAll('input').forEach(friendsInput);
  if (form.dataset.form === 'sign-in') void signIn();
  if (form.dataset.form === 'add-friend' && typed.friend.trim()) {
    const name = typed.friend.trim();
    void run(() => call('/friends/ask', { name }), `You asked ${name} to be friends.`).then((went) => {
      if (went) typed.friend = '';
      redraw();
    });
  }
}

async function signIn(): Promise<void> {
  const name = typed.name.trim();
  if (mode === 'register' && (!NAME_RULE.test(name) || typed.password.length < PASSWORD_MIN)) {
    note = NAME_RULE.test(name) ? 'A password is at least 8 characters.' : 'A name is 3 to 16 letters, numbers or _.';
    return redraw();
  }
  if (await run(() => (mode === 'register' ? register(name, typed.password) : login(name, typed.password)))) {
    typed.password = '';
    enter();
    begin();
  }
}

/** The deck is checked against the account's cards, so those go first. */
async function withDeck(path: string, name: string): Promise<void> {
  await pushNow();
  const deck = chosenDeck();
  await call(path, { name, deck: deck.id.startsWith('custom-') ? deck : deck.id });
}

/** Handles a tap that belongs to friends. Returns whether it did. */
export function friendsTap(data: DOMStringMap): boolean {
  const name = data.name ?? '';
  switch (data.act) {
    case 'fr-mode':
      mode = data.mode === 'login' ? 'login' : 'register';
      note = '';
      return true;
    case 'fr-ask':
      void run(() => call('/friends/ask', { name }));
      return true;
    case 'fr-more':
      removing = name;
      return true;
    case 'fr-keep':
      removing = null;
      return true;
    case 'fr-remove':
      removing = null;
      void run(() => call('/friends/remove', { name }));
      return true;
    case 'fr-challenge':
      void run(() => withDeck('/challenge', name));
      return true;
    case 'fr-cancel':
      void run(() => call('/challenge/cancel', {}));
      return true;
    case 'fr-accept':
      void run(() => withDeck('/challenge/accept', name));
      return true;
    case 'fr-decline':
      void run(() => call('/challenge/decline', { name }));
      return true;
    case 'fr-leave':
      leaving = true;
      return true;
    case 'fr-logout':
      leaving = false;
      void run(async () => {
        await logout();
        lobby?.close();
        lobby = null;
        social = null;
        up = false;
        typed.name = '';
        mode = 'login';
      });
      return true;
    case 'fr-reload':
      location.reload();
      return true;
    case 'fr-link': {
      const url = `${location.origin}/?friend=${accountName()}`;
      const copied = (text: string) => (): void => {
        note = text;
        redraw();
      };
      // A phone offers its own ways to send it.
      if (navigator.share && matchMedia('(pointer: coarse)').matches) void navigator.share({ title: 'Play me at Card Game', url }).catch(() => undefined);
      else if (navigator.clipboard) void navigator.clipboard.writeText(url).then(copied('Link copied.'), copied(url));
      else copied(url)();
      return true;
    }
  }
  return false;
}
