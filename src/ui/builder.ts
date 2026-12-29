// The deck builder: pick a hero, then add and remove cards until the deck is legal. A deck is built from the
// cards the player owns. Built decks are kept in the browser's local storage. Like the match screen, it is
// redrawn from its state and reads taps from data-act.
import { ownedCount, ownsDeck } from '../game/collection';
import { DECK_SIZE, colorsOf, copyLimit, deckBreaks } from '../game/colors';
import { HEROES, abilityText, card, hero, land, landText } from '../game/content';
import {
  DECK_NAME_MAX,
  changeCount,
  deckSize,
  legalCards,
  legalLands,
  newDeck,
  parseSavedDecks,
  serializeSavedDecks,
} from '../game/saved-decks';
import type { CardDef, DeckDef } from '../game/types';
import { arrange, listTap, newListView, renderCardRow, renderListControls } from './card-list';
import type { ListView } from './card-list';
import { colorClasses, colorNames, esc } from './common';
import { getProfile } from './profile';
import { readStored, writeStored } from './storage';

const STORAGE_KEY = 'card-game.decks';

/** Which cards the list shows: the ones the player owns, the ones in the deck, or the ones still to find. */
type Tab = 'owned' | 'deck' | 'unowned';
const TAB_NAMES: Record<Tab, string> = { owned: 'Owned', deck: 'In deck', unowned: 'Unowned' };

interface EditScreen {
  kind: 'edit';
  draft: DeckDef;
  saved: boolean;
  tab: Tab;
  view: ListView;
  confirmDelete: boolean;
}
type Screen = { kind: 'heroes' } | EditScreen;

let screen: Screen | null = null;
let decks: DeckDef[] = parseSavedDecks(readStored(STORAGE_KEY));

const storeDecks = (): void => writeStored(STORAGE_KEY, serializeSavedDecks(decks));

export const getDecks = (): DeckDef[] => decks;

/** Puts restored decks in place of these. */
export function replaceDecks(restored: DeckDef[]): void {
  decks = restored;
  screen = null;
  storeDecks();
}

export const builderOpen = (): boolean => screen !== null;

const owned = (cardId: string): number => ownedCount(getProfile(), cardId);

/** Whether the deck can be played: legal for its hero, and made only of cards the player owns. */
export const isPlayable = (deck: DeckDef): boolean =>
  deckBreaks(hero(deck.heroId), deck.cards, card).length === 0 && ownsDeck(getProfile(), deck);

const copyDeck = (deck: DeckDef): DeckDef => ({ ...deck, cards: deck.cards.map((entry) => ({ ...entry })) });

function editScreen(draft: DeckDef, saved: boolean): EditScreen {
  // Opens on the owned cards with nothing filtered out, cheapest first.
  return { kind: 'edit', draft, saved, tab: 'owned', view: newListView(), confirmDelete: false };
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

function shownCards(state: EditScreen): CardDef[] {
  const inDeck = new Set(state.draft.cards.map((entry) => entry.id));
  const ofTab = legalCards(hero(state.draft.heroId)).filter((def) =>
    state.tab === 'deck' ? inDeck.has(def.id) : state.tab === 'owned' ? owned(def.id) > 0 : owned(def.id) === 0,
  );
  return arrange(ofTab, state.view);
}

/** What sits at the right of a row: the buttons to add and remove copies, or a note for a card not owned. */
function renderStepper(def: CardDef, count: number, full: boolean): string {
  const have = owned(def.id);
  if (have === 0) return '<span class="pack-note">Not owned<br>Find it in a pack</span>';
  const limit = Math.min(copyLimit(def), have);
  return `<span class="stepper">
      <button data-act="b-less" data-card="${def.id}" ${count === 0 ? 'disabled' : ''} aria-label="Remove one ${esc(def.name)}">−</button>
      <b>${count}<small>/${limit}</small></b>
      <button data-act="b-more" data-card="${def.id}" ${count >= limit || full ? 'disabled' : ''} aria-label="Add one ${esc(def.name)}">+</button>
    </span>`;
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
    .map((def) => {
      const count = counts.get(def.id) ?? 0;
      return renderCardRow(def, state.view, renderStepper(def, count, full), count > 0 ? 'in-deck' : '');
    })
    .join('');
  const tabs = (Object.keys(TAB_NAMES) as Tab[])
    .map((tab) => `<button class="chip ${state.tab === tab ? 'on' : ''}" data-act="b-tab" data-tab="${tab}">${TAB_NAMES[tab]}</button>`)
    .join('');
  const lands = legalLands(h)
    .map((def) => `<button class="chip ${draft.landId === def.id ? 'on' : ''}" data-act="b-land" data-land="${def.id}">${esc(def.name)}</button>`)
    .join('');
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
      <div class="chips lands"><small>Land</small>${lands}</div>
      <p class="hint">${esc(landText(land(draft.landId)))}</p>
      <div class="chips tabs">${tabs}</div>
      ${renderListControls(state.view, colorsOf(h))}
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
  if (screen?.kind !== 'edit') return false;
  const state = screen;
  // A one-color hero's cards are all one color, so its filter offers nothing.
  if (listTap(state.view, data, colorsOf(hero(state.draft.heroId)))) return true;
  if (!data.act?.startsWith('b-')) return false;
  if (data.act !== 'b-delete') state.confirmDelete = false;
  switch (data.act) {
    case 'b-more':
    case 'b-less':
      if (data.card && legalCards(hero(state.draft.heroId)).some((def) => def.id === data.card)) {
        changeCount(state.draft, data.card, data.act === 'b-more' ? 1 : -1, owned(data.card));
      }
      return true;
    case 'b-land': {
      const found = legalLands(hero(state.draft.heroId)).find((def) => def.id === data.land);
      if (found) state.draft.landId = found.id;
      return true;
    }
    case 'b-tab':
      if (data.tab === 'owned' || data.tab === 'deck' || data.tab === 'unowned') state.tab = data.tab;
      return true;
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
