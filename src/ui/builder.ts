// The deck builder: pick a hero, then add and remove cards until the deck is legal. A deck is built from the
// cards the player owns. Built decks are kept in the browser's local storage. Like the match screen, it is
// redrawn from its state and reads taps from data-act.
import { ownedCount, ownsDeck } from '../game/collection';
import { DECK_SIZE, colorsOf, copyLimit, deckBreaks } from '../game/colors';
import { DECKS, HEROES, abilityText, card, hero, land, landText } from '../game/content';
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
import { picture } from './art';
import { arrange, listTap, newListView, renderGridCard, renderListControls } from './card-list';
import type { ListView } from './card-list';
import { renderCardSheet } from './card-view';
import { colorClasses, esc, marked } from './common';
import { isUnlocked, priceTag } from './heroes';
import { getProfile } from './profile';
import { DECKS_KEY, readStored, writeStored } from './storage';

/** Which cards the list shows: the ones the player owns, the ones in the deck, or the ones still to find. */
type Tab = 'owned' | 'deck' | 'unowned';
const TAB_NAMES: Record<Tab, string> = { owned: 'Owned', deck: 'In deck', unowned: 'Missing' };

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
let decks: DeckDef[] = parseSavedDecks(readStored(DECKS_KEY));

const storeDecks = (): void => writeStored(DECKS_KEY, serializeSavedDecks(decks));

export const getDecks = (): DeckDef[] => decks;

/** Puts restored decks in place of these. */
export function replaceDecks(restored: DeckDef[]): void {
  decks = restored;
  screen = null;
  storeDecks();
}

export const builderOpen = (): boolean => screen !== null;

const owned = (cardId: string): number => ownedCount(getProfile(), cardId);

/** Whether the deck can be played: its hero unlocked, legal for them, and made only of cards the player owns. */
export const isPlayable = (deck: DeckDef): boolean =>
  isUnlocked(deck.heroId) && deckBreaks(hero(deck.heroId), deck.cards, card).length === 0 && ownsDeck(getProfile(), deck);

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

/** The decks a player can take into a match now: their own finished ones, then the ready-made ones of unlocked heroes. */
export const playableDecks = (): DeckDef[] => [...decks.filter(isPlayable), ...Object.values(DECKS).filter((d) => isUnlocked(d.heroId))];

/** A deck as a wide tile with its hero's picture. */
function renderTile(d: DeckDef, act: string, status: string, classes = ''): string {
  const h = hero(d.heroId);
  return `<button class="tile ${colorClasses(h)} ${classes}" data-act="${act}" data-deck="${d.id}">
    <span class="tile-art">${picture('heroes', h.id)}</span>
    <span class="tile-text"><b>${esc(d.name)}</b><small>${esc(status)}</small></span>
  </button>`;
}

/** The Decks tab: the player's decks to change, and the ready-made ones to take into a match. */
export function renderDecks(): string {
  const mine = decks
    .map((d) => {
      const size = deckSize(d);
      return renderTile(d, 'b-edit', isPlayable(d) ? `${hero(d.heroId).name} · tap to edit` : `Not finished · ${size} of ${DECK_SIZE} cards`, isPlayable(d) ? '' : 'unfinished');
    })
    .join('');
  const ready = Object.values(DECKS)
    .filter((d) => isUnlocked(d.heroId))
    .map((d) => renderTile(d, 'choose-deck', d.blurb))
    .join('');
  return `<section class="screen">
    <header class="screen-head"><h1>Decks</h1><button class="btn primary small" data-act="b-new">New deck</button></header>
    <div class="scroll" data-scroll="decks">
      <h2 class="group">Your decks</h2>${mine || '<p class="empty-note">Build one from the cards you own.</p>'}
      <h2 class="group">Ready to play</h2>${ready}
    </div>
  </section>`;
}

