// The browser UI: a deck picker (with the deck builder in builder.ts), the opening-hand redraw, then one match against the AI. The player
// is always player 0. The whole screen is redrawn from the game state after every action; taps are
// read from data-act.
import { AI_STYLES, chooseAction } from '../game/ai';
import { DECKS, KEYWORD_NAMES, KEYWORD_RULES, STUN_RULE, TYPE_NAMES, abilityText, card, cardText, effectsText, hero } from '../game/content';
import {
  activateTargets,
  applyAction,
  blockersFor,
  canActivate,
  canAttack,
  canPlay,
  canUsePower,
  costOf,
  createGame,
  decider,
  playTargets,
  powerTargets,
  reserved,
  sameTarget,
  spendable,
  unitAttack,
} from '../game/engine';
import type { Ability, Action, Artifact, CardDef, DeckDef, GameState, PlayerId, Target, Unit } from '../game/types';
import { builderInput, builderOpen, builderTap, renderBuilder, renderSavedDecks } from './builder';
import { collectionIsOpen, collectionTap, renderCollection } from './collection';
import { colorClasses, colorNames, esc, shortText } from './common';
import { renderShop, renderWallet, rewardMatch, shopIsOpen, shopTap } from './profile';

const ME: PlayerId = 0;
const AI: PlayerId = 1;
const AI_STEP_MS = 700;
const LOG_LINES = 3;

type Selection =
  | { kind: 'hand'; index: number }
  | { kind: 'trap'; index: number }
  | { kind: 'artifact'; uid: number }
  | { kind: 'inspect'; uid: number }
  | { kind: 'ability'; player: PlayerId };

let game: GameState | null = null;
let selection: Selection | null = null;
let aiStyle = AI_STYLES.red!;
/** Gold paid for the match on screen, once it has ended. Null until then, so it is paid once. */
let reward: number | null = null;
/** My units picked to attack with, before the attack is declared. */
const attackPick = new Set<number>();
/** My blocks so far: blocker uid to attacker uid. */
const blockPick = new Map<number, number>();
/** My unit waiting to be given an attacker to block. */
let blockFrom: number | null = null;
const mulliganPick = new Set<number>();

const app = document.getElementById('app')!;
const myMain = () => game !== null && game.winner === null && game.phase === 'main' && game.active === ME;
const myBlock = () => game !== null && game.winner === null && game.phase === 'block' && decider(game) === ME;

function clearPicks(): void {
  selection = null;
  attackPick.clear();
  blockPick.clear();
  blockFrom = null;
  mulliganPick.clear();
}

function startMatch(myDeck: string | DeckDef): void {
  const others = Object.keys(DECKS).filter((id) => id !== myDeck);
  const theirDeck = others[Math.floor(Math.random() * others.length)] ?? myDeck;
  game = createGame([myDeck, theirDeck], (Math.random() * 2 ** 31) | 0);
  aiStyle = AI_STYLES[hero(game.players[AI].heroId).faction] ?? AI_STYLES.red!;
  reward = null;
  clearPicks();
  render();
}

function scheduleAi(): void {
  setTimeout(() => {
    if (!game || game.winner !== null || decider(game) !== AI) return;
    applyAction(game, chooseAction(game, aiStyle));
    render();
    scheduleAi();
  }, AI_STEP_MS);
}

function act(action: Action): void {
  if (!game) return;
  applyAction(game, action);
  clearPicks();
  render();
  if (game.winner === null && decider(game) === AI) scheduleAi();
}

function findUnit(uid: number): { unit: Unit; owner: PlayerId } | null {
  if (!game) return null;
  for (const owner of [ME, AI]) {
    const unit = game.players[owner].board.find((u) => u.uid === uid);
    if (unit) return { unit, owner };
  }
  return null;
}

