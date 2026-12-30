// The browser's local storage, which can be switched off or full: a read then finds nothing and a write does
// nothing, so the game still works for the visit.
export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Told whenever what the player owns is stored. */
let saved: () => void = () => undefined;
export const onSaved = (fn: () => void): void => {
  saved = fn;
};

/** Stores the text, or removes the key for null. */
export function writeStored(key: string, text: string | null): void {
  try {
    if (text === null) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
  } catch {
    // Nothing to do: what it holds stays in memory until the page is closed.
  }
  if (key === PROFILE_KEY || key === DECKS_KEY) saved();
}

/** Asks the browser not to clear the game's storage when it is short of room. It may say no. */
export function keepStorage(): void {
  void navigator.storage?.persist?.().catch(() => false);
}

/** Where the profile is kept. */
export const PROFILE_KEY = 'card-game.profile';
/** Where a match against the computer is kept until it is over. */
export const MATCH_KEY = 'card-game.match';
/** Where recorded matches wait to be sent. */
export const RECORDS_KEY = 'card-game.records';
/** Where the built decks are kept. */
export const DECKS_KEY = 'card-game.decks';
