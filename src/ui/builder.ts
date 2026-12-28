// The deck builder: pick a hero, then add and remove cards until the deck is legal. A deck is built from the
// cards the player owns. Built decks are kept in the browser's local storage. Like the match screen, it is
// redrawn from its state and reads taps from data-act.
import { RARITIES, RARITY_NAMES, ownedCount, ownsDeck } from '../game/collection';
import { DECK_SIZE, MAX_COPIES, colorsOf, deckBreaks } from '../game/colors';
import { HEROES, TYPE_NAMES, abilityText, card, cardText, hero } from '../game/content';
import {
  DECK_NAME_MAX,
  changeCount,
  deckSize,
  legalCards,
  newDeck,
  parseSavedDecks,
  serializeSavedDecks,
} from '../game/saved-decks';
import type { CardDef, DeckDef, Faction } from '../game/types';
import { colorClasses, colorNames, esc, shortText } from './common';
import { getProfile } from './profile';

const STORAGE_KEY = 'card-game.decks';

/** Which cards the list shows: the ones the player owns, the ones in the deck, or the ones still to find. */
type Tab = 'owned' | 'deck' | 'unowned';
type Sort = 'cost' | 'power' | 'rarity';
/** The direction a sort starts in: cheapest first, but strongest and rarest first. */
const SORT_STARTS_DESCENDING: Record<Sort, boolean> = { cost: false, power: true, rarity: true };
const SORT_NAMES: Record<Sort, string> = { cost: 'Cost', power: 'Power', rarity: 'Rarity' };
const TAB_NAMES: Record<Tab, string> = { owned: 'Owned', deck: 'In deck', unowned: 'Unowned' };

interface EditScreen {
  kind: 'edit';
  draft: DeckDef;
  saved: boolean;
  tab: Tab;
  /** Colors to show. Empty shows every color. */
  colors: Set<Faction>;
  sort: Sort;
  descending: boolean;
  open: string | null;
  confirmDelete: boolean;
}
type Screen = { kind: 'heroes' } | EditScreen;

let screen: Screen | null = null;
let decks: DeckDef[] = loadDecks();

function loadDecks(): DeckDef[] {
  try {
    return parseSavedDecks(localStorage.getItem(STORAGE_KEY));
  } catch {
    // Storage can be switched off (private browsing); the builder still works for this visit.
    return [];
  }
}

function storeDecks(): void {
  try {
    localStorage.setItem(STORAGE_KEY, serializeSavedDecks(decks));
  } catch {
    // Nothing to do: the decks stay in memory until the page is closed.
  }
}

export const builderOpen = (): boolean => screen !== null;

const owned = (cardId: string): number => ownedCount(getProfile(), cardId);

/** Whether the deck can be played: legal for its hero, and made only of cards the player owns. */
export const isPlayable = (deck: DeckDef): boolean =>
  deckBreaks(hero(deck.heroId), deck.cards, card).length === 0 && ownsDeck(getProfile(), deck);

const copyDeck = (deck: DeckDef): DeckDef => ({ ...deck, cards: deck.cards.map((entry) => ({ ...entry })) });

function editScreen(draft: DeckDef, saved: boolean): EditScreen {
  // Opens on the owned cards with nothing filtered out, cheapest first.
  return {
    kind: 'edit',
    draft,
    saved,
    tab: 'owned',
    colors: new Set(),
    sort: 'cost',
    descending: SORT_STARTS_DESCENDING.cost,
    open: null,
    confirmDelete: false,
  };
}

function saveDraft(draft: DeckDef): void {
  const kept = copyDeck(draft);
  kept.name = kept.name.trim().slice(0, DECK_NAME_MAX) || `${hero(kept.heroId).name} deck`;
  draft.name = kept.name;
  const index = decks.findIndex((d) => d.id === kept.id);
  if (index >= 0) decks[index] = kept;
  else decks.push(kept);
  storeDecks();
}

/** The saved decks as rows for the first screen: tap one to play it, or Edit to change it. */
export function renderSavedDecks(): string {
  const rows = decks
    .map((d) => {
      const h = hero(d.heroId);
      const size = deckSize(d);
      const ready = isPlayable(d);
      const status = ready ? `${size} cards` : `${size} of ${DECK_SIZE} cards · not finished`;
      return `<div class="saved-deck">
        <button class="deck ${colorClasses(h)} ${ready ? '' : 'unfinished'}" data-act="${ready ? 'play-saved' : 'b-edit'}" data-deck="${d.id}">
          <span class="deck-name">${esc(d.name)}</span>
          <span class="deck-hero">${esc(h.name)} · ${status}</span>
        </button>
        <button class="deck-edit" data-act="b-edit" data-deck="${d.id}" aria-label="Edit ${esc(d.name)}">Edit</button>
      </div>`;
    })
    .join('');
  return `<h2>Your decks</h2>${rows}<button class="build" data-act="b-new">Build a deck</button>`;
}

