// Touch scrolling for when the stage is turned (stage.ts). Browsers choose what a finger scrolls by the direction
// on the glass, not on the turned page, so a sideways strip or a list never moves. While the stage is turned the
// browser's own scrolling is off (touch-action in styles.css) and this does it. Upright, it does nothing.
interface Drag {
  el: HTMLElement;
  sideways: boolean;
  /** Pixels a millisecond, smoothed. */
  speed: number;
  last: number;
  time: number;
}

const START_AFTER = 8;
/** How fast a flick slows: its speed falls to about a third in this many milliseconds. */
const GLIDE_MS = 325;

export function wireTurnedScroll(stage: HTMLElement): void {
  let start: { x: number; y: number; target: Element } | null = null;
  let drag: Drag | null = null;
  let frame = 0;

  /** A touch in the stage's own directions. */
  const local = (t: Touch): { x: number; y: number } =>
    stage.classList.contains('turn-left') ? { x: -t.clientY, y: t.clientX } : { x: t.clientY, y: -t.clientX };

  const scroller = (from: Element, sideways: boolean): HTMLElement | null => {
    for (let el: Element | null = from; el && el !== stage; el = el.parentElement) {
      const style = getComputedStyle(el);
      const flow = sideways ? style.overflowX : style.overflowY;
      const room = sideways ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
      if (room > 1 && (flow === 'auto' || flow === 'scroll')) return el as HTMLElement;
    }
    return null;
  };

  const by = (d: Drag, amount: number): void => {
    if (d.sideways) d.el.scrollLeft += amount;
    else d.el.scrollTop += amount;
  };

  /** Carries on after the finger lifts, and stops a strip that snaps with one of its items in the middle. */
  const glide = (d: Drag): void => {
    let distance = d.speed * GLIDE_MS;
    if (d.el.hasAttribute('data-slides')) {
      const middle = d.el.scrollLeft + d.el.clientWidth / 2;
      const gaps = [...d.el.children].map((c) => (c as HTMLElement).offsetLeft + (c as HTMLElement).offsetWidth / 2 - middle);
      distance = gaps.reduce((best, gap) => (Math.abs(gap - distance) < Math.abs(best - distance) ? gap : best), gaps[0] ?? 0);
    }
    const from = d.sideways ? d.el.scrollLeft : d.el.scrollTop;
    const began = performance.now();
    const step = (now: number): void => {
      const left = Math.exp(-(now - began) / GLIDE_MS);
      const done = Math.abs(distance * left) < 0.5;
      const to = from + distance * (done ? 1 : 1 - left);
      if (d.sideways) d.el.scrollLeft = to;
      else d.el.scrollTop = to;
      if (done) d.el.style.scrollSnapType = '';
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  stage.addEventListener(
    'touchstart',
    (e) => {
      cancelAnimationFrame(frame);
      drag = null;
      start = null;
      const touch = e.touches[0];
      if (!touch || e.touches.length > 1 || !stage.matches('.turn-left, .turn-right')) return;
      start = { ...local(touch), target: e.target as Element };
    },
    { passive: true },
  );
  stage.addEventListener(
    'touchmove',
    (e) => {
      const touch = e.touches[0];
      if (!start || !touch) return;
      const at = local(touch);
      if (!drag) {
        const dx = Math.abs(at.x - start.x);
        const dy = Math.abs(at.y - start.y);
        if (Math.max(dx, dy) < START_AFTER) return;
        const sideways = dx > dy;
        const el = scroller(start.target, sideways);
        if (!el) {
          start = null;
          return;
        }
        el.style.scrollSnapType = 'none';
        drag = { el, sideways, speed: 0, last: sideways ? at.x : at.y, time: e.timeStamp };
      }
      const now = drag.sideways ? at.x : at.y;
      const moved = drag.last - now;
      by(drag, moved);
      drag.speed = drag.speed * 0.6 + (moved / Math.max(1, e.timeStamp - drag.time)) * 0.4;
      drag.last = now;
      drag.time = e.timeStamp;
    },
    { passive: true },
  );
  stage.addEventListener('touchend', (e) => {
    if (drag) {
      // A drag isn't a tap on what's under it.
      e.preventDefault();
      // A finger that rested before lifting doesn't flick.
      if (e.timeStamp - drag.time > 80) drag.speed = 0;
      glide(drag);
    }
    drag = null;
    start = null;
  });
}
