// The pieces an effect is shown with: something flying from its cause to what it changes, a bite, a tear, a spark, a
// card swallowed, a unit breaking. They only draw, each at the time it is given; fx.ts decides which and when.
import { KEYWORD_NAMES } from '../game/content';
import type { Keyword } from '../game/types';
import { picture, ui } from './art';
import { LAYER, calm, cover, middleOf } from './motion';
import type { Place } from './stage';
import { stageEl } from './stage';

/** From leaving its cause to landing. */
export const BOLT_MS = 380;
/** A card on its way into what eats it. */
export const SWALLOW_MS = 520;

type Mark = 'claws' | 'bite' | 'skull' | 'stunned' | Keyword;

/** A keyword's own picture, the one it is marked with on a unit, or one of the ui group. */
const glyph = (look: string): string => (look in KEYWORD_NAMES ? picture('keywords', look) : ui(look));

/** Runs now, or later. */
export const at = (ms: number, show: () => void): void => void (ms > 0 ? setTimeout(show, ms) : show());

function put(html: string, className: string, x: number, y: number, ms: number): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.innerHTML = html;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  LAYER.append(el);
  setTimeout(() => el.remove(), ms);
  return el;
}

/** Flies from one place to another in a shallow curve, with a tail. `look` is a keyword or a picture of the ui group. */
export function bolt(from: Place, to: Place, look: string, color: string, start: number): void {
  if (calm()) return;
  at(start, () => {
    const [a, b] = [middleOf(from), middleOf(to)];
    const bend = Math.min(46, Math.hypot(b.x - a.x, b.y - a.y) * 0.18) * (b.x >= a.x ? 1 : -1);
    const path = [
      { translate: '-50% -50%', scale: 0.4 },
      { translate: `calc(-50% + ${(b.x - a.x) * 0.45 + bend}px) calc(-50% + ${(b.y - a.y) * 0.45}px)`, scale: 1.15, offset: 0.55 },
      { translate: `calc(-50% + ${b.x - a.x}px) calc(-50% + ${b.y - a.y}px)`, scale: 1 },
    ];
    for (const i of [3, 2, 1, 0]) {
      const el = put(i === 0 ? glyph(look) : '', `${i === 0 ? 'fx-bolt' : 'fx-tail'} ${color}`, a.x, a.y, BOLT_MS + i * 32);
      if (i > 0) el.style.opacity = `${0.75 - i * 0.18}`;
      el.animate(path, { duration: BOLT_MS, delay: i * 32, easing: 'cubic-bezier(.5,0,.9,.7)', fill: 'both' });
    }
  });
}

/** A flash where something lands. */
export function spark(x: number, y: number, start: number, size: number, color = ''): void {
  if (calm()) return;
  at(start, () => {
    const rays = Array.from({ length: 8 }, (_, i) => `<path d="M-3-${i % 2 ? 26 : 32}L0-${i % 2 ? 40 : 50}L3-${i % 2 ? 26 : 32}L0-12Z" transform="rotate(${i * 45 + 12})"/>`).join('');
    const el = put(`<svg viewBox="-50 -50 100 100"><circle r="15"/>${rays}</svg>`, `fx-spark ${color}`, x, y, 340);
    el.style.width = el.style.height = `${size}px`;
    el.animate([{ scale: 0.3, opacity: 1 }, { scale: 1, opacity: 1, offset: 0.35 }, { scale: 1.25, opacity: 0 }], { duration: 340, easing: 'ease-out', fill: 'both' });
  });
}

export function sparkOn(place: Place, start: number, color = ''): void {
  const { x, y } = middleOf(place);
  spark(x, y, start, 96, color);
}

