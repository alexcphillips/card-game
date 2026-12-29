// The collection screen: every card there is, owned or not, to browse.
import { RARITIES, RARITY_NAMES, collectible, collectionProgress, ownedCount } from '../game/collection';
import { copyLimit } from '../game/colors';
import type { Faction } from '../game/types';
import { arrange, listTap, newListView, renderCardRow, renderListControls } from './card-list';
import type { ListView } from './card-list';
import { getProfile } from './profile';

const COLORS: Faction[] = ['red', 'green', 'blue', 'white', 'black'];

type Tab = 'all' | 'owned' | 'unowned';
const TAB_NAMES: Record<Tab, string> = { all: 'All', owned: 'Owned', unowned: 'Unowned' };
const EMPTY_TAB: Record<Tab, string> = {
  all: 'No cards of those colors.',
  owned: 'You own none of these yet. Card packs hold more.',
  unowned: 'Nothing left to find here: you own every one.',
};

let open = false;
let tab: Tab = 'all';
let view: ListView = newListView();

export const collectionIsOpen = (): boolean => open;

export function renderCollection(): string {
  const profile = getProfile();
  const all = collectible();
  const { owned, total } = collectionProgress(profile);
  const byRarity = RARITIES.map((rarity) => {
    const ofRarity = all.filter((def) => def.rarity === rarity);
    const have = ofRarity.filter((def) => ownedCount(profile, def.id) > 0).length;
    return `${RARITY_NAMES[rarity]} ${have}/${ofRarity.length}`;
  }).join(' · ');
  const shown = arrange(
    all.filter((def) => tab === 'all' || (ownedCount(profile, def.id) > 0) === (tab === 'owned')),
    view,
  );
  const rows = shown
    .map((def) => {
      const have = ownedCount(profile, def.id);
      const side = `<span class="pack-note">${have > 0 ? `Own ${have} of ${copyLimit(def)}` : 'Not owned'}</span>`;
      return renderCardRow(def, view, side, have > 0 ? '' : 'unowned');
    })
    .join('');
  const tabs = (Object.keys(TAB_NAMES) as Tab[])
    .map((t) => `<button class="chip ${tab === t ? 'on' : ''}" data-act="col-tab" data-tab="${t}">${TAB_NAMES[t]}</button>`)
    .join('');
  return `<div class="builder">
    <div class="builder-head">
      <div class="builder-top"><button class="back" data-act="col-close">Back</button><h1>Collection</h1></div>
      <p class="hint">You own ${owned} of ${total} cards. ${byRarity}</p>
      <div class="chips tabs">${tabs}</div>
      ${renderListControls(view, COLORS)}
    </div>
    <div class="pool">${rows || `<p class="hint">${EMPTY_TAB[tab]}</p>`}</div>
  </div>`;
}

/** Handles a tap that belongs to the collection screen. Returns whether it did. */
export function collectionTap(data: DOMStringMap): boolean {
  if (data.act === 'col-open') {
    open = true;
    tab = 'all';
    view = newListView();
    return true;
  }
  if (!open) return false;
  switch (data.act) {
    case 'col-close':
      open = false;
      return true;
    case 'col-tab':
      if (data.tab === 'all' || data.tab === 'owned' || data.tab === 'unowned') tab = data.tab;
      return true;
  }
  return listTap(view, data, COLORS);
}
