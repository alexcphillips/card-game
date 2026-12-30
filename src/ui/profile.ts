// The player's profile (gold, shards and owned cards) kept in the browser's local storage, the Packs tab, and cards being turned over.
import { LEVELS, LEVEL_NAMES } from '../game/ai';
import type { Level } from '../game/ai';
import {
  CHEST_SHARDS,
  DUPLICATE_SHARDS,
  MATCH_GOLD,
  PACK_PRICE,
  PACK_SIZE,
  WINS_PER_CHEST,
  canBuyPack,
  canCraft,
  canUnlock,
  collectionProgress,
  craftCard,
  openChest,
  openPack,
  parseProfile,
  payMatch,
  refreshGoals,
  serializeProfile,
  unlockHero,
} from '../game/collection';
import type { MatchPay, PackCard, Profile } from '../game/collection';
import { card } from '../game/content';
import { goalDef } from '../game/goals';
import type { MatchReport } from '../game/goals';
import { parseSavedDecks } from '../game/saved-decks';
import { ui } from './art';
import { cardFace } from './card-view';
import { colorClasses, esc } from './common';
import { DECKS_KEY, PROFILE_KEY, readStored, writeStored } from './storage';

const profile: Profile = parseProfile(readStored(PROFILE_KEY), parseSavedDecks(readStored(DECKS_KEY)).map((d) => d.heroId));

const store = (): void => writeStored(PROFILE_KEY, serializeProfile(profile));

export const getProfile = (): Profile => profile;

/** Puts a restored profile in place of this one. */
export function replaceProfile(restored: Profile): void {
  Object.assign(profile, restored);
  store();
}