/** What the current selection may be aimed at. */
function currentTargets(): Target[] {
  if (!game || !myMain() || !selection) return [];
  if (selection.kind === 'hand') return canPlay(game, selection.index) ? playTargets(game, selection.index) : [];
  if (selection.kind === 'artifact') return canActivate(game, selection.uid) ? activateTargets(game, selection.uid) : [];
  if (selection.kind === 'ability' && selection.player === ME) return canUsePower(game) ? powerTargets(game) : [];
  return [];
}

function aim(target: Target): boolean {
  if (!selection || !currentTargets().some((t) => sameTarget(t, target))) return false;
  if (selection.kind === 'hand') act({ type: 'play', handIndex: selection.index, target });
  else if (selection.kind === 'artifact') act({ type: 'activate', artifact: selection.uid, target });
  else if (selection.kind === 'ability') act({ type: 'power', target });
  return true;
}

function tapUnit(uid: number): void {
  if (!game || aim({ kind: 'unit', uid })) return;
  const found = findUnit(uid);
  if (!found) return;
  selection = { kind: 'inspect', uid };
  if (myBlock()) {
    if (found.owner === ME) {
      const canBlockSomething = game.combat!.attackers.some((a) => blockersFor(game!, a).some((u) => u.uid === uid));
      if (blockPick.has(uid)) blockPick.delete(uid);
      else if (canBlockSomething) blockFrom = blockFrom === uid ? null : uid;
    } else if (blockFrom !== null && blockersFor(game, uid).some((u) => u.uid === blockFrom)) {
      for (const [blocker, attacker] of blockPick) if (attacker === uid) blockPick.delete(blocker);
      blockPick.set(blockFrom, uid);
      blockFrom = null;
    }
  } else if (myMain() && found.owner === ME && canAttack(game, found.unit)) {
    if (attackPick.has(uid)) attackPick.delete(uid);
    else attackPick.add(uid);
  }
}

/** The big button: confirm blocks, declare the picked attack, or end the turn. */
function tapGo(): void {
  if (!game) return;
  if (myBlock()) act({ type: 'block', blocks: [...blockPick].map(([blocker, attacker]) => ({ blocker, attacker })) });
  else if (myMain() && attackPick.size > 0) act({ type: 'attack', attackers: [...attackPick] });
  else if (myMain()) act({ type: 'end' });
}

app.addEventListener('click', (event) => {
  const el = (event.target as HTMLElement).closest<HTMLElement>('[data-act]');
  const data = el?.dataset ?? {};
  if (!game) {
    if (shopTap(data.act) || collectionTap(data)) return render();
    const built = builderTap(data);
    if (typeof built === 'object') return startMatch(built);
    if (built) return render();
  }
  switch (data.act) {
    case 'pick-deck':
      startMatch(data.deck!);
      return;
    case 'again':
      game = null;
      clearPicks();
      break;
    case 'mull': {
      const i = Number(data.i);
      if (mulliganPick.has(i)) mulliganPick.delete(i);
      else mulliganPick.add(i);
      break;
    }
    case 'mull-go':
      act({ type: 'mulligan', replace: [...mulliganPick] });
      return;
    case 'hand': {
      const index = Number(data.i);
      selection = selection?.kind === 'hand' && selection.index === index ? null : { kind: 'hand', index };
      break;
    }
    case 'trap': {
      const index = Number(data.i);
      selection = selection?.kind === 'trap' && selection.index === index ? null : { kind: 'trap', index };
      break;
    }
    case 'play':
      if (game && selection?.kind === 'hand' && canPlay(game, selection.index)) return act({ type: 'play', handIndex: selection.index });
      break;
    case 'disarm':
      if (myMain() && selection?.kind === 'trap') return act({ type: 'disarm', trapIndex: selection.index });
      break;
    case 'use':
      if (game && selection?.kind === 'artifact' && canActivate(game, selection.uid)) return act({ type: 'activate', artifact: selection.uid });
      break;
    case 'usepower':
      if (game && myMain() && selection?.kind === 'ability' && selection.player === ME && canUsePower(game)) return act({ type: 'power' });
      break;
    case 'artifact': {
      const uid = Number(data.uid);
      selection = selection?.kind === 'artifact' && selection.uid === uid ? null : { kind: 'artifact', uid };
      break;
    }
    case 'unit':
      tapUnit(Number(data.uid));
      if (!game || decider(game) === AI) return;
      break;
    case 'hero': {
      if (aim({ kind: 'hero', player: Number(data.p) as PlayerId })) return;
      selection = null;
      break;
    }
    case 'ability':
      selection = { kind: 'ability', player: Number(data.p) as PlayerId };
      break;
    case 'go':
      tapGo();
      return;
    default:
      selection = null;
      blockFrom = null;
  }
  render();
});

