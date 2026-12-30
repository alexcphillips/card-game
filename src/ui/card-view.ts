// A card as the player sees it everywhere: in hand, in the collection, in a pack and held up large.
import { TYPE_NAMES, KEYWORD_NAMES, KIND_NAMES, card, cardTerms, deckTerms, effectsText } from '../game/content';
import { RARITY_NAMES } from '../game/collection';
import type { CardDef, KeptBonus } from '../game/types';
import { picture } from './art';
import { colorClasses, colorNames, esc, marked, shortText, termRows } from './common';

/** The inside of a card. It scales with the width of what it is put in. */
export function cardFace(def: CardDef, cost = def.cost, bonus?: KeptBonus): string {
  const gained = (bonus?.keywords ?? []).filter((k) => !def.keywords?.includes(k)).map((k) => KEYWORD_NAMES[k]);
  const text = [...gained, shortText(def)].filter(Boolean).join('. ');
  const size = text.length > 95 ? 'tiny' : text.length > 58 ? 'small' : '';
  const foot =
    def.type === 'unit'
      ? `<b class="atk ${bonus?.attack ? 'up' : ''}">${def.attack! + (bonus?.attack ?? 0)}</b><b class="hp ${bonus?.health ? 'up' : ''}">${def.health! + (bonus?.health ?? 0)}</b>`
      : `<span class="type-tag">${TYPE_NAMES[def.type]}</span>`;
  return `<span class="face-in rarity-${def.rarity ?? 'token'} ${def.legendary ? 'legendary' : ''}">
    <span class="art">${picture('cards', def.id)}</span>
    <span class="cost${cost < def.cost ? ' cheaper' : ''}">${cost}</span>
    <span class="card-name">${esc(def.name)}</span>
    <span class="card-text ${size}"><span>${marked(text)}</span></span>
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

/** A card held up large over the screen with its full rules. A tap anywhere closes it, by `closeAct`. `action` is a button of its own. */
export function renderCardSheet(cardId: string, closeAct: string, note = '', action = ''): string {
  const def = card(cardId);
  const does = effectsText(def);
  const terms = [...cardTerms(def), ...deckTerms(def)];
  return `<div class="sheet" data-act="${closeAct}">
    <div class="card big ${colorClasses(def)}">${cardFace(def)}</div>
    <div class="sheet-text"><h2>${esc(def.name)}</h2><small>${esc(typeLine(def))}</small>
      ${does || terms.length === 0 ? `<p>${marked(does || 'No abilities.')}</p>` : ''}<div class="terms">${termRows(terms)}</div>${note ? `<p class="note">${esc(note)}</p>` : ''}</div>
    <div class="sheet-foot">${action}<button class="btn" data-act="${closeAct}">Close</button></div>
  </div>`;
}
