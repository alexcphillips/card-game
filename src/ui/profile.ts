// The player's profile (gold and owned cards) kept in the browser's local storage, and the card pack shop.
import { LEVELS, LEVEL_NAMES } from '../game/ai';
import type { Level } from '../game/ai';
import {
  DUPLICATE_GOLD,
  MATCH_GOLD,
  PACK_PRICE,
  PACK_SIZE,
  RARITY_NAMES,
  canBuyPack,
  collectionProgress,
  openPack,
  parseProfile,
  payMatch,
  refreshGoals,
  serializeProfile,
} from '../game/collection';
import type { MatchPay, PackCard, Profile } from '../game/collection';
import { copyLimit } from '../game/colors';
import { TYPE_NAMES, card } from '../game/content';
import { goalDef } from '../game/goals';
import type { MatchReport } from '../game/goals';
import { colorClasses, esc, shortText } from './common';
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
  easy: 'Makes mistakes and often forgets to block.',
  normal: 'Takes the best play it sees, one card at a time.',
  hard: 'Plans its whole turn and your attack after it, with stronger decks.',
};

/** The opponent's difficulty, for the first screen. */
export function renderLevels(): string {
  const chips = LEVELS.map((l) => `<button class="chip ${profile.level === l ? 'on' : ''}" data-act="level" data-level="${l}">${LEVEL_NAMES[l]}</button>`).join('');
  return `<h2>Opponent</h2><div class="chips tabs">${chips}</div>
    <p class="hint">${LEVEL_NOTES[profile.level]} A win pays ${MATCH_GOLD[profile.level].win} gold.</p>`;
}

/** Handles a tap on the difficulty. Returns whether it did. */
export function levelTap(data: DOMStringMap): boolean {
  const level = data.act === 'level' ? LEVELS.find((l) => l === data.level) : undefined;
  if (!level) return false;
  profile.level = level;
  store();
  return true;
}

/** Today's goals and how far along they are, for the first screen. */
export function renderGoals(): string {
  if (refreshGoals(profile, today())) store();
  const rows = profile.goals.list
    .map(({ id, progress }) => {
      const goal = goalDef(id);
      if (!goal) return '';
      const done = progress >= goal.need;
      return `<div class="goal ${done ? 'done' : ''}">
        <span>${esc(goal.text)}</span><small>${done ? 'Done' : `${progress} of ${goal.need}`}</small><b class="gold">${done ? '✓' : `+${goal.gold}`}</b>
        <i style="width:${Math.round((progress / goal.need) * 100)}%"></i>
      </div>`;
    })
    .join('');
  return `<h2>Today's goals</h2><div class="goals">${rows}</div>`;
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
      <button class="quiet" data-act="bk-open">Backup</button>
      <button class="quiet" data-act="col-open">Collection</button>
      <button class="build" data-act="shop-open">Card packs</button>
    </span>
  </div>`;
}

function renderPackCard(got: PackCard): string {
  const def = card(got.cardId);
  const stats = def.type === 'unit' ? `${def.attack}/${def.health}` : TYPE_NAMES[def.type];
  const note = got.duplicateGold > 0 ? `Already have ${copyLimit(def) === 1 ? 'it' : 'both'} · +${got.duplicateGold} gold` : `Now own ${profile.owned[def.id] ?? 0}`;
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
      <span><b>Card pack</b><br><small>${PACK_SIZE} cards, the last one rare or better. A card you already have every copy of becomes ${DUPLICATE_GOLD.common} to ${DUPLICATE_GOLD.epic} gold.</small></span>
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
