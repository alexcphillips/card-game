// The Settings screen: a backup of everything owned as one piece of text, and the credits.
import { makeBackup, readBackup } from '../game/backup';
import { collectionProgress } from '../game/collection';
import { getDecks, replaceDecks } from './builder';
import { esc } from './common';
import { getProfile, replaceProfile } from './profile';

let open = false;
let pasted = '';
let note = '';
let confirming = false;

export const backupIsOpen = (): boolean => open;

export function renderBackup(): string {
  const found = confirming ? readBackup(pasted) : null;
  const ask = found
    ? `<p class="note">That backup has ${found.profile.gold} gold, ${collectionProgress(found.profile).owned} different cards and ${found.decks.length} built ${found.decks.length === 1 ? 'deck' : 'decks'}. It replaces what is on this device.</p>
       <button class="btn danger wide" data-act="bk-restore-yes">Replace with the backup</button>`
    : '<button class="btn wide" data-act="bk-restore">Restore</button>';
  return `<section class="screen full">
    <header class="screen-head"><button class="btn small" data-act="bk-close">Back</button><h1>Settings</h1></header>
    <div class="scroll" data-scroll="settings">
      <div class="panel stack">
        <h2>Back up your game</h2>
        <p>Your cards, gold, shards, chests, goals and decks are saved to your account. You can also copy this code somewhere safe, or paste it on another device to carry on there.</p>
        <textarea class="code" readonly rows="3" aria-label="Your backup code">${esc(makeBackup(getProfile(), getDecks()))}</textarea>
        <button class="btn primary wide" data-act="bk-copy">Copy the code</button>
      </div>
      <div class="panel stack">
        <h2>Restore a backup</h2>
        <textarea class="code" rows="3" data-input="bk-paste" placeholder="Paste a backup code here" aria-label="Backup code to restore">${esc(pasted)}</textarea>
        ${ask}
        ${note ? `<p class="note" role="status">${esc(note)}</p>` : ''}
      </div>
      <div class="panel stack">
        <h2>Credits</h2>
        <p>Pictures by Lorc, Delapouite and the other artists of <a href="https://game-icons.net" target="_blank" rel="noopener">game-icons.net</a>, used under <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a>.</p>
        <p>Set in Germania One and Alegreya Sans, under the SIL Open Font License.</p>
      </div>
    </div>
  </section>`;
}

export function backupInput(el: HTMLTextAreaElement): void {
  if (open && el.dataset.input === 'bk-paste') pasted = el.value;
}

/** Handles a tap that belongs to the Settings screen. `redraw` is for a result that comes later. */
export function backupTap(act: string | undefined, redraw: () => void): boolean {
  if (act === 'bk-open') {
    open = true;
    pasted = note = '';
    confirming = false;
    return true;
  }
  if (!open) return false;
  switch (act) {
    case 'bk-close':
      open = false;
      return true;
    case 'bk-copy': {
      const done = (text: string) => (): void => {
        note = text;
        redraw();
      };
      const failed = done("The browser wouldn't copy it. Select the code and copy it by hand.");
      if (navigator.clipboard) void navigator.clipboard.writeText(makeBackup(getProfile(), getDecks())).then(done('Copied.'), failed);
      else failed();
      return false;
    }
    case 'bk-restore':
      confirming = readBackup(pasted) !== null;
      note = confirming ? '' : "That isn't a whole backup code. Nothing was changed.";
      return true;
    case 'bk-restore-yes': {
      const found = readBackup(pasted);
      confirming = false;
      if (!found) return true;
      replaceProfile(found.profile);
      replaceDecks(found.decks);
      pasted = '';
      note = 'Restored.';
      return true;
    }
  }
  return false;
}
