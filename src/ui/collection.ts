// The Cards tab: every card there is, owned or not, to browse and to craft.
import { canCraft, collectible, collectionProgress, craftCost, ownedCount } from '../game/collection';
import { copyLimit } from '../game/colors';
import type { Faction } from '../game/types';
import { ui } from './art';
import { arrange, listTap, newListView, renderGridCard, renderListControls } from './card-list';
import { renderCardSheet } from './card-view';
import { buyCraft, getProfile, renderShards } from './profile';

const COLORS: Faction[] = ['red', 'green', 'blue', 'white', 'black'];

type Tab = 'all' | 'owned' | 'unowned';
const TAB_NAMES: Record<Tab, string> = { all: 'All', owned: 'Owned', unowned: 'Missing' };
const EMPTY_TAB: Record<Tab, string> = {
  all: 'No cards of those colors.',
  owned: 'You own none of these yet. Card packs hold more, and shards craft any card.',
  unowned: 'Nothing left to find here: you own every one.',
};

let tab: Tab = 'all';
const view = newListView();
/** Set once Craft is tapped: the next tap spends the shards. */
let confirming = false;

/** The button to craft the card held up. Nothing for a card with every copy owned. */
function renderCraft(cardId: string): string {
  const profile = getProfile();
  const cost = craftCost(profile, cardId);
  if (cost === null) return '';
  return `<button class="btn primary" data-act="craft" ${canCraft(profile, cardId) ? '' : 'disabled'}>${confirming ? 'Tap to spend' : 'Craft one'} <span class="price shards">${ui('shards')}${cost}</span></button>`;
}

/** How many copies are owned, and how far off crafting one is. */
function ownedNote(cardId: string): string {
  const profile = getProfile();
  const have = ownedCount(profile, cardId);
  const short = (craftCost(profile, cardId) ?? 0) - profile.shards;
  return `${have > 0 ? `You own ${have}.` : 'Not owned yet.'}${short > 0 ? ` ${short} more shards to craft one.` : ''}`;
}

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
  return `<section class="screen">
    <header class="screen-head"><h1>Cards</h1>${renderShards()}<span class="count">${owned}<small> / ${total}</small></span></header>
    <div class="screen-tools"><div class="segments">${tabs}</div>${renderListControls(view, COLORS)}</div>
    <div class="scroll" data-scroll="cards"><div class="grid">${cells}</div>${cells ? '' : `<p class="empty-note">${EMPTY_TAB[tab]}</p>`}</div>
    ${view.open ? renderCardSheet(view.open, 'list-close', ownedNote(view.open), renderCraft(view.open)) : ''}
  </section>`;
}

/** Handles a tap that belongs to the Cards tab, which must be the one showing. Returns whether it did. */
export function collectionTap(data: DOMStringMap): boolean {
  if (data.act === 'col-tab') {
    if (data.tab === 'all' || data.tab === 'owned' || data.tab === 'unowned') tab = data.tab;
    return true;
  }
  if (data.act === 'craft') {
    if (confirming && view.open) buyCraft(view.open);
    confirming = !confirming;
    return true;
  }
  confirming = false;
  return listTap(view, data, COLORS);
}
