// The player's profile (gold and owned cards) kept in the browser's local storage, and the card pack shop.
import { LEVELS, LEVEL_NAMES } from '../game/ai';
import type { Level } from '../game/ai';
import {
  DUPLICATE_GOLD,
  MATCH_GOLD,
  PACK_PRICE,
  PACK_SIZE,
  canBuyPack,
  collectionProgress,
  openPack,
  parseProfile,
  payMatch,
  refreshGoals,
  serializeProfile,
} from '../game/collection';
import type { MatchPay, PackCard, Profile } from '../game/collection';
import { card } from '../game/content';
import { goalDef } from '../game/goals';
import type { MatchReport } from '../game/goals';
import { ui } from './art';
import { cardFace } from './card-view';
import { colorClasses, esc } from './common';
import { readStored, writeStored } from './storage';

const STORAGE_KEY = 'card-game.profile';

const profile: Profile = parseProfile(readStored(STORAGE_KEY));

const store = (): void => writeStored(STORAGE_KEY, serializeProfile(profile));

export const getProfile = (): Profile => profile;

/** Puts a restored profile in place of this one. */
export function replaceProfile(restored: Profile): void {
  Object.assign(profile, restored);
  store();
}

/** The player's own calendar day, as 2026-12-29. */
function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

/** Pays the player for a finished match and the goals it completed, and saves. */
export function rewardMatch(report: MatchReport, level: Level): MatchPay {
  const pay = payMatch(profile, report, level, today());
  store();
  return pay;
}

const LEVEL_NOTES: Record<Level, string> = {
  easy: 'Makes mistakes',
  normal: 'Plays it straight',
  hard: 'Plans ahead, stronger decks',
};

/** The opponent's difficulty, for the Play tab. */
export function renderLevels(): string {
  const levels = LEVELS.map((l) => `<button class="${profile.level === l ? 'on' : ''}" data-act="level" data-level="${l}">${LEVEL_NAMES[l]}</button>`).join('');
  return `<div class="segments levels">${levels}</div>
    <p class="level-note">${LEVEL_NOTES[profile.level]} · win ${ui('gold')}${MATCH_GOLD[profile.level].win}</p>`;
}

/** Handles a tap on the difficulty. Returns whether it did. */
export function levelTap(data: DOMStringMap): boolean {
  const level = data.act === 'level' ? LEVELS.find((l) => l === data.level) : undefined;
  if (!level) return false;
  profile.level = level;
  store();
  return true;
}

/** Today's goals and how far along they are, for the Play tab. */
export function renderGoals(): string {
  if (refreshGoals(profile, today())) store();
  const rows = profile.goals.list
    .map(({ id, progress }) => {
      const goal = goalDef(id);
      if (!goal) return '';
      const done = progress >= goal.need;
      return `<div class="goal ${done ? 'done' : ''}">
        <span class="goal-text">${esc(goal.text)}</span>
        <span class="bar"><i style="width:${Math.round((progress / goal.need) * 100)}%"></i><b>${progress}/${goal.need}</b></span>
        <span class="goal-pay">${done ? ui('check') : `${ui('gold')}${goal.gold}`}</span>
      </div>`;
    })
    .join('');
  return `<div class="panel goals"><h2>${ui('goal')}Today's goals</h2>${rows}</div>`;
}

let lastPack: PackCard[] | null = null;
/** Which of the opened pack's cards have been turned over. */
const turned = new Set<number>();
/** Set for the one redraw after a card is turned, so only that card plays its turn. */
let turning: number | 'all' | null = null;

/** The gold total, shown at the top of every tab. */
export const renderGold = (): string => `<span class="gold-pill">${ui('gold')}<b>${profile.gold}</b></span>`;

export const packIsOpen = (): boolean => lastPack !== null;

/** A pack being opened, over the whole screen: cards face down, turned one at a time or all at once. */
export function renderOpenPack(): string {
  if (!lastPack) return '';
  const cards = lastPack
    .map((got, i) => {
      const def = card(got.cardId);
      const up = turned.has(i);
      const note = got.duplicateGold > 0 ? `${ui('gold')}+${got.duplicateGold}` : (profile.owned[def.id] ?? 0) === 1 ? 'New!' : `Own ${profile.owned[def.id]}`;
      return `<button class="pack-card ${up ? 'up' : ''} ${turning === i || (turning === 'all' && up) ? 'turning' : ''} rarity-${def.rarity}" data-act="pack-turn" data-i="${i}" aria-label="${up ? esc(def.name) : 'Turn this card over'}">
        ${up ? `<span class="card ${colorClasses(def)}">${cardFace(def)}</span><span class="pack-note">${note}</span>` : `<span class="card back">${ui('play')}</span>`}
      </button>`;
    })
    .join('');
  turning = null;
  const all = turned.size === lastPack.length;
  return `<div class="pack-open"><h1>${all ? 'Your new cards' : 'Tap to reveal'}</h1><div class="pack-cards">${cards}</div>
    <button class="btn ${all ? 'primary' : ''} wide" data-act="${all ? 'pack-done' : 'pack-all'}">${all ? 'Done' : 'Reveal all'}</button></div>`;
}

export function renderShop(): string {
  const affordable = canBuyPack(profile);
  const { owned, total } = collectionProgress(profile);
  return `<section class="screen">
    <header class="screen-head"><h1>Card packs</h1>${renderGold()}</header>
    <div class="scroll shop" data-scroll="shop">
      <div class="pack-art"><span class="pack-shine"></span>${ui('play')}<b>Card pack</b><small>${PACK_SIZE} cards</small></div>
      <button class="btn primary wide" data-act="shop-buy" ${affordable ? '' : 'disabled'}>Open a pack <span class="price">${ui('gold')}${PACK_PRICE}</span></button>
      ${affordable ? '' : `<p class="level-note">${PACK_PRICE - profile.gold} more gold to go. Every match pays some.</p>`}
      <div class="panel facts">
        <p><b>The last card is always rare or better.</b></p>
        <p>A card you already have every copy of turns into ${DUPLICATE_GOLD.common} to ${DUPLICATE_GOLD.epic} gold.</p>
        <p>You own ${owned} of ${total} cards. Gold can't be bought, only earned.</p>
      </div>
    </div>
  </section>`;
}

/** Handles a tap that belongs to the shop or an open pack. Returns whether it did. */
export function shopTap(data: DOMStringMap): boolean {
  switch (data.act) {
    case 'shop-buy':
      if (canBuyPack(profile)) {
        lastPack = openPack(profile, Math.random);
        turned.clear();
        store();
      }
      return true;
    case 'pack-turn': {
      const i = Number(data.i);
      if (!turned.has(i)) {
        turned.add(i);
        turning = i;
      }
      return true;
    }
    case 'pack-all':
      lastPack?.forEach((_, i) => turned.add(i));
      turning = 'all';
      return true;
    case 'pack-done':
      lastPack = null;
      return true;
  }
  return false;
}
