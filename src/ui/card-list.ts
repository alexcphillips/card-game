// A list of cards as rows, with a color filter and sorts. The deck builder and the collection screen both
// show their cards this way, so the rows and controls live here once.
import { RARITIES, RARITY_NAMES } from '../game/collection';
import { colorsOf } from '../game/colors';
import { KIND_NAMES, TYPE_NAMES, cardText } from '../game/content';
import type { CardDef, Faction } from '../game/types';
import { colorClasses, esc, shortText } from './common';

export type Sort = 'cost' | 'power' | 'rarity';
/** The direction a sort starts in: cheapest first, but strongest and rarest first. */
const SORT_STARTS_DESCENDING: Record<Sort, boolean> = { cost: false, power: true, rarity: true };
const SORT_NAMES: Record<Sort, string> = { cost: 'Cost', power: 'Power', rarity: 'Rarity' };
const SORTS = Object.keys(SORT_NAMES) as Sort[];

/** How one list is being looked at. */
export interface ListView {
  /** Colors to show. Empty shows every color. */
  colors: Set<Faction>;
  sort: Sort;
  descending: boolean;
  /** The card whose full rules are showing. */
  open: string | null;
}

/** Nothing filtered out, cheapest first. */
export const newListView = (): ListView => ({ colors: new Set(), sort: 'cost', descending: SORT_STARTS_DESCENDING.cost, open: null });

function sortKey(def: CardDef, sort: Sort): number {
  if (sort === 'cost') return def.cost;
  // A card with no attack of its own sorts below every unit.
  if (sort === 'power') return def.type === 'unit' ? (def.attack ?? 0) : -1;
  return RARITIES.indexOf(def.rarity ?? 'common');
}

/** The cards the view's color filter keeps, in the view's order. A two-color card is kept for either color. */
export function arrange(cards: CardDef[], view: ListView): CardDef[] {
  const direction = view.descending ? -1 : 1;
  return cards
    .filter((def) => view.colors.size === 0 || colorsOf(def).some((c) => view.colors.has(c)))
    .sort((a, b) => direction * (sortKey(a, view.sort) - sortKey(b, view.sort)) || a.cost - b.cost || a.name.localeCompare(b.name));
}

/** The color filter (several can be on at once) and the sorts. With fewer than two colors there is no filter to show. */
export function renderListControls(view: ListView, colors: Faction[]): string {
  const colorChips =
    colors.length < 2
      ? ''
      : `<div class="chips"><small>Color</small>${colors
          .map((c) => `<button class="chip color-${c} ${view.colors.has(c) ? 'on' : ''}" data-act="list-color" data-color="${c}">${c}</button>`)
          .join('')}</div>`;
  const sortChips = SORTS.map((sort) => {
    const on = view.sort === sort;
    const arrow = on ? (view.descending ? ' ↓' : ' ↑') : '';
    return `<button class="chip ${on ? 'on' : ''}" data-act="list-sort" data-sort="${sort}">${SORT_NAMES[sort]}${arrow}</button>`;
  }).join('');
  return `${colorChips}<div class="chips"><small>Sort</small>${sortChips}</div>`;
}

/** One card as a row. `side` is what sits at its right: a stepper, an owned count, a note. */
export function renderCardRow(def: CardDef, view: ListView, side: string, classes = ''): string {
  const open = view.open === def.id;
  const stats = def.type === 'unit' ? `${def.attack}/${def.health}` : TYPE_NAMES[def.type];
  const text = open ? cardText(def) || 'No abilities.' : shortText(def);
  return `<div class="pool-row ${colorClasses(def)} rarity-${def.rarity} ${classes}">
    <button class="pool-card" data-act="list-open" data-card="${def.id}">
      <span class="cost">${def.cost}</span>
      <span class="pool-name">${esc(def.name)} <small>${stats}${def.kind ? ` · ${KIND_NAMES[def.kind]}` : ''} · ${RARITY_NAMES[def.rarity ?? 'common']}${def.legendary ? ' · Legendary' : ''}${def.signature ? ' · Signature' : ''}</small></span>
      <span class="pool-text ${open ? 'open' : ''}">${esc(text)}</span>
    </button>
    ${side}
  </div>`;
}

/** Handles a tap on the controls or on a row. `colors` are the ones the filter offers. Returns whether it did. */
export function listTap(view: ListView, data: DOMStringMap, colors: Faction[]): boolean {
  switch (data.act) {
    case 'list-open':
      view.open = view.open === data.card ? null : (data.card ?? null);
      return true;
    case 'list-color': {
      const color = colors.find((c) => c === data.color);
      if (color && !view.colors.delete(color)) view.colors.add(color);
      return true;
    }
    case 'list-sort': {
      const sort = SORTS.find((s) => s === data.sort);
      if (!sort) return true;
      // Tapping the sort already in use turns it around.
      view.descending = view.sort === sort ? !view.descending : SORT_STARTS_DESCENDING[sort];
      view.sort = sort;
      return true;
    }
  }
  return false;
}