function renderPicker(): string {
  const decks = Object.values(DECKS)
    .map((d) => {
      const h = hero(d.heroId);
      return `<button class="deck ${colorClasses(h)}" data-act="pick-deck" data-deck="${d.id}">
        <span class="deck-name">${esc(d.name)}</span>
        <span class="deck-hero">${esc(h.name)}${h.secondFaction ? ` (${colorNames(h)})` : ''} · ${esc(h.ability.name)}: ${esc(abilityText(h.ability))}</span>
        <span class="deck-blurb">${esc(d.blurb)}</span>
      </button>`;
    })
    .join('');
  return `<div class="picker"><h1>Choose your deck</h1>
    ${renderWallet()}
    <p class="hint">You play against one of the ready-made decks, picked at random. Every match pays gold.</p>
    ${renderSavedDecks()}<h2>Ready-made decks</h2>${decks}</div>`;
}

/** The small label under a hero's ability name: what kind it is, or what a power costs. */
function abilityTag(ability: Ability): string {
  if (ability.kind === 'power') return `${ability.cost} mana`;
  return ability.kind === 'opening' ? 'opening' : 'passive';
}

function cardFace(def: CardDef, cost = def.cost): string {
  const foot =
    def.type === 'unit'
      ? `<span class="stats"><b class="atk">${def.attack}</b><b class="hp">${def.health}</b></span>`
      : `<span class="spell-tag">${TYPE_NAMES[def.type]}</span>`;
  return `<span class="cost${cost < def.cost ? ' cheaper' : ''}">${cost}</span>
    <span class="card-name">${esc(def.name)}</span>
    <span class="card-text">${esc(shortText(def))}</span>
    ${foot}`;
}

function renderMulligan(): string {
  const g = game!;
  const cards = g.players[ME].hand
    .map((id, i) => {
      const def = card(id);
      return `<button class="card playable ${colorClasses(def)} ${mulliganPick.has(i) ? 'swap' : ''}" data-act="mull" data-i="${i}">${cardFace(def)}</button>`;
    })
    .join('');
  const n = mulliganPick.size;
  return `<div class="picker mulligan">
    <h1>Opening hand</h1>
    <p class="hint">You go ${g.active === ME ? 'first' : 'second, with one spare mana'}. Tap the cards you want to replace.</p>
    <div class="mull-cards">${cards}</div>
    <button class="play" data-act="mull-go">${n === 0 ? 'Keep this hand' : `Replace ${n}`}</button>
  </div>`;
}

const isTarget = (targets: Target[], target: Target): boolean => targets.some((t) => sameTarget(t, target));
const letter = (i: number): string => String.fromCharCode(65 + i);

