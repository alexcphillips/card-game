// The Play tab: the hero you play as, the opponent's difficulty, and Play. Tapping the hero opens the screen to pick another.
import { HEROES, abilityText, hero } from '../game/content';
import type { DeckDef } from '../game/types';
import { picture, ui } from './art';
import { playableDecks } from './builder';
import { colorClasses, esc, marked } from './common';
import { isUnlocked, priceTag } from './heroes';
import { renderChestGoal, renderGoals, renderGold, renderLevels } from './profile';
import { readStored, writeStored } from './storage';

const CHOSEN_KEY = 'card-game.chosen-deck';
let chosen = readStored(CHOSEN_KEY);

export function chooseDeck(id: string): void {
  chosen = id;
  picking = false;
  writeStored(CHOSEN_KEY, id);
}

/** The deck the Play button takes: the one last chosen, or the first when that one is gone. */
export function chosenDeck(): DeckDef {
  const decks = playableDecks();
  return decks.find((d) => d.id === chosen) ?? decks[0]!;
}

/** Whether the screen for picking a hero is open. */
let picking = false;
export const pickerIsOpen = (): boolean => picking;

/** Handles a tap that belongs to the hero on the Play tab. Returns whether there is something to redraw. */
export function homeTap(act: string | undefined): boolean {
  if (act !== 'pick-open' && act !== 'pick-close') return false;
  picking = act === 'pick-open';
  return true;
}

export function renderHome(): string {
  const deck = chosenDeck();
  const h = hero(deck.heroId);
  return `<section class="screen home">
    <header class="screen-head">${renderGold()}<span class="grow"></span><button class="icon-btn" data-act="bk-open" aria-label="Settings">${ui('settings')}</button></header>
    <div class="scroll" data-scroll="home">
      <button class="champion ${colorClasses(h)}" data-act="pick-open" aria-label="${esc(h.name)}, ${esc(deck.name)}. Change hero">
        <span class="champion-art">${picture('heroes', h.id)}</span>
        <span class="champion-health">${h.health}</span>
        <span class="champion-change">${ui('swap')}Change</span>
        <span class="champion-text"><b>${esc(h.name)}</b><small>${esc(deck.name)}</small><span><strong>${esc(h.ability.name)}.</strong> ${marked(abilityText(h.ability))}</span></span>
      </button>
      ${renderLevels()}
      <button class="btn primary play-btn" data-act="start">${ui('play')}Play</button>
      ${renderChestGoal()}
      ${renderGoals()}
    </div>
  </section>`;
}

/** Every hero that can be played now, with their deck: one tap picks. Then the locked ones, which open their sheet. */
export function renderPicker(): string {
  const now = chosenDeck().id;
  const decks = playableDecks();
  const tile = (d: DeckDef): string => {
    const h = hero(d.heroId);
    return `<button class="hero-tile ${colorClasses(h)} ${d.id === now ? 'now' : ''}" data-act="choose-deck" data-deck="${d.id}" ${d.id === now ? 'aria-current="true"' : ''}>
      <span class="champion-art">${picture('heroes', h.id)}</span>
      <span class="champion-health">${h.health}</span>
      <span class="champion-text"><b>${esc(h.name)}</b><small>${esc(d.name)}</small><span>${marked(abilityText(h.ability))}</span></span>
    </button>`;
  };
  const group = (title: string, list: DeckDef[]): string => (list.length > 0 ? `<h2 class="group">${title}</h2><div class="heroes">${list.map(tile).join('')}</div>` : '');
  const locked = Object.values(HEROES)
    .filter((h) => !isUnlocked(h.id))
    .map(
      (h) => `<button class="hero-tile locked ${colorClasses(h)}" data-act="hero-locked" data-hero="${h.id}" aria-label="${esc(h.name)}, locked, ${h.price} gold">
      <span class="champion-art">${picture('heroes', h.id)}</span>
      <span class="champion-lock">${ui('lock')}</span>
      <span class="champion-text"><b>${esc(h.name)}</b><span>${marked(abilityText(h.ability))}</span>${priceTag(h)}</span>
    </button>`,
    )
    .join('');
  const mine = decks.filter((d) => d.id.startsWith('custom-'));
  const ready = decks.filter((d) => !d.id.startsWith('custom-'));
  return `<section class="screen">
    <header class="screen-head"><button class="btn small" data-act="pick-close">Back</button><h1>Heroes</h1>${renderGold()}</header>
    <div class="scroll" data-scroll="picker">${group('Your decks', mine)}${mine.length > 0 ? group('Ready to play', ready) : `<div class="heroes">${ready.map(tile).join('')}</div>`}${locked ? `<h2 class="group">Unlock with gold</h2><div class="heroes">${locked}</div>` : ''}</div>
  </section>`;
}
