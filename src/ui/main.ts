// The app's frame: the tabs at the bottom, whatever covers them, and the match over everything. The screen is
// redrawn from state after every tap; taps are read from data-act.
import '@fontsource/germania-one/latin-400.css';
import '@fontsource/alegreya-sans/latin-500.css';
import '@fontsource/alegreya-sans/latin-700.css';
import '@fontsource/alegreya-sans/latin-800.css';
import './styles.css';
import { installArt, ui } from './art';
import { backupInput, backupIsOpen, backupTap, renderBackup } from './backup';
import { builderInput, builderOpen, builderTap, renderBuilder, renderDecks } from './builder';
import { collectionTap, renderCollection } from './collection';
import { wireDrag } from './drag';
import { chooseDeck, chosenDeck, homeTap, pickerIsOpen, renderHome, renderPicker } from './home';
import { matchGrab, matchIsOn, matchTap, onRedraw, renderMatch, resumeMatch, startMatch } from './match';
import { levelTap, packIsOpen, renderOpenPack, renderShop, shopTap } from './profile';
import { keepUpright } from './stage';
import { keepStorage } from './storage';

type Tab = 'play' | 'decks' | 'cards' | 'shop';
const TABS: { id: Tab; name: string; render: () => string }[] = [
  { id: 'play', name: 'Play', render: renderHome },
  { id: 'decks', name: 'Decks', render: renderDecks },
  { id: 'cards', name: 'Cards', render: renderCollection },
  { id: 'shop', name: 'Packs', render: renderShop },
];
let tab: Tab = 'play';

const app = document.getElementById('app')!;

const renderTabs = (): string =>
  `<nav class="tabs">${TABS.map((t) => `<button class="${tab === t.id ? 'on' : ''}" data-act="tab" data-to="${t.id}" ${tab === t.id ? 'aria-current="page"' : ''}>${ui(t.id)}<span>${t.name}</span></button>`).join('')}</nav>`;

function screenNow(): string {
  if (matchIsOn()) return renderMatch();
  if (backupIsOpen()) return renderBackup();
  if (builderOpen()) return renderBuilder();
  if (pickerIsOpen()) return renderPicker();
  return `${TABS.find((t) => t.id === tab)!.render()}${renderTabs()}${packIsOpen() ? renderOpenPack() : ''}`;
}

function render(): void {
  // A list keeps its place when it is redrawn, as long as it is the same list.
  const places = new Map([...app.querySelectorAll<HTMLElement>('[data-scroll]')].map((el) => [el.dataset.scroll, el.scrollTop]));
  app.innerHTML = screenNow();
  for (const el of app.querySelectorAll<HTMLElement>('[data-scroll]')) el.scrollTop = places.get(el.dataset.scroll) ?? 0;
}

app.addEventListener('click', (event) => {
  const data = (event.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset ?? {};
  // A click with no pointer behind it comes from a keyboard or a screen reader, which can't drag.
  if (matchIsOn()) return matchTap(data, event.detail === 0);
  switch (data.act) {
    case undefined:
      return;
    case 'tab':
      tab = TABS.find((t) => t.id === data.to)?.id ?? 'play';
      return render();
    case 'start':
      return play();
    case 'choose-deck':
      chooseDeck(data.deck!);
      tab = 'play';
      return render();
  }
  if (homeTap(data.act) || shopTap(data) || levelTap(data) || backupTap(data.act, render)) return render();
  const built = builderTap(data);
  if (typeof built === 'object') {
    chooseDeck(built.id);
    tab = 'play';
    return startMatch(built);
  }
  if (built || (tab === 'cards' && collectionTap(data))) render();
});

function play(): void {
  const deck = chosenDeck();
  // A ready-made deck goes by its id, so the opponent is never given the same one.
  startMatch(deck.id.startsWith('custom-') ? deck : deck.id);
}

// What is typed into a field is kept without a redraw, so the keyboard stays up.
app.addEventListener('input', (event) => {
  if (event.target instanceof HTMLInputElement) builderInput(event.target);
  if (event.target instanceof HTMLTextAreaElement) backupInput(event.target);
});

installArt();
keepUpright();
keepStorage();
wireDrag((el) => (matchIsOn() ? matchGrab(el) : null));
onRedraw(render);
if (!resumeMatch()) render();