function renderUnit(unit: Unit, owner: PlayerId, targets: Target[]): string {
  const g = game!;
  const def = card(unit.cardId);
  const classes = ['unit', colorClasses(def)];
  let badge = '';
  const attackIndex = g.combat?.attackers.indexOf(unit.uid) ?? -1;
  if (isTarget(targets, { kind: 'unit', uid: unit.uid })) classes.push('target');
  if (owner === ME && myMain() && canAttack(g, unit)) classes.push('ready');
  if (attackPick.has(unit.uid)) {
    classes.push('picked');
    badge = 'ATK';
  }
  if (attackIndex >= 0) {
    classes.push('attacking');
    badge = letter(attackIndex);
    if (blockFrom !== null && blockersFor(g, unit.uid).some((u) => u.uid === blockFrom)) classes.push('target');
  }
  if (blockPick.has(unit.uid)) {
    classes.push('picked');
    badge = `▸${letter(g.combat?.attackers.indexOf(blockPick.get(unit.uid)!) ?? 0)}`;
  }
  if (blockFrom === unit.uid) classes.push('selected');
  if (unit.stunTurns > 0) classes.push('stunned');
  if (selection?.kind === 'inspect' && selection.uid === unit.uid) classes.push('looked');
  const marks = unit.keywords.map((k) => KEYWORD_NAMES[k]);
  if (unit.stunTurns > 0) marks.push('Stunned');
  const attack = unitAttack(unit);
  return `<button class="${classes.join(' ')}" data-act="unit" data-uid="${unit.uid}">
    ${badge ? `<span class="badge">${badge}</span>` : ''}
    <span class="unit-name">${esc(def.name)}</span>
    <span class="unit-keys">${marks.join(' · ')}</span>
    <span class="stats"><b class="atk ${attack > (def.attack ?? 0) ? 'up' : ''}">${attack}</b><b class="hp ${
      unit.health < unit.maxHealth ? 'hurt' : ''
    }">${unit.health}</b></span>
  </button>`;
}

function renderBoard(owner: PlayerId, targets: Target[]): string {
  const units = game!.players[owner].board.map((u) => renderUnit(u, owner, targets)).join('');
  return `<div class="board ${owner === ME ? 'mine' : 'theirs'}">${units || '<span class="empty">No units</span>'}</div>`;
}

function renderArtifacts(owner: PlayerId): string {
  const g = game!;
  const chips = g.players[owner].artifacts
    .map((a: Artifact) => {
      const classes = ['relic'];
      if (owner === ME && myMain() && canActivate(g, a.uid)) classes.push('ready');
      if (selection?.kind === 'artifact' && selection.uid === a.uid) classes.push('selected');
      return `<button class="${classes.join(' ')}" data-act="artifact" data-uid="${a.uid}">${esc(card(a.cardId).name)} <b>${'●'.repeat(a.charges)}</b></button>`;
    })
    .join('');
  return chips ? `<div class="relics">${chips}</div>` : '';
}

function goLabel(): { text: string; ready: boolean; gold: boolean } {
  if (myBlock()) return { text: blockPick.size > 0 ? `Block (${blockPick.size})` : 'No blocks', ready: true, gold: true };
  if (myMain() && attackPick.size > 0) return { text: `Attack (${attackPick.size})`, ready: true, gold: true };
  if (myMain()) return { text: 'End turn', ready: true, gold: false };
  return { text: 'Their turn', ready: false, gold: false };
}

function renderHero(owner: PlayerId, targets: Target[]): string {
  const g = game!;
  const player = g.players[owner];
  const def = hero(player.heroId);
  const classes = ['hero', colorClasses(def), owner === ME ? 'mine' : 'theirs'];
  if (isTarget(targets, { kind: 'hero', player: owner })) classes.push('target');
  if (g.active === owner && g.winner === null) classes.push('active');
  // The opponent's set traps are secret: their held mana shows as unspent, and the traps as cards in hand.
  const held = reserved(player);
  const shownMana = owner === ME ? player.mana : player.mana + held;
  const pips = Array.from({ length: player.maxMana }, (_, i) => `<i class="${i < shownMana ? 'full' : ''}"></i>`).join('');
  const extras = [player.gem ? '+1 spare' : '', owner === ME && held > 0 ? `${held} held` : ''].filter(Boolean).join(' · ');
  const power = `<button class="power" data-act="ability" data-p="${owner}">
      <span>${esc(def.ability.name)}</span><small>${abilityTag(def.ability)}</small></button>`;
  const go = goLabel();
  const end =
    owner === ME
      ? `<button class="end ${go.ready ? 'ready' : ''} ${go.gold ? 'gold' : ''}" data-act="go" ${go.ready ? '' : 'disabled'}>${go.text}</button>`
      : `<span class="counts">Hand ${player.hand.length + player.traps.length}<br>Deck ${player.deck.length}</span>`;
  return `<div class="${classes.join(' ')}" data-act="hero" data-p="${owner}">
    <button class="face">
      <span class="hero-name">${esc(def.name)}</span>
      <span class="health">${Math.max(0, player.health)}</span>
    </button>
    <div class="mana"><span class="mana-num">${shownMana}/${player.maxMana}</span><span class="pips">${pips}</span>${
      extras ? `<span class="spare">${extras}</span>` : ''
    }</div>
    ${power}${end}
  </div>`;
}

