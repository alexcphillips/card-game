// Small pieces the match screen and the deck builder both draw with.
import { colorsOf } from '../game/colors';
import { KEYWORD_NAMES, effectsText } from '../game/content';
import type { CardDef, Faction } from '../game/types';

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export type Colored = { faction: Faction; secondFaction?: Faction };

/** CSS classes for a card's or hero's colors: the first paints it, the second paints one corner. */
export const colorClasses = (def: Colored): string => (def.secondFaction ? `${def.faction} also-${def.secondFaction}` : def.faction);

export const colorNames = (def: Colored): string => colorsOf(def).join('-');

/** The text that fits on a small card: keyword names, then what it does. The detail panel has the full rules. */
export function shortText(def: CardDef): string {
  const parts = (def.keywords ?? []).map((k) => KEYWORD_NAMES[k]);
  const text = effectsText(def);
  if (text) parts.push(text);
  return parts.join('. ');
}