/** Claws, a bite, a skull, a stun or a keyword coming down on something. */
export function mark(what: Mark, place: Place, start: number, color: string): void {
  at(start, () => {
    const { x, y } = middleOf(place);
    const size = Math.max(54, Math.min(place.width, place.height) * 1.1);
    const el = put(what === 'skull' ? ui('black') : glyph(what), `fx-mark ${color}`, x, y, 480);
    el.style.fontSize = `${size}px`;
    const frames =
      calm() ? [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }]
      : what === 'claws' ? [{ clipPath: 'inset(0 0 100% 0)', opacity: 1 }, { clipPath: 'inset(0 0 0 0)', opacity: 1, offset: 0.3 }, { clipPath: 'inset(0 0 0 0)', opacity: 0 }]
      : [{ scale: 1.7, opacity: 0 }, { scale: 0.9, opacity: 1, offset: 0.35 }, { scale: 1, opacity: 1, offset: 0.6 }, { scale: 1, opacity: 0 }];
    el.animate(frames, { duration: 480, fill: 'both' });
  });
}

/** Small lights rising off something that got better. */
export function rise(place: Place, start: number, color: string): void {
  if (calm()) return;
  at(start, () => {
    for (let i = 0; i < 5; i++) {
      const el = put('', `fx-mote ${color}`, place.left + (place.width * (i + 0.7)) / 5.4, place.top + place.height * (0.95 - (i % 2) * 0.2), 700);
      el.animate([{ translate: '0 0', opacity: 0 }, { opacity: 1, offset: 0.25 }, { translate: `0 ${-place.height * 0.8}px`, opacity: 0 }], { duration: 560, delay: (i * 53) % 140, fill: 'both', easing: 'ease-out' });
    }
  });
}

/** Lights sinking into something that got worse. */
export function sink(place: Place, start: number, color: string): void {
  if (calm()) return;
  at(start, () => {
    for (let i = 0; i < 5; i++) {
      const el = put('', `fx-mote ${color}`, place.left + (place.width * (i + 0.7)) / 5.4, place.top + place.height * (0.05 + (i % 2) * 0.2), 700);
      el.animate([{ translate: '0 0', opacity: 0 }, { opacity: 1, offset: 0.25 }, { translate: `0 ${place.height * 0.75}px`, opacity: 0 }], { duration: 560, delay: (i * 53) % 140, fill: 'both', easing: 'ease-in' });
    }
  });
}

/** How long a passive's sign is up before what it does begins. */
export const SIGN_MS = 340;
/** A passive says it is the one acting: its picture over its hero, with its name beside it. */
export function sign(html: string, name: string, color: string, portrait: Place, start: number): void {
  at(start, () => {
    const { x, y } = middleOf(portrait);
    const el = put(`<span>${html}</span><b></b>`, `fx-sign ${color}`, x, y, 1100);
    el.querySelector('b')!.textContent = name;
    el.animate(calm() ? [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }] : [{ opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1.12, offset: 0.16 }, { opacity: 1, scale: 1, offset: 0.26 }, { opacity: 1, scale: 1, offset: 0.8 }, { opacity: 0, scale: 1 }], { duration: 1100, fill: 'both' });
  });
}

/** Cards tumble off a pile and are gone. */
export function spill(pile: Place, count: number, start: number, down: boolean): void {
  if (calm()) return;
  at(start, () => {
    const { x, y } = middleOf(pile);
    for (let i = 0; i < Math.min(count, 5); i++) {
      const el = put(`<span class="card">${cover()}</span>`, 'fx-spill', x, y, 700 + i * 90);
      el.animate([{ translate: '-50% -50%', rotate: '0deg', opacity: 1 }, { translate: `calc(-50% - ${18 + i * 14}px) calc(-50% + ${down ? 60 : -60}px)`, rotate: `${-60 - i * 35}deg`, opacity: 0 }], { duration: 620, delay: i * 90, fill: 'both', easing: 'cubic-bezier(.3,0,.8,.6)' });
    }
  });
}

/** Armor takes a blow: the shield comes up, and breaks. */
export function shield(place: Place, hit: number): void {
  if (calm()) return mark('armor', place, hit, 'white');
  const up = Math.max(0, hit - 160);
  at(up, () => {
    const { x, y } = middleOf(place);
    const el = put(`<span>${glyph('armor')}</span>`, 'fx-mark fx-shield white', x, y, hit - up + 640);
    const size = `${Math.min(place.width, place.height) * 1.15}px`;
    Object.assign(el.style, { fontSize: size, width: size, height: size });
    el.animate([{ scale: 0.4, opacity: 0 }, { scale: 1.1, opacity: 1 }], { duration: 140, easing: 'ease-out' });
    perish(el, 'broken', hit - up + 100, 520);
  });
}