function renderHeroes(): string {
  const heroes = Object.values(HEROES)
    .map((h) => {
      const pool = legalCards(h);
      const have = pool.filter((def) => owned(def.id) > 0).length;
      return `<button class="deck ${colorClasses(h)}" data-act="b-hero" data-hero="${h.id}">
        <span class="deck-name">${esc(h.name)}</span>
        <span class="deck-hero">${esc(colorNames(h))} · ${h.health} health · you own ${have} of its ${pool.length} cards</span>
        <span class="deck-blurb">${esc(h.ability.name)}: ${esc(abilityText(h.ability))}</span>
      </button>`;
    })
    .join('');
  return `<div class="picker">
    <div class="builder-top"><button class="back" data-act="b-close">Back</button><h1>Choose a hero</h1></div>
    <p class="hint">The hero sets which colors of card the deck can hold.</p>
    ${heroes}
  </div>`;
}

function sortKey(def: CardDef, sort: Sort): number {
  if (sort === 'cost') return def.cost;
  // A card with no attack of its own sorts below every unit.
  if (sort === 'power') return def.type === 'unit' ? (def.attack ?? 0) : -1;
  return RARITIES.indexOf(def.rarity ?? 'common');
}

function shownCards(state: EditScreen): CardDef[] {
  const inDeck = new Set(state.draft.cards.map((entry) => entry.id));
  const direction = state.descending ? -1 : 1;
  return legalCards(hero(state.draft.heroId))
    .filter((def) => (state.tab === 'deck' ? inDeck.has(def.id) : state.tab === 'owned' ? owned(def.id) > 0 : owned(def.id) === 0))
    .filter((def) => state.colors.size === 0 || colorsOf(def).some((c) => state.colors.has(c)))
    .sort((a, b) => direction * (sortKey(a, state.sort) - sortKey(b, state.sort)) || a.cost - b.cost || a.name.localeCompare(b.name));
}

function renderRow(def: CardDef, count: number, full: boolean, open: boolean): string {
  const have = owned(def.id);
  const stats = def.type === 'unit' ? `${def.attack}/${def.health}` : TYPE_NAMES[def.type];
  const text = open ? cardText(def) || 'No abilities.' : shortText(def);
  const limit = Math.min(MAX_COPIES, have);
  const stepper =
    have === 0
      ? '<span class="pack-note">Not owned<br>Find it in a pack</span>'
      : `<span class="stepper">
      <button data-act="b-less" data-card="${def.id}" ${count === 0 ? 'disabled' : ''} aria-label="Remove one ${esc(def.name)}">−</button>
      <b>${count}<small>/${limit}</small></b>
      <button data-act="b-more" data-card="${def.id}" ${count >= limit || full ? 'disabled' : ''} aria-label="Add one ${esc(def.name)}">+</button>
    </span>`;
  return `<div class="pool-row ${colorClasses(def)} rarity-${def.rarity} ${count > 0 ? 'in-deck' : ''}">
    <button class="pool-card" data-act="b-open" data-card="${def.id}">
      <span class="cost">${def.cost}</span>
      <span class="pool-name">${esc(def.name)} <small>${stats} · ${RARITY_NAMES[def.rarity ?? 'common']}${def.signature ? ' · Signature' : ''}</small></span>
      <span class="pool-text ${open ? 'open' : ''}">${esc(text)}</span>
    </button>
    ${stepper}
  </div>`;
}

/** How many cards of the deck sit at each cost, the last column holding that cost and above. */
function renderCurve(draft: DeckDef): string {
  const TOP = 7;
  const columns = Array.from({ length: TOP + 1 }, () => 0);
  for (const entry of draft.cards) columns[Math.min(TOP, card(entry.id).cost)]! += entry.count;
  const tallest = Math.max(1, ...columns);
  const bars = columns
    .map((n, cost) => `<span><i style="height:${Math.round((n / tallest) * 100)}%"></i><small>${cost}${cost === TOP ? '+' : ''}</small></span>`)
    .join('');
  return `<div class="curve" aria-label="Cards at each cost">${bars}</div>`;
}

const EMPTY_TAB: Record<Tab, string> = {
  owned: 'You own none of these yet. Card packs hold more.',
  deck: 'No cards in the deck yet. Add some from Owned.',
  unowned: 'Nothing left to find here: you own every one.',
};