function renderHand(): string {
  const g = game!;
  const cards = g.players[ME].hand.map((id, index) => {
    const def = card(id);
    const classes = ['card', colorClasses(def)];
    if (myMain() && canPlay(g, index)) classes.push('playable');
    if (selection?.kind === 'hand' && selection.index === index) classes.push('selected');
    return `<button class="${classes.join(' ')}" data-act="hand" data-i="${index}">${cardFace(def, costOf(g.players[ME], id))}</button>`;
  });
  const traps = g.players[ME].traps.map((id, index) => {
    const def = card(id);
    const classes = ['card', 'armed', colorClasses(def)];
    if (selection?.kind === 'trap' && selection.index === index) classes.push('selected');
    return `<button class="${classes.join(' ')}" data-act="trap" data-i="${index}">${cardFace(def)}<span class="set-tag">SET</span></button>`;
  });
  return `<div class="hand">${[...traps, ...cards].join('')}</div>`;
}

/** A unit's rules text with what has been done to it: stun and lost keywords. */
function unitNotes(unit: Unit): string {
  const def = card(unit.cardId);
  // The unit's keywords as they are now (it may have gained or lost some), then what the card does.
  const notes = [...unit.keywords.map((k) => KEYWORD_RULES[k]), effectsText(def)];
  if (unit.stunTurns > 0) notes.push(`Stunned. ${STUN_RULE}`);
  return notes.filter(Boolean).join(' ') || 'No abilities.';
}

