// What the browser and the server say to each other. Both are built from this file.
import cards from '../../content/cards.json';
import decks from '../../content/decks.json';
import heroes from '../../content/heroes.json';
import lands from '../../content/lands.json';
import upgrades from '../../content/upgrades.json';
import type { Action, DeckDef, GameState, LogEntry, PlayerId } from '../game/types';

/** Raise it when a message changes, so a page left open from before is told to reload. */
const PROTOCOL = 1;

/** Stands for this build's rules and cards. The two sides must agree, or one would name a card the other doesn't have. */
export const VERSION = ((): string => {
  let hash = 0x811c9dc5;
  for (const c of JSON.stringify([cards, decks, heroes, lands, upgrades])) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193);
  return `${PROTOCOL}.${(hash >>> 0).toString(36)}`;
})();

/** How long a player has for a turn, for choosing blockers and for the opening hand, against another person. */
export const TURN_MS = 30_000;

export const NAME_RULE = /^[A-Za-z0-9_]{3,16}$/;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

/** Everything a player owns, in the same texts the browser stores. */
export interface Save {
  profile: string;
  decks: string;
}

export interface Me {
  name: string;
  save: Save;
  /** Counts the saves. One made from an older count is refused, so a second device can't undo what the first did. */
  rev: number;
  /** Matches against the computer are sent to be studied. Only for a player the server names. */
  recorded: boolean;
}

export type Trouble =
  | 'signed-out' | 'wrong-login' | 'name-taken' | 'bad-name' | 'bad-password' | 'too-many' | 'bad-save' | 'old-save' | 'old-page'
  | 'no-such-player' | 'yourself' | 'already' | 'not-friends' | 'offline' | 'busy' | 'bad-deck' | 'gone' | 'bad-request';

export interface Friend {
  name: string;
  online: boolean;
  /** In a match against a friend right now. */
  playing: boolean;
}

/** The player's friends and what is waiting between them. Sent whole whenever any of it changes. */
export interface Social {
  type: 'social';
  friends: Friend[];
  /** Players who asked to be friends. */
  asking: string[];
  /** Players this one has asked. */
  asked: string[];
  challengedBy: string[];
  challenging: string | null;
  /** The match this player is in, to join or come back to. */
  match: string | null;
}

export type LobbyMessage = Social | { type: 'old-page' };

/** A ready-made deck by its id, or one the player built. */
export type DeckPick = string | DeckDef;

export type ToRoom = { type: 'act'; action: Action } | { type: 'concede' };

export interface RoomState {
  type: 'state';
  view: GameState;
  foe: string;
  /** Whether the friend is connected. */
  here: boolean;
  /** Milliseconds left for whoever must act. */
  left: number;
}

export interface RoomEvent {
  type: 'event';
  action: Action;
  /** 0 is the player this is sent to. */
  who: PlayerId;
  /** The card the opponent played, which was hidden until now. */
  cardId?: string;
  view: GameState;
  news: LogEntry[];
  left: number;
}

export type FromRoom = RoomState | RoomEvent | { type: 'refused' } | { type: 'here'; here: boolean } | { type: 'old-page' } | { type: 'gone' };