/** Ward: a shell that closes round a unit, holds for a moment when it keeps something off, or bursts. */
export function shell(place: Place, start: number, how: 'close' | 'hold' | 'burst'): void {
  at(start, () => {
    const { x, y } = middleOf(place);
    const el = put(glyph('ward'), 'fx-shell blue', x, y, 760);
    Object.assign(el.style, { width: `${place.width + 22}px`, height: `${place.height + 22}px` });
    const frames =
      calm() ? [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }]
      : how === 'close' ? [{ scale: 1.7, opacity: 0 }, { scale: 0.96, opacity: 1, offset: 0.4 }, { scale: 1, opacity: 1, offset: 0.65 }, { scale: 1, opacity: 0 }]
      : how === 'hold' ? [{ scale: 0.9, opacity: 0 }, { scale: 1.05, opacity: 1, offset: 0.2 }, { scale: 1, opacity: 1, offset: 0.7 }, { scale: 1, opacity: 0 }]
      : [{ scale: 1, opacity: 0 }, { scale: 1, opacity: 1, offset: 0.25 }, { scale: 0.94, opacity: 1, offset: 0.4 }, { scale: 1.45, opacity: 0 }];
    el.animate(frames, { duration: 740, fill: 'both', easing: 'ease-out' });
  });
}

/** Haste: lines of speed past a unit. */
export function dash(place: Place, start: number): void {
  if (calm()) return;
  at(start, () => {
    for (let i = 0; i < 6; i++) {
      const el = put('', 'fx-dash red', place.left + place.width / 2, place.top + place.height * (0.08 + i * 0.165), 560);
      const far = place.width * (0.9 + (i % 3) * 0.25);
      el.animate([{ translate: `calc(-50% - ${far}px) 0`, scale: '0.3 1', opacity: 0 }, { translate: '-50% 0', scale: '1.2 1', opacity: 1, offset: 0.45 }, { translate: `calc(-50% + ${far}px) 0`, scale: '0.3 1', opacity: 0 }], { duration: 380, delay: ((i * 5) % 6) * 28, fill: 'both', easing: 'ease-in-out' });
    }
  });
}

/** Flying: it opens its wings, rises over the table and comes down at the end. `ms` is how long its run takes. */
export function soar(el: HTMLElement, start: number, ms: number): void {
  if (calm()) return;
  el.animate([{ scale: 1 }, { scale: 1.24, offset: 0.3 }, { scale: 1.16, offset: 0.55 }, { scale: 1 }], { duration: ms, delay: start, easing: 'ease-in-out' });
  at(start, () => {
    for (const side of [-1, 1]) {
      const wing = document.createElement('span');
      wing.className = 'fx-wing';
      wing.innerHTML = glyph('flying');
      wing.style.left = side < 0 ? '0' : '100%';
      el.prepend(wing);
      const flap = (turn: number): string => `translate(-50%, -50%) scaleX(${side}) rotate(${turn}deg)`;
      wing.animate([{ transform: flap(50), opacity: 0 }, { transform: flap(-12), opacity: 1, offset: 0.2 }, { transform: flap(24), opacity: 1, offset: 0.4 }, { transform: flap(-12), opacity: 1, offset: 0.6 }, { transform: flap(20), opacity: 1, offset: 0.8 }, { transform: flap(50), opacity: 0 }], { duration: ms, fill: 'both' });
      setTimeout(() => wing.remove(), ms);
    }
  });
}

/** Sneak: it goes as a shadow and is only seen when it strikes. */
export function slink(el: HTMLElement, place: Place, start: number, ms: number): void {
  if (calm()) return;
  mark('sneak', place, start, 'black');
  rise(place, start, 'black');
  el.animate([{ opacity: 1, filter: 'brightness(1)' }, { opacity: 0.3, filter: 'brightness(0.2)', offset: 0.2 }, { opacity: 0.3, filter: 'brightness(0.2)', offset: 0.44 }, { opacity: 1, filter: 'brightness(1)', offset: 0.52 }, { opacity: 1, filter: 'brightness(1)' }], { duration: ms, delay: start });
}

