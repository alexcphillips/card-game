// The line with an arrowhead that joins one thing to another: while aiming (drag.ts), and from a blocker to the
// attacker it will block (match.ts). Both are drawn here so a line looks the same once it is let go.
import { middleOf } from './motion';
import type { Place } from './stage';

export interface Point {
  x: number;
  y: number;
}

/** The parts of a line, to go inside an svg. `pointArrow` shapes them. */
export const ARROW = '<path class="edge"/><path class="shaft"/><path class="tip" d="M0-15 26 0 0 15 6 0Z"/>';

/** Where a line leaves one thing: its near edge, so it doesn't cover it. */
export const leaving = (source: Place, up: boolean): Point => ({ x: middleOf(source).x, y: up ? source.top : source.top + source.height });

/** Where a line stops just short of another. */
export const reaching = (goal: Place, up: boolean): Point => ({ x: middleOf(goal).x, y: up ? goal.top + goal.height + 22 : goal.top - 22 });

/** Shapes the line's parts to run from one point to the other. Returns the path it follows. */
export function pointArrow(parts: Element, from: Point, to: Point): string {
  // Bent so it arrives straight up or down, between the numbers on a unit's corners and not across them.
  const bend = { x: to.x, y: (from.y + to.y) / 2 };
  const angle = Math.atan2(to.y - bend.y, to.x - bend.x);
  const neck = { x: to.x - Math.cos(angle) * 18, y: to.y - Math.sin(angle) * 18 };
  const path = `M${from.x} ${from.y}Q${bend.x} ${bend.y} ${neck.x} ${neck.y}`;
  parts.querySelector('.edge')!.setAttribute('d', path);
  parts.querySelector('.shaft')!.setAttribute('d', path);
  parts.querySelector('.tip')!.setAttribute('transform', `translate(${neck.x} ${neck.y}) rotate(${(angle * 180) / Math.PI})`);
  return path;
}
