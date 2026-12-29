// The stage: the upright rectangle everything is drawn in. The game is vertical only. An installed Android app
// is held upright by the manifest, but iPhones and browser tabs turn the page with the phone and offer no way
// to refuse. So when the phone is turned, the stage is turned back by the same amount: to the player, the
// game never moves.
import { wireTurnedScroll } from './turned-scroll';

const stage = document.getElementById('stage')!;
const touch = window.matchMedia('(pointer: coarse)');

function angle(): number {
  // Older iPhones only have window.orientation.
  const turned = screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0;
  return ((turned % 360) + 360) % 360;
}

function fit(): void {
  const { innerWidth: width, innerHeight: height } = window;
  // A keyboard makes the window short without turning it, so the phone's own angle has to agree. A tablet that is
  // sideways at angle 0 is left as it is.
  const turn = touch.matches && width > height ? angle() : 0;
  stage.classList.toggle('turn-left', turn === 90);
  stage.classList.toggle('turn-right', turn === 270);
  const sideways = turn === 90 || turn === 270;
  stage.style.width = sideways ? `${height}px` : '';
  stage.style.height = sideways ? `${width}px` : '';
  stage.style.transform = turn === 90 ? `translateY(${height}px) rotate(-90deg)` : turn === 270 ? `translateX(${width}px) rotate(90deg)` : '';
}

export function keepUpright(): void {
  fit();
  wireTurnedScroll(stage);
  window.addEventListener('resize', fit);
  screen.orientation?.addEventListener?.('change', fit);
  // Only an installed app may lock; anywhere else this is refused and the turning above does the job.
  const lock = (screen.orientation as unknown as { lock?: (to: string) => Promise<void> } | undefined)?.lock;
  void lock?.call(screen.orientation, 'portrait').catch(() => undefined);
}

export interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where an element sits in the stage. Measured by layout and not on screen, so it holds while the stage is turned. */
export function placeOf(el: HTMLElement): Place {
  let left = 0;
  let top = 0;
  for (let at: HTMLElement | null = el; at && at !== stage; at = at.offsetParent as HTMLElement | null) {
    left += at.offsetLeft - (at === el ? 0 : at.scrollLeft);
    top += at.offsetTop - (at === el ? 0 : at.scrollTop);
  }
  return { left, top, width: el.offsetWidth, height: el.offsetHeight };
}

/** A pointer's place in the stage, whichever way the stage is turned. */
export function toStage(clientX: number, clientY: number): { x: number; y: number } {
  if (stage.classList.contains('turn-left')) return { x: window.innerHeight - clientY, y: clientX };
  if (stage.classList.contains('turn-right')) return { x: clientY, y: window.innerWidth - clientX };
  // On a computer the stage sits in the middle of the window.
  const box = stage.getBoundingClientRect();
  return { x: clientX - box.left, y: clientY - box.top };
}

export const stageEl = stage;
