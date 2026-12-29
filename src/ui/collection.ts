// The Cards tab: every card there is, owned or not, to browse.
import { collectible, collectionProgress, ownedCount } from '../game/collection';
import { copyLimit } from '../game/colors';
import type { Faction } from '../game/types';
import { arrange, listTap, newListView, renderGridCard, renderListControls } from './card-list';
import { renderCardSheet } from './card-view';
import { getProfile } from './profile';

const COLORS: Faction[] = ['red', 'green', 'blue', 'white', 'black'];

type Tab = 'all' | 'owned' | 'unowned';
const TAB_NAMES: Record<Tab, string> = { all: 'All', owned: 'Owned', unowned: 'Missing' };
const EMPTY_TAB: Record<Tab, string> = {
  all: 'No cards of those colors.',
  owned: 'You own none of these yet. Card packs hold more.',
  unowned: 'Nothing left to find here: you own every one.',
};

let tab: Tab = 'all';
const view = newListView();

export function renderCollection(): string {
  const profile = getProfile();
  const { owned, total } = collectionProgress(profile);
  const cells = arrange(
    collectible().filter((def) => tab === 'all' || (ownedCount(profile, def.id) > 0) === (tab === 'owned')),
    view,
  )
    .map((def) => {
      const have = ownedCount(profile, def.id);
      const pips = Array.from({ length: copyLimit(def) }, (_, i) => `<i class="${i < have ? 'full' : ''}"></i>`).join('');
      return renderGridCard(def, `<span class="copies" aria-label="You own ${have} of ${copyLimit(def)}">${pips}</span>`, have > 0 ? '' : 'missing');
    })
    .join('');
  const tabs = (Object.keys(TAB_NAMES) as Tab[])
    .map((t) => `<button class="${tab === t ? 'on' : ''}" data-act="col-tab" data-tab="${t}">${TAB_NAMES[t]}</button>`)
    .join('');
  const have = view.open ? ownedCount(profile, view.open) : 0;
  return `<section class="screen">
    <header class="screen-head"><h1>Cards</h1><span class="count">${owned}<small> / ${total}</small></span></header>
    <div class="screen-tools"><div class="segments">${tabs}</div>${renderListControls(view, COLORS)}</div>
    <div class="scroll" data-scroll="cards"><div class="grid">${cells}</div>${cells ? '' : `<p class="empty-note">${EMPTY_TAB[tab]}</p>`}</div>
    ${view.open ? renderCardSheet(view.open, 'list-close', have > 0 ? `You own ${have}.` : 'Not owned yet. Find it in a card pack.') : ''}
  </section>`;
}

/** Handles a tap that belongs to the Cards tab, which must be the one showing. Returns whether it did. */
export function collectionTap(data: DOMStringMap): boolean {
  if (data.act === 'col-tab') {
    if (data.tab === 'all' || data.tab === 'owned' || data.tab === 'unowned') tab = data.tab;
    return true;
  }
  return listTap(view, data, COLORS);
}