function renderEdit(state: EditScreen): string {
  const { draft } = state;
  const h = hero(draft.heroId);
  const size = deckSize(draft);
  const full = size >= DECK_SIZE;
  const playable = isPlayable(draft);
  const counts = new Map(draft.cards.map((entry) => [entry.id, entry.count]));
  const rows = shownCards(state)
    .map((def) => renderRow(def, counts.get(def.id) ?? 0, full, state.open === def.id))
    .join('');
  const tabs = (Object.keys(TAB_NAMES) as Tab[])
    .map((tab) => `<button class="chip ${state.tab === tab ? 'on' : ''}" data-act="b-tab" data-tab="${tab}">${TAB_NAMES[tab]}</button>`)
    .join('');
  const sorts = (Object.keys(SORT_NAMES) as Sort[])
    .map((sort) => {
      const on = state.sort === sort;
      const arrow = on ? (state.descending ? ' ↓' : ' ↑') : '';
      return `<button class="chip ${on ? 'on' : ''}" data-act="b-sort" data-sort="${sort}">${SORT_NAMES[sort]}${arrow}</button>`;
    })
    .join('');
  // A one-color hero's cards are all one color, so there is nothing to choose between.
  const heroColors = colorsOf(h);
  const colors =
    heroColors.length < 2
      ? ''
      : `<div class="chips"><small>Color</small>${heroColors
          .map((c) => `<button class="chip color-${c} ${state.colors.has(c) ? 'on' : ''}" data-act="b-color" data-color="${c}">${c}</button>`)
          .join('')}</div>`;
  const remove = !state.saved
    ? ''
    : state.confirmDelete
      ? '<button class="danger" data-act="b-delete-yes">Delete this deck?</button>'
      : '<button class="quiet" data-act="b-delete">Delete</button>';
  return `<div class="builder">
    <div class="builder-head">
      <div class="builder-top">
        <button class="back" data-act="b-close">Back</button>
        <input class="deck-title" data-input="b-name" value="${esc(draft.name)}" maxlength="${DECK_NAME_MAX}" aria-label="Deck name" />
      </div>
      <p class="hint">${esc(h.name)} (${esc(colorNames(h))}) · ${esc(h.ability.name)}: ${esc(abilityText(h.ability))}</p>
      <div class="builder-status">
        <b class="${playable ? 'ok' : ''}">${size} / ${DECK_SIZE}</b>
        ${renderCurve(draft)}
      </div>
      <div class="chips tabs">${tabs}</div>
      ${colors}
      <div class="chips"><small>Sort</small>${sorts}</div>
    </div>
    <div class="pool">${rows || `<p class="hint">${EMPTY_TAB[state.tab]}</p>`}</div>
    <div class="builder-foot">
      ${remove}
      <button class="quiet" data-act="b-save">Save</button>
      <button class="play" data-act="b-play" ${playable ? '' : 'disabled'}>${playable ? 'Save and play' : `${DECK_SIZE - size} more to play`}</button>
    </div>
  </div>`;
}

export function renderBuilder(): string {
  if (!screen) return '';
  return screen.kind === 'heroes' ? renderHeroes() : renderEdit(screen);
}

/** Typing in the deck's name. It is kept without a redraw, so the keyboard stays up. */
export function builderInput(el: HTMLInputElement): void {
  if (screen?.kind === 'edit' && el.dataset.input === 'b-name') screen.draft.name = el.value;
}

/**
 * Handles a tap that belongs to the builder. Returns the deck to start a match with, `true` when the tap was
 * handled and the screen should be redrawn, or `false` when it is not the builder's.
 */
export function builderTap(data: DOMStringMap): DeckDef | boolean {
  switch (data.act) {
    case 'b-new':
      screen = { kind: 'heroes' };
      return true;
    case 'b-hero': {
      const h = HEROES[data.hero ?? ''];
      if (h) screen = editScreen(newDeck(h, decks, owned), false);
      return true;
    }
    case 'b-edit': {
      const found = decks.find((d) => d.id === data.deck);
      if (found) screen = editScreen(copyDeck(found), true);
      return true;
    }
    case 'play-saved': {
      const found = decks.find((d) => d.id === data.deck);
      return found && isPlayable(found) ? copyDeck(found) : true;
    }
    case 'b-close':
      screen = null;
      return true;
  }
  if (screen?.kind !== 'edit' || !data.act?.startsWith('b-')) return false;
  const state = screen;
  if (data.act !== 'b-delete') state.confirmDelete = false;
  switch (data.act) {
    case 'b-more':
    case 'b-less':
      if (data.card && legalCards(hero(state.draft.heroId)).some((def) => def.id === data.card)) {
        changeCount(state.draft, data.card, data.act === 'b-more' ? 1 : -1, owned(data.card));
      }
      return true;
    case 'b-open':
      state.open = state.open === data.card ? null : (data.card ?? null);
      return true;
    case 'b-tab':
      if (data.tab === 'owned' || data.tab === 'deck' || data.tab === 'unowned') state.tab = data.tab;
      return true;
    case 'b-color': {
      const color = colorsOf(hero(state.draft.heroId)).find((c) => c === data.color);
      if (color && !state.colors.delete(color)) state.colors.add(color);
      return true;
    }
    case 'b-sort': {
      const sort = (Object.keys(SORT_NAMES) as Sort[]).find((s) => s === data.sort);
      if (!sort) return true;
      // Tapping the sort already in use turns it around.
      state.descending = state.sort === sort ? !state.descending : SORT_STARTS_DESCENDING[sort];
      state.sort = sort;
      return true;
    }
    case 'b-save':
      saveDraft(state.draft);
      screen = null;
      return true;
    case 'b-play': {
      if (!isPlayable(state.draft)) return true;
      saveDraft(state.draft);
      screen = null;
      return copyDeck(state.draft);
    }
    case 'b-delete':
      state.confirmDelete = true;
      return true;
    case 'b-delete-yes':
      decks = decks.filter((d) => d.id !== state.draft.id);
      storeDecks();
      screen = null;
      return true;
  }
  return false;
}