/** Unlocks a hero for its price, and saves. Returns whether it did. */
export function buyHero(heroId: string): boolean {
  if (!canUnlock(profile, heroId)) return false;
  unlockHero(profile, heroId);
  store();
  return true;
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

/** Wins toward the next chest, or that one is waiting, for the Play tab. */
export function renderChestGoal(): string {
  if (profile.chests > 0) return `<button class="panel chest-ready" data-act="tab" data-to="shop">${ui('chest')}<b>${chestsWaiting()}</b><span>Open</span></button>`;
  return `<div class="panel goals"><div class="goal"><span class="goal-text">Win ${WINS_PER_CHEST} matches for a chest</span>${chestBar(profile.chestWins)}<span class="goal-pay">${ui('chest')}</span></div></div>`;
}

const chestsWaiting = (): string => (profile.chests === 1 ? 'A chest is waiting' : `${profile.chests} chests are waiting`);

export const chestBar = (wins: number): string => `<span class="bar"><i style="width:${(wins / WINS_PER_CHEST) * 100}%"></i><b>${wins}/${WINS_PER_CHEST}</b></span>`;

/** Crafts one copy of a card, saves, and shows it. Returns whether it did. */
export function buyCraft(cardId: string): boolean {
  if (!canCraft(profile, cardId)) return false;
  craftCard(profile, cardId);
  store();
  found = { kind: 'craft', cards: [{ cardId, duplicateShards: 0 }] };
  turned.clear();
  turned.add(0);
  turning = 0;
  return true;
}

/** The cards being shown, and where they came from. */
let found: { kind: 'pack' | 'chest' | 'craft'; cards: PackCard[] } | null = null;
const FOUND_TITLES = { pack: 'Your new cards', chest: 'Your chest', craft: 'Crafted' };
/** Which of the opened pack's cards have been turned over. */
const turned = new Set<number>();
/** Set for the one redraw after a card is turned, so only that card plays its turn. */
let turning: number | 'all' | null = null;

/** The gold total, shown at the top of every tab. */
export const renderGold = (): string => `<span class="gold-pill">${ui('gold')}<b>${profile.gold}</b></span>`;

/** The shard total, shown where shards are spent or found. */
export const renderShards = (): string => `<span class="gold-pill shards">${ui('shards')}<b>${profile.shards}</b></span>`;

export const packIsOpen = (): boolean => found !== null;

/** A pack or chest being opened, over the whole screen: cards face down, turned one at a time or all at once. A crafted card comes face up. */
export function renderOpenPack(): string {
  if (!found) return '';
  const { kind } = found;
  const cards = found.cards
    .map((got, i) => {
      const def = card(got.cardId);
      const up = turned.has(i);
      const note = got.duplicateShards > 0 ? `${ui('shards')}+${got.duplicateShards}` : (profile.owned[def.id] ?? 0) === 1 ? 'New!' : `Own ${profile.owned[def.id]}`;
      return `<button class="pack-card ${up ? 'up' : ''} ${turning === i || (turning === 'all' && up) ? 'turning' : ''} rarity-${def.rarity}" data-act="pack-turn" data-i="${i}" aria-label="${up ? esc(def.name) : 'Turn this card over'}">
        ${up ? `<span class="card ${colorClasses(def)}">${cardFace(def)}</span><span class="pack-note">${note}</span>` : `<span class="card back">${ui('play')}</span>`}
      </button>`;
    })
    .join('');
  turning = null;
  const all = turned.size === found.cards.length;
  const bonus = kind === 'chest' && all ? `<p class="chest-bonus">${ui('shards')}+${CHEST_SHARDS} shards</p>` : '';
  return `<div class="pack-open"><h1>${all ? FOUND_TITLES[kind] : 'Tap to reveal'}</h1><div class="pack-cards ${found.cards.length === 1 ? 'one' : ''}">${cards}</div>${bonus}
    <button class="btn ${all ? 'primary' : ''} wide" data-act="${all ? 'pack-done' : 'pack-all'}">${all ? 'Done' : found.cards.length === 1 ? 'Reveal' : 'Reveal all'}</button></div>`;
}

/** The Packs tab's chest: a button to open one that waits, or how far off the next is. */
const renderChest = (): string =>
  `<div class="panel chest-row ${profile.chests > 0 ? 'full' : ''}">${ui('chest')}<div><b>${profile.chests > 0 ? chestsWaiting() : `A chest every ${WINS_PER_CHEST} wins`}</b>${
    profile.chests > 0 ? `<small>A card and ${CHEST_SHARDS} shards</small>` : chestBar(profile.chestWins)
  }</div>${profile.chests > 0 ? '<button class="btn primary small" data-act="chest-open">Open</button>' : ''}</div>`;

export function renderShop(): string {
  const affordable = canBuyPack(profile);
  const { owned, total } = collectionProgress(profile);
  return `<section class="screen">
    <header class="screen-head"><h1>Packs</h1>${renderShards()}${renderGold()}</header>
    <div class="scroll shop" data-scroll="shop">
      ${renderChest()}
      <div class="pack-art"><span class="pack-shine"></span>${ui('play')}<b>Card pack</b><small>${PACK_SIZE} cards</small></div>
      <button class="btn primary wide" data-act="shop-buy" ${affordable ? '' : 'disabled'}>Open a pack <span class="price">${ui('gold')}${PACK_PRICE}</span></button>
      ${affordable ? '' : `<p class="level-note">${PACK_PRICE - profile.gold} more gold to go. Every match pays some.</p>`}
      <div class="panel facts">
        <p><b>The last card is always rare or better.</b></p>
        <p>Once you have every card of a rarity, more of them turn into ${DUPLICATE_SHARDS.common} to ${DUPLICATE_SHARDS.epic} shards. Shards craft any card you choose, in the Cards tab.</p>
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
        found = { kind: 'pack', cards: openPack(profile, Math.random) };
        turned.clear();
        store();
      }
      return true;
    case 'chest-open':
      if (profile.chests > 0) {
        found = { kind: 'chest', cards: [openChest(profile, Math.random)] };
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
      found?.cards.forEach((_, i) => turned.add(i));
      turning = 'all';
      return true;
    case 'pack-done':
      found = null;
      return true;
  }
  return false;
}
