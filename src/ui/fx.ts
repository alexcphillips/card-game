// What a match action looks like: numbers that float off a unit or a hero, units that lunge, arrive and
// fade away, a banner for the card the opponent played or the trap that sprang. It compares the match before
// and after an action, so it needs nothing from the rules. Everything is drawn in a layer of its own over the
// screen, because the screen itself is redrawn after every tap.
import { card, land } from '../game/content';
import type { Action, GameState, PlayerId, Unit } from '../game/types';
import { esc } from './common';

const LAYER = document.createElement('div');
LAYER.className = 'fx';
LAYER.setAttribute('aria-hidden', 'true');
document.body.append(LAYER);

const FLOAT_MS = 1100;
const GHOST_MS = 600;
export const BANNER_MS = 1300;

/** Where every unit and hero sat, and what each unit looked like, before the screen was redrawn. */
export interface Before {
  state: GameState;
  units: Map<number, { rect: DOMRect; el: HTMLElement }>;
}

const unitEl = (uid: number): HTMLElement | null => document.querySelector(`.unit[data-uid="${uid}"]`);
const heroEl = (p: PlayerId): HTMLElement | null => document.querySelector(`.hero[data-p="${p}"] .health`);

/** `state` must be a copy from before the action. */
export function lookBefore(state: GameState): Before {
  const units: Before['units'] = new Map();
  for (const side of state.players) {
    for (const unit of side.board) {
      const el = unitEl(unit.uid);
      if (el) units.set(unit.uid, { rect: el.getBoundingClientRect(), el });
    }
  }
  return { state, units };
}

function add(html: string, className: string, rect: DOMRect | null, ms: number): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.innerHTML = html;
  if (rect) {
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.top = `${rect.top + rect.height / 2}px`;
  }
  LAYER.append(el);
  setTimeout(() => el.remove(), ms);
  return el;
}

/** Text that rises off a place on the screen. Several at one place are stacked. */
function float(rect: DOMRect | undefined, lines: { text: string; kind: 'hurt' | 'heal' | 'power' | 'note' }[]): void {
  if (!rect || lines.length === 0) return;
  add(lines.map((l) => `<b class="${l.kind}">${esc(l.text)}</b>`).join(''), 'fx-float', rect, FLOAT_MS);
}

function once(el: HTMLElement | null, className: string): void {
  el?.classList.add(className);
}

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);

function unitChanges(was: Unit, now: Unit): Parameters<typeof float>[1] {
  if (was.cardId !== now.cardId) return [{ text: 'Transformed', kind: 'note' }];
  const lines: Parameters<typeof float>[1] = [];
  const health = now.health - was.health;
  const attack = now.attack + now.tempAttack - was.attack - was.tempAttack;
  if (health !== 0) lines.push({ text: signed(health), kind: health < 0 ? 'hurt' : 'heal' });
  if (attack > 0 || now.attack < was.attack) lines.push({ text: `${signed(attack)} attack`, kind: 'power' });
  if (now.stunTurns > was.stunTurns) lines.push({ text: 'Stunned', kind: 'note' });
  if (was.keywords.includes('armor') && !now.keywords.includes('armor')) lines.push({ text: 'Armor', kind: 'note' });
  return lines;
}

/** The trap of this player that sprang, if one did. */
function sprungTrap(before: GameState, after: GameState, p: PlayerId): string | undefined {
  if (after.players[p].tally.sprung <= before.players[p].tally.sprung) return undefined;
  const left = [...after.players[p].traps];
  return before.players[p].traps.find((id) => {
    const i = left.indexOf(id);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
}

/**
 * Shows what the action did. Call it once the screen has been redrawn. `cardFace` draws a card for a banner.
 * Returns whether a banner went up, which the opponent waits out before moving on.
 */
export function showAction(before: Before, after: GameState, action: Action, who: PlayerId, me: PlayerId, cardFace: (cardId: string) => string): boolean {
  const old = before.state;
  const oldUnits = new Map(old.players.flatMap((side) => side.board.map((u) => [u.uid, u] as const)));
  const nowUnits = new Map(after.players.flatMap((side) => side.board.map((u) => [u.uid, u] as const)));

  const attackers = action.type === 'block' ? (old.combat?.attackers ?? []) : action.type === 'attack' && after.phase !== 'block' ? action.attackers : [];
  const attackingSide = old.active;
  const lunge = attackingSide === me ? 'fx-lunge-up' : 'fx-lunge-down';

  for (const [uid, seen] of before.units) {
    const was = oldUnits.get(uid);
    const now = nowUnits.get(uid);
    if (now && was) {
      const el = unitEl(uid);
      const lines = unitChanges(was, now);
      float(el?.getBoundingClientRect(), lines);
      if (lines.some((l) => l.kind === 'hurt')) once(el, 'fx-hit');
      if (attackers.includes(uid)) once(el, lunge);
      continue;
    }
    // Gone: what it looked like fades where it stood.
    const ghost = add('', `fx-ghost ${attackers.includes(uid) ? lunge : ''}`, null, GHOST_MS);
    const copy = seen.el.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-act');
    ghost.append(copy);
    Object.assign(ghost.style, { left: `${seen.rect.left}px`, top: `${seen.rect.top}px`, width: `${seen.rect.width}px`, height: `${seen.rect.height}px` });
  }
  for (const uid of nowUnits.keys()) if (!oldUnits.has(uid)) once(unitEl(uid), 'fx-enter');

  for (const p of [0, 1] as const) {
    const change = after.players[p].health - old.players[p].health;
    if (change === 0) continue;
    const el = heroEl(p);
    float(el?.getBoundingClientRect(), [{ text: signed(change), kind: change < 0 ? 'hurt' : 'heal' }]);
    if (change < 0) once(el, 'fx-hit');
  }

  let banner: { title: string; face: string } | null = null;
  // The opponent's trap stays a secret when it is set, and is shown when it springs.
  const played = action.type === 'play' ? old.players[who].hand[action.handIndex] : undefined;
  if (who !== me && played && card(played).type !== 'trap') banner = { title: 'Opponent plays', face: played };
  if (who !== me && action.type === 'activate') {
    const artifact = old.players[who].artifacts.find((a) => a.uid === action.artifact);
    if (artifact) banner = { title: 'Opponent uses', face: artifact.cardId };
  }
  for (const p of [0, 1] as const) {
    const trap = sprungTrap(old, after, p);
    if (trap) banner = { title: p === me ? 'Your trap springs' : "Opponent's trap springs", face: trap };
  }
  if (banner) {
    LAYER.querySelectorAll('.fx-banner, .fx-turn').forEach((el) => el.remove());
    add(`<span>${esc(banner.title)}</span>${cardFace(banner.face)}`, 'fx-banner', null, BANNER_MS);
  }

  if (after.winner === null && old.phase !== 'mulligan' && old.active !== after.active) {
    const side = after.players[after.active];
    const usedLand = side.maxMana === old.players[after.active].maxMana && after.log.slice(-6).some((e) => e.player === after.active && e.text.startsWith(`used ${land(side.landId).name}`));
    const title = after.active === me ? 'Your turn' : "Opponent's turn";
    add(`<b>${title}</b>${usedLand ? `<small>${esc(land(side.landId).name)}</small>` : ''}`, 'fx-turn', null, FLOAT_MS);
  }
  return banner !== null;
}

export const clearFx = (): void => LAYER.replaceChildren();
