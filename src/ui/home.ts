// The Play tab: pick a deck by swiping, pick the opponent, and play.
import { abilityText, hero } from '../game/content';
import type { DeckDef } from '../game/types';
import { picture, ui } from './art';
import { playableDecks } from './builder';
import { colorClasses, esc } from './common';
import { renderGoals, renderGold, renderLevels } from './profile';
import { readStored, writeStored } from './storage';

const CHOSEN_KEY = 'card-game.chosen-deck';
let chosen = readStored(CHOSEN_KEY);

export function chooseDeck(id: string): void {
  chosen = id;
  writeStored(CHOSEN_KEY, id);
}

/** The deck the Play button takes: the one last chosen, or the first when that one is gone. */
export function chosenDeck(): DeckDef {
  const decks = playableDecks();
  return decks.find((d) => d.id === chosen) ?? decks[0]!;
}

export function renderHome(): string {
  const now = chosenDeck();
  const slides = playableDecks()
    .map((d) => {
      const h = hero(d.heroId);
      return `<button class="slide ${colorClasses(h)}" data-act="slide" data-deck="${d.id}">
        <span class="slide-art">${picture('heroes', h.id)}</span>
        <span class="slide-health">${h.health}</span>
        <span class="slide-text"><b>${esc(d.name)}</b><small>${esc(h.name)}</small><span><strong>${esc(h.ability.name)}.</strong> ${esc(abilityText(h.ability))}</span></span>
      </button>`;
    })
    .join('');
  return `<section class="screen home">
    <header class="screen-head">${renderGold()}<span class="grow"></span><button class="icon-btn" data-act="bk-open" aria-label="Settings">${ui('settings')}</button></header>
    <div class="scroll" data-scroll="home">
      <div class="slides" data-slides data-now="${now.id}">${slides}</div>
      ${renderLevels()}
      <button class="btn primary play-btn" data-act="start">${ui('play')}Play</button>
      ${renderGoals()}
    </div>
  </section>`;
}

/** Puts the chosen deck in the middle and follows the player's swipes. Called after each redraw. */
export function wireSlides(root: HTMLElement): void {
  const strip = root.querySelector<HTMLElement>('[data-slides]');
  if (!strip) return;
  const slides = [...strip.querySelectorAll<HTMLElement>('.slide')];
  const middleOf = (el: HTMLElement): number => el.offsetLeft + el.offsetWidth / 2;
  const now = slides.find((el) => el.dataset.deck === strip.dataset.now);
  if (now) strip.scrollLeft = middleOf(now) - strip.clientWidth / 2;
  const mark = (el: HTMLElement | undefined): void => slides.forEach((other) => other.classList.toggle('now', other === el));
  mark(now);
  strip.addEventListener(
    'scroll',
    () => {
      const at = strip.scrollLeft + strip.clientWidth / 2;
      const nearest = slides.reduce((best, el) => (Math.abs(middleOf(el) - at) < Math.abs(middleOf(best) - at) ? el : best), slides[0]!);
      if (nearest.classList.contains('now')) return;
      mark(nearest);
      chooseDeck(nearest.dataset.deck!);
    },
    { passive: true },
  );
}

/** Slides a deck that is peeking in from the side into the middle. */
export function slideTo(root: HTMLElement, id: string): void {
  const el = root.querySelector<HTMLElement>(`.slide[data-deck="${id}"]`);
  const strip = el?.parentElement;
  if (el && strip) strip.scrollTo({ left: el.offsetLeft + el.offsetWidth / 2 - strip.clientWidth / 2, behavior: 'smooth' });
}