/** Dies and gets up again. */
export function getUp(el: HTMLElement, start: number): void {
  if (calm()) return;
  el.animate([{ scale: '1 1', filter: 'brightness(1)' }, { scale: '0.8 0.6', filter: 'brightness(0.35)', offset: 0.4 }, { scale: '0.8 0.6', filter: 'brightness(0.35)', offset: 0.55 }, { scale: '1.08 1.1', filter: 'brightness(1.6)', offset: 0.85 }, { scale: '1 1', filter: 'brightness(1)' }], { duration: 620, delay: start });
}

/** What is about to do something swells. */
export function wake(el: HTMLElement | null, start: number): void {
  if (!el || calm()) return;
  el.animate([{ scale: 1 }, { scale: 1.35, offset: 0.45 }, { scale: 1 }], { duration: 300, delay: start });
}

/** A card is drawn into something, turning and shrinking. */
export function swallow(cardHtml: string, from: Place, into: Place, start: number): void {
  if (calm()) return;
  const [a, b] = [middleOf(from), middleOf(into)];
  const el = put(cardHtml, 'fx-eaten', a.x, a.y, start + SWALLOW_MS);
  el.style.width = `${Math.max(64, from.width)}px`;
  el.animate(
    [
      { translate: '-50% -50%', scale: 1, rotate: '0deg' },
      { translate: 'calc(-50% + 0px) calc(-50% - 34px)', scale: 1.08, rotate: '-4deg', offset: 0.35, easing: 'cubic-bezier(.6,0,.9,.6)' },
      { translate: `calc(-50% + ${b.x - a.x}px) calc(-50% + ${b.y - a.y}px)`, scale: 0.12, rotate: '200deg' },
    ],
    { duration: SWALLOW_MS, delay: start, fill: 'both' },
  );
}

/** How a unit goes: broken in two, or withered by what took its life. */
export function perish(ghost: HTMLElement, how: 'broken' | 'withered', start: number, ms: number): void {
  const whole = ghost.firstElementChild as HTMLElement | null;
  if (!whole) return;
  if (calm()) {
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, delay: start, fill: 'both' });
    return;
  }
  if (how === 'withered') {
    ghost.animate([{ scale: '1 1', opacity: 1, filter: 'brightness(1)' }, { scale: '0.75 0.9', opacity: 1, filter: 'brightness(0.35)', offset: 0.45 }, { scale: '0.1 0.3', opacity: 0, filter: 'brightness(0)' }], { duration: ms, delay: start, fill: 'both', easing: 'ease-in' });
    return;
  }
  at(start, () => {
    const other = whole.cloneNode(true) as HTMLElement;
    ghost.append(other);
    // One jagged line, seen from both of its sides.
    const crack = ['58% 0', '44% 24%', '62% 44%', '38% 66%', '50% 100%'];
    for (const [el, shape, way] of [[whole, ['0 0', ...crack, '0 100%'], -1], [other, ['100% 0', ...crack, '100% 100%'], 1]] as const) {
      Object.assign(el.style, { position: 'absolute', inset: '0', clipPath: `polygon(${shape.join(',')})` });
      el.animate([{ translate: '0 0', rotate: '0deg', opacity: 1 }, { translate: `${way * 5}px 0`, rotate: `${way * 2}deg`, opacity: 1, offset: 0.25 }, { translate: `${way * 26}px 34px`, rotate: `${way * 17}deg`, opacity: 0 }], { duration: ms, fill: 'both', easing: 'ease-in' });
    }
  });
}

/** The table shakes under a heavy blow. */
export function quake(start: number, damage: number): void {
  if (calm() || damage < 5) return;
  const by = Math.min(8, damage);
  at(start, () => {
    for (const el of stageEl.querySelectorAll('.board')) {
      el.animate([{ translate: '0 0' }, { translate: `${by}px ${-by / 2}px` }, { translate: `${-by}px ${by / 2}px` }, { translate: `${by / 2}px 0` }, { translate: '0 0' }], 260);
    }
  });
}
