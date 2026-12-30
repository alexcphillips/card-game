// How cards move. The screen is redrawn after every action, so nothing here keeps an element: a card in flight is
// a copy in a layer over the screen, and a card that has moved is animated from where it was to where it is now.
import { ui } from './art';
import { stageEl } from './stage';
import type { Place } from './stage';

export const LAYER = document.createElement('div');
LAYER.className = 'fx';
LAYER.setAttribute('aria-hidden', 'true');
stageEl.append(LAYER);

const less = window.matchMedia('(prefers-reduced-motion: reduce)');
/** The device asks for less motion: things appear and fade, and don't travel. */
export const calm = (): boolean => less.matches;

export const middleOf = (p: Place): { x: number; y: number } => ({ x: p.left + p.width / 2, y: p.top + p.height / 2 });

/** The back of a card, laid over its face until it turns. */
export const cover = (): string => `<span class="cover">${ui('play')}</span>`;

export interface Pose {
  x: number;
  y: number;
  scale: number;
  tilt: number;
}

/** A copy of a card or a unit that is held up over the screen. */
export interface Held {
  el: HTMLElement;
  width: number;
  height: number;
  pose: Pose;
}

const css = ({ x, y, scale, tilt }: Pose): string => `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${tilt}deg) scale(${scale})`;

export function pose(held: Held, to: Pose): void {
  held.pose = to;
  held.el.style.transform = css(to);
}

function holdUp(inside: Node, width: number, height: number, start: Pose): Held {
  const el = document.createElement('div');
  el.className = 'fx-held';
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  el.append(inside);
  LAYER.append(el);
  const held = { el, width, height, pose: start };
  pose(held, start);
  return held;
}

/** Picks up a copy of something on the screen. */
export function pickUp(source: HTMLElement, place: Place): Held {
  const copy = source.cloneNode(true) as HTMLElement;
  copy.removeAttribute('data-act');
  copy.removeAttribute('style');
  copy.classList.remove('selected', 'looked', 'target');
  // A card being read is drawn larger than its place, and is picked up as it looks.
  const style = getComputedStyle(source);
  const drawn = new DOMMatrix(style.transform === 'none' ? '' : style.transform);
  const [ox = 0, oy = 0] = style.transformOrigin.split(' ').map(parseFloat);
  const middle = { x: ox + (place.width / 2 - ox) * drawn.a + drawn.e, y: oy + (place.height / 2 - oy) * drawn.d + drawn.f };
  return holdUp(copy, place.width, place.height, { x: place.left + middle.x, y: place.top + middle.y, scale: drawn.a, tilt: 0 });
}

/** Where a held thing is, as it looks: scaled, but not tilted. */
export function heldPlace({ width, height, pose: p }: Held): Place {
  const [w, h] = [width * p.scale, height * p.scale];
  return { left: p.x - w / 2, top: p.y - h / 2, width: w, height: h };
}

/** How long a played card takes to get where it goes. */
export const FLY_MS = 320;

/** Sends a held card to a place, to the place's own size, and lets go of it there. */
export function flyTo(held: Held, to: Place, ms = FLY_MS): void {
  const end: Pose = { ...middleOf(to), scale: to.width / held.width, tilt: 0 };
  if (calm()) return fade(held);
  held.el.animate(
    [
      { transform: css(held.pose), opacity: 1 },
      { opacity: 1, offset: 0.75 },
      { transform: css(end), opacity: 0 },
    ],
    { duration: ms, easing: 'cubic-bezier(.5,0,.9,.6)', fill: 'forwards' },
  );
  setTimeout(() => held.el.remove(), ms);
}

export function fade(held: Held, ms = 250): void {
  held.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' });
  setTimeout(() => held.el.remove(), ms);
}

export const REVEAL_MS = 1900;
const REVEAL_WIDTH = 178;

/** The opponent takes a card out of their hand, turns it over, and holds it up to be read, with who it is from above it. */
export function reveal(cardHtml: string, caption: string, from: Place): Held {
  const holder = document.createElement('div');
  holder.innerHTML = cardHtml;
  const cardEl = holder.firstElementChild as HTMLElement;
  const end: Pose = { x: stageEl.offsetWidth / 2, y: stageEl.offsetHeight * 0.38, scale: 1, tilt: 0 };
  const held = holdUp(cardEl, REVEAL_WIDTH, REVEAL_WIDTH * 1.4, end);
  const sign = document.createElement('span');
  sign.className = 'fx-caption';
  sign.textContent = caption;
  sign.style.top = `${end.y - REVEAL_WIDTH * 0.7 - 34}px`;
  LAYER.append(sign);
  setTimeout(() => sign.remove(), REVEAL_MS);
  if (calm()) {
    held.el.animate([{ opacity: 0 }, { opacity: 1 }], 200);
    return held;
  }
  held.el.animate([{ transform: css({ ...middleOf(from), scale: 0.15, tilt: -12 }) }, { transform: css(end) }], { duration: 380, easing: 'cubic-bezier(.2,.8,.3,1)' });
  turnOver(cardEl, 380);
  return held;
}

