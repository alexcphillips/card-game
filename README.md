# card-game

A fast, small card battler for the browser, phone first. Twelve heroes (two for each color and two that are two colors), each with a deck, 30-card decks, mana that grows by one each turn, and matches of about nine rounds.

## Run

Needs Node 22.

- `npm install`
- `npm run dev` — the game at http://localhost:5190
- `npm test` — rules tests
- `npm run dev:server` — the built game with its server, for accounts and friends, at http://localhost:5195. Run `npm run build` first. Its data stays on your computer.
- `npx tsx scripts/online-check.ts` — plays accounts, friends and a friend match against that server
- `npm run deploy` — tests, builds and puts the game on Cloudflare (`wrangler.jsonc`)
- `npm run sim -- 500` — AI-against-AI matches for every pairing of decks, with win rates by match length. Run it after changing a card.
- `npx tsx scripts/my-matches.ts` — the recorded player's matches in the live game: win rates by deck beside the computer's with the same decks, and `--show 3` for one match turn by turn. Needs `RECORDS_KEY` in `.dev.vars`.
- `npx tsx scripts/trace.ts red-rush green-growth 3` — prints one AI match turn by turn.

## Layout

- `content/` — cards, heroes, decks, lands and upgrades as JSON. Card rules text is built from this data, never written by hand.
- `src/game/` — the rules engine and the AI. No DOM in here: it takes actions and returns state, and is deterministic for a seed, so the server runs it too. `view.ts` is what one player may see of a match, and `record.ts` a match written down so it can be played again.
- `src/server/` — the Cloudflare Worker: `lobby.ts` has accounts, saves, friends and challenges, `room.ts` is one friend match, and `duel.ts` its rules and clock, with nothing of Cloudflare in it. `src/online/protocol.ts` is what the browser and the server say to each other.
- `src/ui/` — the browser UI, redrawn from the state after every tap. `main.ts` is the frame: the five tabs and what's open over them. The tabs are Play (`home.ts`), Decks (`builder.ts`), Cards (`collection.ts`), Packs (`profile.ts`, which also draws the daily goals, the chest and the difficulty) and Friends (`friends.ts`). `account.ts` keeps the browser's save and the account's the same, and `online.ts` holds the connections. `match.ts` is the match, `fx.ts` what each action looks like, `motion.ts` how cards fly, turn over and slide, `drag.ts` picking things up with a finger or the mouse, and `arrow.ts` the line drawn while aiming and from a blocker to its attacker. `card-view.ts` draws a card everywhere, `card-list.ts` is the grid with its filters, `backup.ts` is Settings. `styles.css` is the whole look, with the colors named at the top.
- `content/art.json` — which picture each card, hero, land and keyword uses, by its name on [game-icons.net](https://game-icons.net) (CC BY 3.0, credited in Settings). After changing it run `npm run art`, which copies just those pictures into `src/ui/icons.json`.
- **Vertical only.** An installed app is held upright by the manifest. A phone's browser can't be stopped from turning the page, so `stage.ts` turns the game back, and `turned-scroll.ts` handles scrolling while it is.
- `scripts/` — the balance check, the match trace and the recorded matches.

## Collection, packs and deck building

A player owns cards, gold and shards, kept in the browser's local storage. Every match pays gold, more for a win. Gold buys card packs; it can't be bought with money. A pack's cards are rolled by rarity, and a card the player already has every copy of turns into shards only once every card of that rarity is complete.

**Crafting.** Shards buy one copy of any card the player still lacks copies of, from the card held up in the Cards tab. The cost goes by rarity.

**Chests.** Every few wins, at any difficulty and not necessarily in a row, earn a chest with a card and some shards. It waits on the Packs tab until it is opened.

Five heroes, one for each color, are free. The others are unlocked with gold (`price` in `content/heroes.json`). The ready-made deck of an unlocked hero can always be played. The deck builder makes decks from owned cards: pick a hero, then add cards up to the copies owned. It opens on the owned cards, with tabs for the deck and for cards not yet owned, a color filter for two-color heroes, and sorts by cost, power and rarity. The collection screen lists every card there is, owned or not, with the same sorts and a filter for all five colors.

**Daily goals.** Three small tasks a day that pay gold (`src/game/goals.ts`).

**Difficulty.** Easy, Normal or Hard, picked on the first screen. A harder opponent pays more gold for a win. Hard also plays stronger decks (`content/hard-decks.json`); after changing cards, `scripts/tune-decks.ts` makes them again.

**Saving.** Everything is kept in the browser: the collection, decks, goals, and the match in progress, which picks up where it was left. Settings turns the collection and decks into a code to keep, or to paste on another device. The same things are saved to the player's account and follow the player to any device; a match against the computer stays on its device.

**Accounts.** A name and a password, asked for before anything can be played. Once signed in, a device can play the computer without a connection. A new account starts with cards and gold the device has from before there were accounts. If two devices played apart, the one that saved first wins. There is no email, so a lost password can't be reset.

**Friends.** Added by name or by a link, once both agree. A friend who is online can be challenged, each with the deck chosen on their Play tab. The match runs on the server. Each turn has 30 seconds, and so does choosing blockers and the opening hand; when they run out the turn ends, nothing blocks, or the hand is kept. A player who loses the connection can come back to the match, but the clock keeps running. Friend matches pay no gold and don't count for goals or chests.

The rules for all of this are in `src/game/collection.ts` and `src/game/saved-decks.ts`; the reasons are in [docs/design.md](docs/design.md).

## Rules

**Start.** Each hero starts at its own health, 20 or more. Both players may replace any cards of their opening hand once. The first player starts with 4 cards; the second with 5 and one spare mana that lasts until spent.

**Turn.** Mana goes up by one, to 10, and refills; draw a card; play cards before or after combat. At most 5 units and 3 artifacts on a side, and 8 cards in hand. Drawing from an empty deck hurts more each time.

**Combat.** One attack a turn. The attacker picks any of their ready units; the defender then assigns blockers, one blocker to one attacker. A blocked attacker and its blocker deal damage to each other; an unblocked attacker hits the hero. Damage stays on units. A unit can't attack the turn it is played.

**Keywords.**
- Haste: can attack the turn it is played.
- Flying: blocked only by Flying or Reach. Reach: can block Flying.
- Trample: damage beyond what kills the blocker hits the hero.
- Armor: the first damage it would take is prevented.
- Ward: can't be targeted by the opponent until its owner's next turn.
- Sneak: can't be blocked the first time it attacks.
- Drain: damage it deals heals its hero, past the starting health.
- Relentless: the first time it dies it returns with Can't Block.
- Debut: happens when the unit is played. Finale: happens when it is destroyed.
- Stun: can't attack or block until the end of its owner's next turn.
- Mill: discards cards from the top of the opponent's deck.

**Card types.**
- Unit, and spell (one effect, then gone).
- Tokens: units that other cards summon. They are never in a deck and don't go to the graveyard.
- Artifact: stays in play with charges; one use on each of your turns, free, until the charges run out.
- Trap: set from hand on your turn. It is hidden: to the opponent it still looks like a card in your hand and its mana looks unspent. Its mana is held back on each of your turns until it springs. You can disarm it to take the card and the mana back. Traps spring when the opponent plays a card, plays a unit, attacks or ends their turn, or when one of your units fights or dies. Negate counters the opponent's next spell, trap or artifact as it is played; units are never countered.

**Heroes.** Each hero has one ability, its own starting health, and three signature cards themed on it. A signature card follows the same deck rules as any other card: its color must match the deck's hero, two copies at most.

**Two colors.** A hero or a card can have a second color. A two-color hero's deck may hold cards of either color. A two-color card needs a hero that has both of its colors.

**Lands.** A deck brings one land. The plain one does nothing. A color's land, from its turn on, has a chance each turn to do something instead of giving that turn's new mana, until mana is full.

**Triggers.** Some units do something by themselves while in play: after you play a spell or another unit, after you draw a card, or at the start or end of your turn.

**Upgrades.** Lasting bonuses for one unit. You pick one of three.

**Legendary.** One copy in a deck.

**Hero abilities.** One of three kinds. A passive is always on. An opening happens once, after both opening hands are settled and before the first turn. A power is used by tapping the hero's ability on your turn: it costs mana, may take a target, and can be used once a turn (or once a game). A power is not a card, so it can't be countered and doesn't count as a card played.

**Cost changes.** A card can cost less than its printed number: a hero passive can make every second spell or artifact of a turn cheaper, and some cards make the next card you play this turn cheaper. The hand shows the real cost. A trap always keeps its cost, because it holds that mana while it is set.

**Draft.** Pick one of three random cards in your hero's colors to add to your hand. The card says what it may offer (a spell, or a card up to a cost). The opponent sees that you drafted, not what.

**Transform.** The unit becomes a different unit and loses everything it had. Its Finale and the new unit's Debut don't happen. Some units transform others as you play them: Wildheart Matriarch turns small units you play into random Beasts.

**Other effects.** Breaking artifacts, sweeps that hit both sides, copying a unit, taking control of an enemy unit, Attack triggers (each time the unit attacks), fight (two units deal damage to each other outside combat), sacrifice (destroy your own unit for a payoff), raise (return the strongest unit from your graveyard), destroy with a condition (attack at most or at least a number), and drain (damage the enemy hero and heal yours).

## Colors

Each color has a plan, mechanics it owns, mechanics it shares with one other color, and mechanics it never gets. The reasons are in [docs/design.md](docs/design.md); the table itself is `src/game/colors.ts`, and a test fails any card that breaks it, costs more than its color's units may, or is over the stat budget for its cost.

## Where the rules come from

The combat loop, traps, artifacts, keywords and hero passives follow what fan guides say about Magic Spellslingers. One thing is our own reading: traps holding their mana every turn (the guides only say the mana is "reserved"). Not built: damage split at random, cards that level up, missions, and traps that spring when the opponent targets your unit. Card and hero names and designs are original.
