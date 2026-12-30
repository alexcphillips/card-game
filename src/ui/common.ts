// Small pieces the match screen and the deck builder both draw with.
import { colorsOf } from '../game/colors';
import { KEYWORD_NAMES, effectsText, splitTerms } from '../game/content';
import type { Term } from '../game/content';
import type { CardDef, Faction } from '../game/types';

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Rules text with its keywords and statuses in color. Every rules text on screen goes through this. */
export const marked = (text: string): string =>
  splitTerms(text).map((part) => (part.term ? `<em class="t t-${part.term.group}">${esc(part.text)}</em>` : esc(part.text))).join('');

/** Terms and what they mean, a row each. */
export const termRows = (terms: Term[]): string =>
  terms.map((t) => `<p class="term"><em class="t t-${t.group}">${esc(t.name)}</em> ${marked(t.rule)}</p>`).join('');

export type Colored = { faction: Faction; secondFaction?: Faction };

/** CSS classes for a card's or hero's colors: the first paints it, the second paints one corner. */
export const colorClasses = (def: Colored): string => (def.secondFaction ? `${def.faction} also-${def.secondFaction}` : def.faction);

export const colorNames = (def: Colored): string => colorsOf(def).join('-');

/** The text that fits on a small card: keyword names, then what it does. What the terms mean is told next to it. */
export function shortText(def: CardDef): string {
  const parts = (def.keywords ?? []).map((k) => KEYWORD_NAMES[k]);
  const text = effectsText(def);
  if (text) parts.push(text);
  return parts.join('. ');
}
