// Locked heroes: how they look in a list, and the sheet that shows what one does and unlocks it for gold.
import { canUnlock, heroUnlocked } from '../game/collection';
import { CARDS, DECKS, HEROES, abilityText } from '../game/content';
import type { HeroDef } from '../game/types';
import { picture, ui } from './art';
import { cardFace } from './card-view';
import { colorClasses, esc, marked } from './common';
import { buyHero, getProfile } from './profile';

/** The hero whose sheet is open. */
let open: string | null = null;

export const isUnlocked = (heroId: string): boolean => heroUnlocked(getProfile(), heroId);

export const priceTag = (h: HeroDef): string => `<span class="price">${ui('gold')}${h.price ?? 0}</span>`;

/** The hero's ready-made deck, which is what playing as them starts with. */
export const readyDeckOf = (heroId: string): string | undefined => Object.values(DECKS).find((d) => d.heroId === heroId)?.id;

export function renderHeroSheet(): string {
  const h = open ? HEROES[open] : undefined;
  if (!h) return '';
  const profile = getProfile();
  const short = (h.price ?? 0) - profile.gold;
  const cards = Object.values(CARDS)
    .filter((def) => def.signature === h.id)
    .map((def) => `<span class="card ${colorClasses(def)}">${cardFace(def)}</span>`)
    .join('');
  return `<div class="sheet hero-sheet ${colorClasses(h)}">
    <span class="portrait">${picture('heroes', h.id)}<b class="health">${h.health}</b></span>
    <div class="sheet-text"><h2>${esc(h.name)}</h2><p><strong>${esc(h.ability.name)}.</strong> ${marked(abilityText(h.ability))}</p></div>
    <div class="hero-cards">${cards}</div>
    <p class="level-note">Signature cards, in their ready-made deck</p>
    <button class="btn primary wide" data-act="hero-unlock" ${canUnlock(profile, h.id) ? '' : 'disabled'}>Unlock ${priceTag(h)}</button>
    <p class="level-note">${short > 0 ? `${short} more gold to go. You have ${profile.gold}.` : `You have ${ui('gold')}${profile.gold}`}</p>
    <button class="btn wide" data-act="hero-close">Not now</button>
  </div>`;
}

/** Handles a tap on a locked hero or its sheet. Returns the hero just unlocked, or whether it was handled. */
export function heroTap(data: DOMStringMap): HeroDef | boolean {
  switch (data.act) {
    case 'hero-locked':
      open = data.hero ?? null;
      return true;
    case 'hero-close':
      open = null;
      return true;
    case 'hero-unlock': {
      const h = open ? HEROES[open] : undefined;
      if (!h || !buyHero(h.id)) return true;
      open = null;
      return h;
    }
  }
  return false;
}
