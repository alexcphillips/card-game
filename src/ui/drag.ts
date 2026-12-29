// Picking things up with a finger or the mouse. What can be picked up, where it can go and what that does is the
// match's business (matchGrab); this follows the pointer, carries the card, and draws the line while aiming.
import { LAYER, heldPlace, middleOf, pickUp, pose } from './motion';
import type { Held } from './motion';
import { placeOf, stageEl, toStage } from './stage';
import type { Place } from './stage';

export interface Grab {
  /** What was picked up. */
  el: HTMLElement;
  /** Things on the screen it may be let go on. */
  targets: HTMLElement[];
  /** Points at a target with a line, where otherwise it is carried there. */
  aims: boolean;
  /** Whether a copy leaves its place. A unit or an artifact that points stays where it is. */
  lifts: boolean;
  /** Above this height it has left where it came from. */
  line: number;
  /** Let go: on a target, or somewhere past the line, or back where it was. Takes over what was held. */
  drop: (target: HTMLElement | null, out: boolean, held: Held | null) => void;
}

const START_AFTER = 8;
/** How far off a target a finger may land. */
const NEAR = 16;

interface Drag {
  grab: Grab;
  held: Held | null;
  from: Place;
  touch: boolean;
  at: { x: number; y: number };
  over: HTMLElement | null;
  line: SVGSVGElement | null;
  frame: number;
  time: number;
}

const gap = (p: Place, x: number, y: number): number =>
  Math.hypot(Math.max(p.left - x, 0, x - p.left - p.width), Math.max(p.top - y, 0, y - p.top - p.height));

function targetAt(targets: HTMLElement[], x: number, y: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  let nearest = NEAR;
  for (const el of targets) {
    const d = gap(placeOf(el), x, y);
    if (d < nearest) [best, nearest] = [el, d];
  }
  return best;
}

function drawLine(drag: Drag, from: { x: number; y: number }, to: { x: number; y: number }): void {
  if (!drag.line) {
    LAYER.insertAdjacentHTML('beforeend', '<svg class="fx-aim"><path class="edge"/><path class="shaft"/><path class="tip" d="M0-15 26 0 0 15 6 0Z"/></svg>');
    drag.line = LAYER.lastElementChild as SVGSVGElement;
  }
  // Bent so it arrives straight up or down, between the numbers on a unit's corners and not across them.
  const bend = { x: to.x, y: (from.y + to.y) / 2 };
  const angle = Math.atan2(to.y - bend.y, to.x - bend.x);
  const neck = { x: to.x - Math.cos(angle) * 18, y: to.y - Math.sin(angle) * 18 };
  const path = `M${from.x} ${from.y}Q${bend.x} ${bend.y} ${neck.x} ${neck.y}`;
  const [edge, shaft, tip] = drag.line.children;
  edge!.setAttribute('d', path);
  shaft!.setAttribute('d', path);
  tip!.setAttribute('transform', `translate(${neck.x} ${neck.y}) rotate(${(angle * 180) / Math.PI})`);
  drag.line.classList.toggle('on', drag.over !== null);
}

export function wireDrag(grabAt: (el: HTMLElement) => Grab | null): void {
  let press: { id: number; x: number; y: number; el: HTMLElement; touch: boolean } | null = null;
  let drag: Drag | null = null;
  let endedAt = -1000;

  const follow = (now: number): void => {
    if (!drag) return;
    const { grab, held, at } = drag;
    const ease = 1 - Math.exp(-(now - drag.time) / 45);
    drag.time = now;
    const out = at.y < grab.line;
    const pointing = grab.aims && out;
    if (held) {
      const start = middleOf(drag.from);
      // A card that aims waits over the hand; anything else is carried, a little above a finger so it can be seen.
      const to = pointing ? { x: start.x, y: start.y - 26, scale: 1.12 } : { x: at.x, y: at.y - (drag.touch ? held.height * 0.35 : 0), scale: 1.12 };
      const was = held.pose;
      const x = was.x + (to.x - was.x) * ease;
      const y = was.y + (to.y - was.y) * ease;
      const lean = Math.max(-16, Math.min(16, (to.x - was.x) * 0.3));
      pose(held, { x, y, scale: was.scale + (to.scale - was.scale) * ease, tilt: was.tilt + (lean - was.tilt) * ease });
      held.el.classList.toggle('will', out && (grab.targets.length === 0 || drag.over !== null));
    }
    if (pointing) {
      // From the near edge of the one to just short of the other, so it covers neither.
      const source = held ? heldPlace(held) : drag.from;
      // A hero is the whole bar to a finger, and the portrait to the eye.
      const goal = drag.over ? placeOf(drag.over.querySelector<HTMLElement>('.portrait') ?? drag.over) : null;
      const up = (goal ? middleOf(goal).y : at.y) < middleOf(source).y;
      const start = { x: middleOf(source).x, y: up ? source.top : source.top + source.height };
      const end = goal ? { x: middleOf(goal).x, y: up ? goal.top + goal.height + 22 : goal.top - 22 } : at;
      drawLine(drag, start, end);
    } else if (drag.line) {
      drag.line.remove();
      drag.line = null;
    }
    drag.frame = requestAnimationFrame(follow);
  };

  const move = (point: { x: number; y: number }): void => {
    if (!drag) return;
    drag.at = point;
    const over = point.y < drag.grab.line || !drag.grab.aims ? targetAt(drag.grab.targets, point.x, point.y) : null;
    if (over === drag.over) return;
    drag.over?.classList.remove('aimed');
    over?.classList.add('aimed');
    drag.over = over;
  };

  const end = (given: boolean): void => {
    press = null;
    if (!drag) return;
    const { grab, held, over, at, line, frame } = drag;
    drag = null;
    endedAt = performance.now();
    cancelAnimationFrame(frame);
    line?.remove();
    over?.classList.remove('aimed');
    grab.drop(given ? over : null, given && at.y < grab.line, held);
  };

  stageEl.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0 || drag) return;
    press = { id: e.pointerId, ...toStage(e.clientX, e.clientY), el: e.target as HTMLElement, touch: e.pointerType !== 'mouse' };
  });
  stageEl.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    const point = toStage(e.clientX, e.clientY);
    if (!drag) {
      if (Math.hypot(point.x - press.x, point.y - press.y) < START_AFTER) return;
      const grab = grabAt(press.el);
      if (!grab) {
        press = null;
        return;
      }
      // Held by the stage, which is never redrawn, so the drag can't be lost.
      stageEl.setPointerCapture(e.pointerId);
      const from = placeOf(grab.el);
      const held = grab.lifts ? pickUp(grab.el, from) : null;
      if (held) grab.el.style.opacity = '0';
      drag = { grab, held, from, touch: press.touch, at: point, over: null, line: null, frame: 0, time: performance.now() };
      drag.frame = requestAnimationFrame(follow);
    }
    move(point);
  });
  stageEl.addEventListener('pointerup', (e) => {
    if (e.pointerId === press?.id) end(true);
  });
  stageEl.addEventListener('pointercancel', (e) => {
    if (e.pointerId === press?.id) end(false);
  });
  // Letting go isn't a tap on what is under the finger.
  stageEl.addEventListener(
    'click',
    (e) => {
      if (performance.now() - endedAt < 80) e.stopPropagation();
    },
    { capture: true },
  );
}
