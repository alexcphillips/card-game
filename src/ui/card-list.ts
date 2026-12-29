// A grid of cards with a color filter and sorts. The deck builder and the collection both show their cards
// this way, so the grid and its controls live here once.
import { RARITIES } from '../game/collection';
import { colorsOf } from '../game/colors';
import type { CardDef, Faction } from '../game/types';
import { ui } from './art';
import { cardFace } from './card-view';
import { colorClasses, esc } from './common';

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
  /** The card held up large. */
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
  const orbs =
    colors.length < 2
      ? ''
      : `<div class="orbs">${colors
          .map((c) => `<button class="orb ${c} ${view.colors.has(c) ? 'on' : ''}" data-act="list-color" data-color="${c}" aria-label="Show ${c}" aria-pressed="${view.colors.has(c)}">${ui(c)}</button>`)
          .join('')}</div>`;
  const sorts = SORTS.map((sort) => {
    const on = view.sort === sort;
    return `<button class="${on ? 'on' : ''}" data-act="list-sort" data-sort="${sort}">${SORT_NAMES[sort]}${on ? (view.descending ? ' ↓' : ' ↑') : ''}</button>`;
  }).join('');
  return `<div class="controls">${orbs}<div class="segments slim">${sorts}</div></div>`;
}

/** One card of the grid, which a tap holds up large. `under` is what sits below it: a stepper or a count. */
export const renderGridCard = (def: CardDef, under: string, classes = ''): string => `<div class="cell ${classes}">
    <button class="card ${colorClasses(def)}" data-act="list-open" data-card="${def.id}" aria-label="${esc(def.name)}">${cardFace(def)}</button>
    ${under}
  </div>`;

/** Handles a tap on the controls or on a card. `colors` are the ones the filter offers. Returns whether it did. */
export function listTap(view: ListView, data: DOMStringMap, colors: Faction[]): boolean {
  switch (data.act) {
    case 'list-open':
      view.open = data.card ?? null;
      return true;
    case 'list-close':
      view.open = null;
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