function renderHeroes(): string {
  // Locked ones after the ones that can be used.
  const heroes = Object.values(HEROES)
    .sort((a, b) => Number(isUnlocked(b.id)) - Number(isUnlocked(a.id)))
    .map((h) => {
      const locked = !isUnlocked(h.id);
      const pool = legalCards(h);
      const have = pool.filter((def) => owned(def.id) > 0).length;
      return `<button class="tile tall ${colorClasses(h)} ${locked ? 'locked' : ''}" data-act="${locked ? 'hero-locked' : 'b-hero'}" data-hero="${h.id}">
        <span class="tile-art">${picture('heroes', h.id)}</span>
        <span class="tile-text"><b>${esc(h.name)}</b><small>${locked ? `Locked ${priceTag(h)}` : `${h.health} health · you own ${have} of ${pool.length} cards`}</small>
          <span><strong>${esc(h.ability.name)}.</strong> ${marked(abilityText(h.ability))}</span></span>
      </button>`;
    })
    .join('');
  return `<section class="screen full">
    <header class="screen-head"><button class="btn small" data-act="b-close">Back</button><h1>Choose a hero</h1></header>
    <div class="scroll" data-scroll="heroes">${heroes}</div>
  </section>`;
}

function shownCards(state: EditScreen): CardDef[] {
  const inDeck = new Set(state.draft.cards.map((entry) => entry.id));
  const ofTab = legalCards(hero(state.draft.heroId)).filter((def) =>
    state.tab === 'deck' ? inDeck.has(def.id) : state.tab === 'owned' ? owned(def.id) > 0 : owned(def.id) === 0,
  );
  return arrange(ofTab, state.view);
}

/** What sits under a card: the buttons to add and remove copies, or a note for a card not owned. */
function renderStepper(def: CardDef, count: number, full: boolean): string {
  const have = owned(def.id);
  if (have === 0) return '<span class="copies note">Not owned</span>';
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
  const cells = shownCards(state)
    .map((def) => {
      const count = counts.get(def.id) ?? 0;
      return renderGridCard(def, renderStepper(def, count, full), owned(def.id) === 0 ? 'missing' : count > 0 ? 'in-deck' : '');
    })
    .join('');
  const tabs = (Object.keys(TAB_NAMES) as Tab[])
    .map((tab) => `<button class="${state.tab === tab ? 'on' : ''}" data-act="b-tab" data-tab="${tab}">${TAB_NAMES[tab]}</button>`)
    .join('');
  const lands = legalLands(h)
    .map((def) => `<button class="${draft.landId === def.id ? 'on' : ''}" data-act="b-land" data-land="${def.id}">${picture('lands', def.id)}${esc(def.name)}</button>`)
    .join('');
  const remove = !state.saved
    ? ''
    : state.confirmDelete
      ? '<button class="btn danger" data-act="b-delete-yes">Really delete?</button>'
      : '<button class="btn" data-act="b-delete">Delete</button>';
  return `<section class="screen full ${colorClasses(h)}">
    <header class="screen-head">
      <button class="btn small" data-act="b-close">Back</button>
      <input class="deck-title" data-input="b-name" value="${esc(draft.name)}" maxlength="${DECK_NAME_MAX}" aria-label="Deck name" />
      <span class="count ${playable ? 'ok' : ''}">${size}<small> / ${DECK_SIZE}</small></span>
    </header>
    <div class="scroll" data-scroll="builder">
      <div class="panel deck-info">
        <p><strong>${esc(h.ability.name)}.</strong> ${marked(abilityText(h.ability))}</p>
        ${renderCurve(draft)}
        <div class="segments slim lands">${lands}</div>
        <p>${marked(landText(land(draft.landId)))}</p>
      </div>
      <div class="screen-tools sticky"><div class="segments">${tabs}</div>${renderListControls(state.view, colorsOf(h))}</div>
      <div class="grid">${cells}</div>${cells ? '' : `<p class="empty-note">${EMPTY_TAB[state.tab]}</p>`}
    </div>
    <footer class="screen-foot">
      ${remove}
      <button class="btn" data-act="b-save">Save</button>
      <button class="btn primary grow" data-act="b-play" ${playable ? '' : 'disabled'}>${playable ? 'Play' : size < DECK_SIZE ? `Add ${DECK_SIZE - size} more` : 'Not ready'}</button>
    </footer>
    ${state.view.open ? renderCardSheet(state.view.open, 'list-close') : ''}
  </section>`;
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
