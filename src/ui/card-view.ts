// A card as the player sees it everywhere: in hand, in the collection, in a pack and held up large.
import { TYPE_NAMES, card, cardText, KIND_NAMES } from '../game/content';
import { RARITY_NAMES } from '../game/collection';
import type { CardDef } from '../game/types';
import { picture } from './art';
import { colorClasses, colorNames, esc, shortText } from './common';

/** The inside of a card. It scales with the width of what it is put in. */
export function cardFace(def: CardDef, cost = def.cost): string {
  const text = shortText(def);
  const size = text.length > 95 ? 'tiny' : text.length > 58 ? 'small' : '';
  const foot =
    def.type === 'unit'
      ? `<b class="atk">${def.attack}</b><b class="hp">${def.health}</b>`
      : `<span class="type-tag">${TYPE_NAMES[def.type]}</span>`;
  return `<span class="face-in rarity-${def.rarity ?? 'token'} ${def.legendary ? 'legendary' : ''}">
    <span class="art">${picture('cards', def.id)}</span>
    <span class="cost${cost < def.cost ? ' cheaper' : ''}">${cost}</span>
    <span class="card-name">${esc(def.name)}</span>
    <span class="card-text ${size}"><span>${esc(text)}</span></span>
    ${foot}<i class="gem"></i>
  </span>`;
}

/** What a card is, in a line: Unit, Beast, its colors, rarity and so on. */
export const typeLine = (def: CardDef): string =>
  [
    TYPE_NAMES[def.type],
    def.kind ? KIND_NAMES[def.kind] : '',
    def.secondFaction ? colorNames(def) : '',
    def.rarity ? RARITY_NAMES[def.rarity] : 'Token',
    def.legendary ? 'Legendary' : '',
    def.signature ? 'Signature' : '',
  ]
    .filter(Boolean)
    .join(' · ');

/** A card held up large over the screen with its full rules. A tap anywhere closes it, by `closeAct`. */
export function renderCardSheet(cardId: string, closeAct: string, note = ''): string {
  const def = card(cardId);
  return `<div class="sheet" data-act="${closeAct}">
    <div class="card big ${colorClasses(def)}">${cardFace(def)}</div>
    <div class="sheet-text"><h2>${esc(def.name)}</h2><small>${esc(typeLine(def))}</small>
      <p>${esc(cardText(def) || 'No abilities.')}</p>${note ? `<p class="note">${esc(note)}</p>` : ''}</div>
    <button class="btn" data-act="${closeAct}">Close</button>
  </div>`;
}
