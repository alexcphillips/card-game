// The player's profile (gold and owned cards) kept in the browser's local storage, and the card pack shop.
import {
  DUPLICATE_GOLD,
  PACK_PRICE,
  PACK_SIZE,
  RARITY_NAMES,
  canBuyPack,
  collectionProgress,
  openPack,
  parseProfile,
  payMatch,
  serializeProfile,
} from '../game/collection';
import type { PackCard, Profile } from '../game/collection';
import { TYPE_NAMES, card } from '../game/content';
import { colorClasses, esc, shortText } from './common';

const STORAGE_KEY = 'card-game.profile';

function load(): Profile {
  try {
    return parseProfile(localStorage.getItem(STORAGE_KEY));
  } catch {
    // Storage can be switched off (private browsing); the profile then lasts for this visit only.
    return parseProfile(null);
  }
}

const profile: Profile = load();

function store(): void {
  try {
    localStorage.setItem(STORAGE_KEY, serializeProfile(profile));
  } catch {
    // Nothing to do: the profile stays in memory until the page is closed.
  }
}

export const getProfile = (): Profile => profile;

/** Pays the player for a finished match, saves, and returns the gold added. */
export function rewardMatch(result: 'win' | 'draw' | 'loss'): number {
  const gold = payMatch(profile, result);
  store();
  return gold;
}

let shopOpen = false;
let lastPack: PackCard[] | null = null;

export const shopIsOpen = (): boolean => shopOpen;

/** The gold total and the way into the shop, for the first screen. */
export function renderWallet(): string {
  const { owned, total } = collectionProgress(profile);
  return `<div class="wallet">
    <span><b class="gold">${profile.gold}</b> gold · ${owned} of ${total} cards</span>
    <span class="wallet-buttons">
      <button class="quiet" data-act="col-open">Collection</button>
      <button class="build" data-act="shop-open">Card packs</button>
    </span>
  </div>`;
}

function renderPackCard(got: PackCard): string {
  const def = card(got.cardId);
  const stats = def.type === 'unit' ? `${def.attack}/${def.health}` : TYPE_NAMES[def.type];
  const note = got.duplicateGold > 0 ? `Already have both · +${got.duplicateGold} gold` : `Now own ${profile.owned[def.id] ?? 0}`;
  return `<div class="pool-row ${colorClasses(def)} rarity-${def.rarity}">
    <span class="pool-card">
      <span class="cost">${def.cost}</span>
      <span class="pool-name">${esc(def.name)} <small>${stats} · ${RARITY_NAMES[def.rarity!]}</small></span>
      <span class="pool-text open">${esc(shortText(def) || 'No abilities.')}</span>
    </span>
    <span class="pack-note">${note}</span>
  </div>`;
}

export function renderShop(): string {
  const affordable = canBuyPack(profile);
  const { owned, total } = collectionProgress(profile);
  const opened = lastPack ? `<h2>You opened</h2><div class="pack">${lastPack.map(renderPackCard).join('')}</div>` : '';
  return `<div class="picker">
    <div class="builder-top"><button class="back" data-act="shop-close">Back</button><h1>Card packs</h1></div>
    <p class="hint">You have <b class="gold">${profile.gold}</b> gold and own ${owned} of ${total} cards. Gold comes from playing matches; it can't be bought.</p>
    <div class="pack-offer">
      <span><b>Card pack</b><br><small>${PACK_SIZE} cards, the last one rare or better. A card you already have two of becomes ${DUPLICATE_GOLD.common} to ${DUPLICATE_GOLD.epic} gold.</small></span>
      <button class="play" data-act="shop-buy" ${affordable ? '' : 'disabled'}>${affordable ? `Buy · ${PACK_PRICE}` : `${PACK_PRICE - profile.gold} gold short`}</button>
    </div>
    ${opened}
  </div>`;
}

/** Handles a tap that belongs to the shop. Returns whether it did. */
export function shopTap(act: string | undefined): boolean {
  switch (act) {
    case 'shop-open':
      shopOpen = true;
      lastPack = null;
      return true;
    case 'shop-close':
      shopOpen = false;
      lastPack = null;
      return true;
    case 'shop-buy':
      if (canBuyPack(profile)) {
        lastPack = openPack(profile, Math.random);
        store();
      }
      return true;
  }
  return false;
}
