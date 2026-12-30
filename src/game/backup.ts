// A backup: the profile and the built decks as one piece of text a player can keep or move to another device.
import { isProfileSave, parseProfile, serializeProfile } from './collection';
import type { Profile } from './collection';
import { parseSavedDecks, serializeSavedDecks } from './saved-decks';
import type { DeckDef } from './types';

const PREFIX = 'CARDS1-';

/** Card ids and deck names go through UTF-8, since base64 alone can't hold every letter a player may type. */
export function makeBackup(profile: Profile, decks: DeckDef[]): string {
  const bytes = new TextEncoder().encode(JSON.stringify({ profile: serializeProfile(profile), decks: serializeSavedDecks(decks) }));
  return PREFIX + btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
}

/** Reads a backup, or null when the text isn't a whole one: a damaged backup must never replace a good save. */
export function readBackup(text: string): { profile: Profile; decks: DeckDef[] } | null {
  const code = text.replace(/\s+/g, '');
  if (!code.startsWith(PREFIX)) return null;
  try {
    const bytes = Uint8Array.from(atob(code.slice(PREFIX.length)), (c) => c.charCodeAt(0));
    const { profile, decks } = JSON.parse(new TextDecoder().decode(bytes)) as { profile: string; decks: string };
    if (!isProfileSave(profile) || typeof decks !== 'string') return null;
    const built = parseSavedDecks(decks);
    return { profile: parseProfile(profile, built.map((d) => d.heroId)), decks: built };
  } catch {
    return null;
  }
}