function renderDetail(targets: Target[]): string {
  const g = game!;
  let title = '';
  let body = '';
  let action = '';
  const sel = selection;
  if (sel?.kind === 'hand' && g.players[ME].hand[sel.index] !== undefined) {
    const def = card(g.players[ME].hand[sel.index]!);
    const cost = costOf(g.players[ME], def.id);
    title = `${def.name} · ${cost} mana${cost < def.cost ? ` (was ${def.cost})` : ''} · ${def.type === 'unit' ? `${def.attack}/${def.health}` : TYPE_NAMES[def.type]}${def.secondFaction ? ` · ${colorNames(def)}` : ''}${def.signature ? ' · Signature' : ''}`;
    body = cardText(def) || 'No abilities.';
    if (!myMain()) action = '<span class="hint">Not now</span>';
    else if (!canPlay(g, sel.index)) {
      const why = cost > spendable(g.players[ME]) ? 'Not enough mana' : def.type === 'unit' || def.type === 'artifact' ? 'No room' : 'Nothing for it to do';
      action = `<span class="hint">${why}</span>`;
    } else if (targets.length > 0) action = '<span class="hint go">Tap a target</span>';
    else action = `<button class="play" data-act="play">${def.type === 'trap' ? 'Set' : 'Play'}</button>`;
  } else if (sel?.kind === 'trap' && g.players[ME].traps[sel.index] !== undefined) {
    const def = card(g.players[ME].traps[sel.index]!);
    title = `${def.name} · set, holding ${def.cost} mana`;
    body = cardText(def);
    if (myMain()) action = '<button class="play" data-act="disarm">Disarm</button>';
  } else if (sel?.kind === 'artifact') {
    const mine = g.players[ME].artifacts.find((a) => a.uid === sel.uid);
    const artifact = mine ?? g.players[AI].artifacts.find((a) => a.uid === sel.uid);
    if (artifact) {
      const def = card(artifact.cardId);
      title = `${def.name} · ${artifact.charges} ${artifact.charges === 1 ? 'charge' : 'charges'} left`;
      body = cardText(def);
      if (mine && myMain() && canActivate(g, mine.uid)) {
        action = targets.length > 0 ? '<span class="hint go">Tap a target</span>' : '<button class="play" data-act="use">Use</button>';
      } else if (mine?.used) action = '<span class="hint">Used this turn</span>';
    }
  } else if (sel?.kind === 'inspect' && findUnit(sel.uid)) {
    const { unit } = findUnit(sel.uid)!;
    title = `${card(unit.cardId).name} · ${unitAttack(unit)}/${unit.health}`;
    body = unitNotes(unit);
  } else if (sel?.kind === 'ability') {
    const owner = hero(g.players[sel.player].heroId);
    title = `${owner.ability.name} · ${owner.name}'s ${owner.ability.kind === 'power' ? 'power' : owner.ability.kind === 'opening' ? 'opening' : 'passive'}`;
    body = abilityText(owner.ability);
    if (owner.ability.kind === 'power' && sel.player === ME) {
      if (myMain() && canUsePower(g)) {
        action = targets.length > 0 ? '<span class="hint go">Tap a target</span>' : '<button class="play" data-act="usepower">Use</button>';
      } else if (g.players[ME].powerUsed) action = `<span class="hint">Used this ${owner.ability.oncePerGame ? 'game' : 'turn'}</span>`;
      else if (myMain()) action = '<span class="hint">Not enough mana</span>';
    }
  }

  if (!title) {
    // The opponent's secret plays (a trap being set) are never shown.
    const lines = g.log.filter((entry) => entry.player === ME || !entry.secret).slice(-LOG_LINES);
    const log = lines.map((entry) => `<span>${entry.player === ME ? 'You' : 'Opponent'} ${esc(entry.text)}.</span>`).join('');
    let prompt = '';
    if (myBlock()) prompt = 'You are attacked. Tap your unit, then the attacker it blocks.';
    else if (myMain() && attackPick.size === 0 && g.players[ME].board.some((u) => canAttack(g, u))) prompt = 'Tap your units to pick attackers.';
    return `<div class="detail"><div class="detail-text log">${log}${prompt ? `<span class="hint go">${prompt}</span>` : ''}</div></div>`;
  }
  return `<div class="detail"><div class="detail-text"><strong>${esc(title)}</strong><span>${esc(body)}</span></div>${action}</div>`;
}

function renderResult(): string {
  if (!game || game.winner === null) return '';
  const text = game.winner === 'draw' ? 'Draw' : game.winner === ME ? 'You win' : 'You lose';
  reward ??= rewardMatch(game.winner === 'draw' ? 'draw' : game.winner === ME ? 'win' : 'loss');
  return `<div class="result"><div><h1>${text}</h1><p class="gold">+${reward} gold</p><button class="play" data-act="again">Play again</button></div></div>`;
}

function render(): void {
  if (!game) {
    app.innerHTML = shopIsOpen() ? renderShop() : collectionIsOpen() ? renderCollection() : builderOpen() ? renderBuilder() : renderPicker();
    return;
  }
  if (game.phase === 'mulligan') {
    if (decider(game) === ME) app.innerHTML = renderMulligan();
    else app.innerHTML = '<div class="picker"><p class="hint">Opponent is choosing cards…</p></div>';
    return;
  }
  const targets = currentTargets();
  app.innerHTML = `<div class="table">
    ${renderHero(AI, targets)}
    ${renderArtifacts(AI)}
    ${renderBoard(AI, targets)}
    ${renderBoard(ME, targets)}
    ${renderArtifacts(ME)}
    ${renderHero(ME, targets)}
    ${renderDetail(targets)}
    ${renderHand()}
    ${renderResult()}
  </div>`;
}

// The builder's deck name is typed into a real field; it keeps the text without a redraw.
app.addEventListener('input', (event) => {
  if (!game && event.target instanceof HTMLInputElement) builderInput(event.target);
});

render();
