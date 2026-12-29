// The pictures. content/art.json says which picture each card, hero, land, upgrade and keyword has; each one is
// put in the page once and drawn from there.
import artJson from '../../content/art.json';
import icons from './icons.json';

const art = artJson as Record<'cards' | 'heroes' | 'lands' | 'upgrades' | 'keywords' | 'powers' | 'ui', Record<string, string>>;

export function installArt(): void {
  const holder = document.createElement('div');
  holder.hidden = true;
  holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">${Object.entries(icons)
    .map(([name, body]) => `<symbol id="i-${name}" viewBox="0 0 512 512">${body}</symbol>`)
    .join('')}</svg>`;
  document.body.prepend(holder);
}

/** The picture of a thing, as markup. Decorative: whatever it stands for is always named in text or a label too. */
export function picture(group: keyof typeof art, id: string, className = ''): string {
  return `<svg class="pic ${className}" aria-hidden="true"><use href="#i-${art[group][id] ?? 'crossed-swords'}"/></svg>`;
}

export const ui = (id: string, className = ''): string => picture('ui', id, className);
