// The browser's local storage, which can be switched off or full: a read then finds nothing and a write does
// nothing, so the game still works for the visit.
export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores the text, or removes the key for null. */
export function writeStored(key: string, text: string | null): void {
  try {
    if (text === null) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
  } catch {
    // Nothing to do: what it holds stays in memory until the page is closed.
  }
}

/** Asks the browser not to clear the game's storage when it is short of room. It may say no. */
export function keepStorage(): void {
  void navigator.storage?.persist?.().catch(() => false);
}