/** Turns a card from its back to its face where it is. */
function turnOver(el: HTMLElement, ms: number, delay = 0): void {
  el.insertAdjacentHTML('beforeend', cover());
  const back = el.lastElementChild as HTMLElement;
  el.animate([{ scale: '1 1' }, { scale: '0 1' }, { scale: '1 1' }], { duration: ms, delay, fill: 'backwards' });
  setTimeout(() => back.remove(), delay + ms / 2);
}

const apart = (from: Place, to: Place): string => {
  const [a, b] = [middleOf(from), middleOf(to)];
  return `${a.x - b.x}px ${a.y - b.y}px`;
};

/** Slides something on the screen in from where it used to be. */
export function slideFrom(el: HTMLElement, from: Place, to: Place, delay = 0): void {
  if (calm() || (Math.abs(from.left - to.left) < 1 && Math.abs(from.top - to.top) < 1)) return;
  // Added to whatever else moves it, so a unit can be hit while it makes room for another.
  el.animate([{ translate: apart(from, to) }, { translate: '0px 0px' }], { duration: 260, delay, fill: 'backwards', easing: 'cubic-bezier(.2,.8,.3,1)', composite: 'add' });
}

/** Puts a held thing back: what is on the screen comes from where it was let go. */
export function putBack(held: Held | null, el: HTMLElement | null, to: Place | null): void {
  if (!held) return;
  held.el.remove();
  if (!el || !to || calm()) return;
  el.animate([{ translate: apart(heldPlace(held), to), scale: held.pose.scale, zIndex: 5 }, { translate: '0px 0px', scale: 1, zIndex: 5 }], { duration: 220, easing: 'cubic-bezier(.2,.8,.3,1)' });
}

/** Deals a card into the hand from a pile (face down, turning on the way) or from where its face was already seen. */
export function dealFrom(el: HTMLElement, from: Place, to: Place, order: number, faceDown: boolean, wait = 0): void {
  if (calm()) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], 200);
    return;
  }
  const delay = wait + order * 90;
  const small = Math.min(1, from.width / to.width);
  // Until it leaves the pile it is one of the pile's cards.
  if (wait > 0) el.animate([{ opacity: 0 }, { opacity: 0 }], delay);
  el.animate([{ translate: apart(from, to), scale: small }, { translate: '0px 0px', scale: 1 }], { duration: 420, delay, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' });
  if (faceDown) {
    const face = el.querySelector<HTMLElement>('.face-in');
    if (!face) return;
    turnOver(face, 420, delay);
  }
}

/** When a unit that runs at something gets there. */
export const HIT_AT = 300;
/** The whole of it, there and back. */
export const RUN_MS = HIT_AT / 0.5;
/** How far along the way a unit gets to what it hits: halfway, edge to edge, when that comes to meet it. */
function reachOf(from: Place, at: Place, halfway: boolean): number {
  const [a, b] = [middleOf(from), middleOf(at)];
  return halfway ? Math.max(0.12, 0.5 - (from.height * 0.42) / (Math.hypot(b.x - a.x, b.y - a.y) || 1)) : 0.72;
}

/** Where a unit is as its blow lands. */
export function placeAtHit(from: Place, at: Place, halfway: boolean): Place {
  const [a, b, share] = [middleOf(from), middleOf(at), reachOf(from, at, halfway)];
  return { ...from, left: from.left + (b.x - a.x) * share, top: from.top + (b.y - a.y) * share };
}

/** A unit draws back, runs at what it hits, stops for a moment against it and comes back. Two units that fight meet halfway, edge to edge. */
export function strike(el: HTMLElement, from: Place, at: Place, delay = 0, halfway = false): void {
  if (calm()) return;
  const [a, b] = [middleOf(from), middleOf(at)];
  const far = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const share = reachOf(from, at, halfway);
  const by = (part: number): string => `${(b.x - a.x) * part}px ${(b.y - a.y) * part}px`;
  const back = -18 / far;
  el.animate(
    [
      { translate: '0px 0px', zIndex: 6, easing: 'ease-out' },
      { translate: by(back), zIndex: 6, offset: 0.24, easing: 'cubic-bezier(.7,0,1,.7)' },
      { translate: by(share), zIndex: 6, offset: 0.5 },
      { translate: by(share * 0.96), zIndex: 6, offset: 0.6, easing: 'cubic-bezier(.3,0,.3,1)' },
      { translate: '0px 0px', zIndex: 6 },
    ],
    { duration: RUN_MS, delay, composite: 'add' },
  );
}

/** The back of a card going from one pile to another. */
export function passCard(from: Place, to: Place): void {
  if (calm()) return;
  const holder = document.createElement('span');
  holder.className = 'card';
  holder.innerHTML = cover();
  const held = holdUp(holder, 40, 56, { ...middleOf(from), scale: 0.6, tilt: 0 });
  flyTo(held, { left: to.left + to.width / 2 - 14, top: to.top + to.height / 2 - 20, width: 28, height: 40 }, 420);
}
