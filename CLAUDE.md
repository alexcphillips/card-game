# card-game

A small, fast card battler that runs as a mobile web game: colors with strong identities, mana that grows by itself, attacker declares and defender blocks, matches of about nine rounds against an AI or a friend. It's inspired by the discontinued mobile game Magic: Spellslingers. A browser game for now; an installed app may come much later.

## What the game is
Weigh a feature or a card against these before building it:
- **Phone first, vertical only.** Designed for one thumb on an upright phone. A computer shows the same phone-shaped column.
- **Fast.** No land cards, no waiting, short turns. A mechanic that adds steps or bookkeeping needs a strong reason.
- **A color is defined by what it can't do.** Fix balance inside a color's own mechanics; never lend it another color's answer.
- **Easy to follow.** Every change on the board is shown where it happens. No stats that shift because of some other card's standing bonus.
- **Gold is earned, never bought.** No real money.

## Read before working
Read only what the task needs. **Code and `content/` are the source of truth;** docs hold the rules and the reasons.
- [README.md](README.md): commands, what each file does, and the rules of play. Read its Rules section before touching the engine.
- [docs/design.md](docs/design.md): why each color, card, hero, deck and system rule is what it is. **Read the matching section before adding or changing a card, hero, land or mechanic.**
- [docs/roadmap.md](docs/roadmap.md): the open work, with the questions waiting on the user. Read it when starting an item, and delete the item when it's done.
- `src/game/colors.ts`: which color may use which mechanic, stat budgets and cost caps. Tests hold every card to it.

## Standing rules
- **Original content only.** "Spellslingers" always means the mobile game, not the archetype in the original card game. Its mechanics are the reference; names, art, card designs and look are our own. A card list the user shares shows which mechanics to support, not cards to copy.
- **Few new cards.** Tune numbers first, swap a card second, add a card or mechanic last. Don't add a batch of cards unless asked.
- **`src/game/` has no DOM, no storage and no unseeded randomness.** It takes actions and returns state, the same every time for a seed, so the server runs the same rules for friend matches. Drawing and local storage belong in `src/ui/`.
- **Content is data.** Cards, heroes, decks, lands and upgrades are JSON in `content/`. Rules text is generated from that data in `content.ts`; never write it by hand.
- **A new effect or keyword touches several places:** `types.ts`, `engine.ts`, its wording in `content.ts`, its color in `colors.ts`, the AI's judgment of it in `ai.ts`, its look in `fx.ts` if it shows on the board, and a test. The AI is the one most often missed: check with a simulation that it actually plays the card.
- **The AI never cheats.** It sees only what a player could, and harder levels think better or bring better decks, never extra health, cards or mana.
- **The server decides a friend match.** `src/server/` holds the real match and sends each player only `viewFor()` of it. Never send a hidden card, a deck's order or a set trap to the wrong player, not even for the screen to hide, and check everything a client sends as if a cheat sent it. A new kind of hidden information needs hiding in `src/game/view.ts`, and `duel.test.ts` looks for leaks.
- **A new action works in both kinds of match.** It needs a check in `readAction()`, and `match.ts` sends it through `act()`, never straight to the engine.
- **The 30-second clock is for people only.** There is none against the computer. Friend matches pay nothing.
- **Playing needs an account**, against the computer too, so progress always belongs to somebody. A device that has signed in still plays with no connection.
- **Accounts hold a name and a scrambled password, nothing else.** No emails, and no secrets in the repo. Matches against the computer are kept for the one player named in `wrangler.jsonc` (the user) and nobody else.
- **Saved progress survives updates.** The game is live and people's cards, gold and decks are in their browsers and accounts. A change to what a profile or saved deck holds raises its version, reads the older ones, and has a test. A match in progress may be dropped: raise `SAVED_MATCH_VERSION`. Card and hero ids are part of the save, so don't rename or remove one without a migration.
- **UI uses the shared pieces.** Cards are drawn only by `card-view.ts`, card grids by `card-list.ts`, pictures through `art.ts`. Colors come from the variables at the top of `styles.css`. Orange means "press this" or "you can use this", and nothing else.
- **Cards behave like cards.** They are played by dragging, never by a button; a tap only reads. A card that comes or goes travels from or to where it belongs (`motion.ts`), and a new action needs the same. What a drag would do is decided in `matchGrab` in `match.ts`.
- **Nothing covers a unit's attack or health** while the player has a choice to make: not a panel, a banner, or a card being dragged. Nothing covers the hand either: what is being read is explained in the info box between the two sides (`renderInfo` in `match.ts`), a row per term.
- **The battlefield is for units.** Power, land, artifacts and set traps sit by the portrait. Before adding a label, a box or an outline to the match screen, look for one to take away. Words appear only for a decision, for what just happened, and for a status on a unit.
- **Terms are colored and capitalized everywhere.** Rules text reaches the screen only through `marked()` in `common.ts`, and a new keyword, status or term gets its meaning and color group in `content.ts`. Purple with a capital (Can't Block, Stunned) is something wrong with a unit.
- **One thing happens at a time.** Fights are shown in the order the engine recorded them (`fights`), and a number changes when its blow lands, not before. Timings are named at the top of `fx.ts`, `motion.ts` and `match.ts`.
- **UI has to work with the phone turned.** `stage.ts` turns the game back upright, so measure positions with `placeOf()` and pointers with `toStage()`, never `getBoundingClientRect()`, and size by the stage (`cqh`, `@container stage`), never by `vh` or a height media query. A new sideways or scrolling area must still scroll when turned (`turned-scroll.ts`).
- **Pictures** are named in `content/art.json`; run `npm run art` after changing it. Every new card, hero, land, upgrade and keyword needs one. Keep the credit in Settings: the license requires it.
- **Docs give rules and reasons, not values or history.** No stats or prices copied from `content/`. Update README or design.md in the same change when a rule changes.

## Checking work
- Use Node 22 (`nvm use 22`); the shell's default is too old.
- Every change: `npm run typecheck` and `npm test`.
- A card, deck, hero or AI change: also `npm run sim -- 500`. Compare win rates with those from before the change, and give the numbers. Look at the user's own matches too (`npx tsx scripts/my-matches.ts`): the AI plays some decks badly, so when the two disagree, trust enough matches by a person over it.
- After changing cards, the hard opponent's decks may need `scripts/tune-decks.ts` (about two minutes a deck). Judge the result on seeds it wasn't tuned on.
- A change to accounts, friends or friend matches: `npm run dev:server`, then `npx tsx scripts/online-check.ts`, and play it in two browsers at once. If another session is editing the game, test a copy: the server turns away a page built from other cards.
- A UI change: look at it in a browser at 390×844 and 375×667, and turned sideways if it scrolls or measures positions.
- This Mac has 8 GB of memory, shared with other sessions. Browser tests and long simulations wait for a slot: call `heavySlot()` from `../mobile-extraction-shooter/scripts/heavy-slot.mjs` first. Nothing else from that repo belongs here.

## Git and deploys
- Commit straight to `main`; no feature branches. Commit, push or deploy only when asked.
- Another session may be working in this tree. Look at `git status` before committing, and mention changes you didn't make.
- `npm run deploy` tests, builds and publishes the page and the server together to the Cloudflare Worker in `wrangler.jsonc`. Accounts live in its `Lobby` storage: never remove or rename that class or its tables without a migration. A deploy that changes the cards makes open pages reload before they can play friends. It publishes whatever is in the working tree, committed or not.
