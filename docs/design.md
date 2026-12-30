# Design rules

What each color is for, and the rules a card has to pass before it goes in. The table of which color may use which mechanic lives in `src/game/colors.ts`, and `npm test` holds every card to it. This file gives the reasons. Change the reason here and the table there together.

## Why colors have limits

A color is interesting because of what it can't do. If every color can draw, remove and heal, the five decks play the same and the only difference is numbers. So each mechanic belongs to one color, or two at most, and a color's weakness is the list of things it never gets. Balance problems are fixed inside a color's own mechanics, never by lending it another color's answer.

## The five colors

### Red: speed
- **Plan:** win by round 8 with cheap units and damage to the hero. It loses the long game on purpose.
- **Owns:** Haste, damage spells and effects (to units and to the hero), a burst of mana for one turn.
- **Shares:** Trample (with green), Sneak (with black), discarding its own units as a cost (with black), breaking artifacts (with green), attack-only buffs to itself or its team.
- **Never:** card draw, healing, Armor, Ward, Flying, Reach, stun, bounce, removal that isn't damage, units above its cost cap.
- **Weakness:** it runs out of cards, and one big blocker stops its small units unless it has the damage to clear it.

### Green: size
- **Plan:** block and build mana early, then land units larger than anything else and trample through.
- **Owns:** extra mana, Reach, fights, lasting buffs to one unit, units that grow, small units that evolve into larger ones.
- **Shares:** Trample (with red), Armor (with white), buffs before a fight (with white), upgrades (with white), breaking artifacts (with red).
- **Never:** Flying, damage spells, counters, stun, bounce, Haste, Sneak, card draw (one card finds a unit, and `sapwell-druid`), Ward (`thirsting-oak` aside), healing (Sylvie's passive aside).
- **Weakness:** its only removal is its own units fighting, so it has no answer to something it can't out-size or reach, and it is slow.

### Blue: control
- **Plan:** stop the opponent's units from mattering, stay ahead on cards, win late in the air.
- **Owns:** counters, stun, bounce, mill, card draw, Ward, lowering attack, Can't Attack and Can't Block, drafting a card, transforming an enemy unit into something harmless, copying a unit.
- **Shares:** Flying (with white).
- **Never:** damage of any kind, destroying units, healing, Haste, Trample, buffs to its own units.
- **Weakness:** it never kills anything. Everything it does is temporary or leaves a body in play (a transformed unit still blocks), so it loses to a board it can't keep neutral.

### White: numbers
- **Plan:** fill the board with small units, keep them alive, and attack together.
- **Owns:** summoned tokens, buffs and keywords for the whole team, healing the hero, bringing a dead unit back, destroying a large unit.
- **Shares:** Flying (with blue), Armor (with green), buffs before a fight (with green), attack-only team buffs (with red), upgrades (with green), sweeps that hit both sides (with black).
- **Never:** card draw, damage spells, extra mana, Haste, Trample, Sneak, mill, counters.
- **Weakness:** its units are small one at a time, and it can't refill its hand.

### Black: death as a resource
- **Plan:** trade units freely because their deaths pay, and drain the opponent while doing it.
- **Owns:** sacrifice, Relentless, drain, the graveyard, shrinking a unit's attack and health together, destroying a small unit (and, on one card, any unit), taking control of a small unit.
- **Shares:** Sneak (with red), tokens (with white, only from a Finale), card draw that a death or a discard pays for, discarding its own units as a cost (with red), sweeps that hit both sides (with white). A discarded unit goes to the graveyard, so a discard also sets up a raise.
- **Never:** healing except through drain, Armor, Ward, Reach, Flying, extra mana, stun, counters, team buffs.
- **Weakness:** its units are weak for their cost and its cards need each other, so a hand with payoffs and nothing to sacrifice does nothing.

## Rules for a card

- **Color:** it uses only mechanics its color is allowed. Debut, Attack and Finale are open to every color, but what they do must be legal for the color.
- **Stats:** a unit's attack plus health stays within the budget for its cost (`statBudget`). A keyword or an effect is paid for out of that budget, so a unit with text is smaller than a plain one.
- **No card is simply worse than another its decks could hold.** Each needs a reason to be picked, so two units of one cost differ in what they do or in how their attack and health are split. A hero's own card may beat a common one. A test compares every pair.
- **Cost cap:** each color has a highest unit cost (`MAX_UNIT_COST`). The order (red lowest, green highest) is the order the colors want the match to end in.
- **Finale and sacrifice effects never take a target**, because nobody is choosing at that moment.
- **Removal is conditional, with one exception in black.** An answer leaves some kind of unit it can't answer. Black's `cold-verdict` destroys any unit, since destroying is black's trade and Ward, counters and what a unit does when it arrives or dies already blunt it. It costs more than a conditional answer and stays the only card of its kind.
- **Counters stop cards, never units.** A unit can always be played.
- **One artifact a deck, and traps in every color**, but only blue's traps counter.
- **A draft is a choice, so it happens only where the player can stop to make one:** as the main effect of a card, an artifact or a power, in their own main phase. It is never on a Finale, an Attack, a sacrifice or an opening. A card that drafts is never offered by a draft, so drafts don't chain.
- **A unit that helps others gives something that lasts, once, when it is played.** There are no standing bonuses that vanish with the unit: on a phone, stats that change because of another card are hard to follow.
- **A transformed unit is a new unit.** It keeps nothing, and neither the old Finale nor the new Debut happens, so a transform is worth what the new body is worth.
- **A random result is picked from the hero's own colors**, so a random card never hands a color something it isn't allowed.
- **A unit has a kind only when a card cares about it, or when it is a hero's signature unit** and the kind helps say who that hero is.
- **A trigger ("After you…") is what a deck is built around.** It never takes a target or drafts, because it happens in the middle of something else, and a draw trigger never draws.
- **A countered card triggers nothing.** It never happened.
- **An answer to artifacts comes on a unit**, so it is never a dead card against a deck without them.
- **A sweep hits both sides and spares something.** It is the way back for a player who is behind, so it must cost the player who is ahead more.
- **A legendary card is held to one copy**, because what it does can take over a match and two would make every match about it. `abyss-lord` is one because two copies raise each other without end. When a card becomes legendary, a second copy already owned turns into shards.
- **Tokens are not cards:** they are never in a deck and never go to the graveyard.

## Rules for a deck

- 30 cards, at most 2 copies of a card (one of a legendary), all in the hero's colors.
- New cards are a last resort. Tune numbers first, swap a card second, add a mechanic last.

## Rules for the systems

- **Combat is attacker declares, defender blocks.** The defender's choice is the main decision in the game, so effects that take it away (Sneak, Flying, stun, Can't Block) are strong and priced that way.
- **Hidden information is only traps.** A set trap looks like a card in hand and unspent mana. Nothing else is secret, and the AI is held to the same rule.
- **A hero's ability rewards its color's own plan** and does little for another color's.
- **Mana grows by one a turn with no land cards**, so a hand is never dead for lack of mana. Only green adds to it.

## Heroes
- **A hero is a passive, a starting health and three signature cards.** The signature cards are where a hero differs from another hero of the same color, so they lean on the hero's passive more than the color's shared cards do.
- **Signature cards obey the color and deck rules** like any other card. They are not locked to their hero: another hero of the same color may use them, so a signature card must be good with its own hero's passive without being useless away from it.
- **Starting health is a balance lever for the hero, not the color.** A hero whose plan is slow gets more of it, so the cards themselves don't have to be bent out of their color to survive.
- **Cost changes belong to blue.** They last one turn at most and never touch a trap, whose held mana has to stay the number on the card. A hero passive that counts cards counts them within a turn, so the turn is the unit a player plans around.
- **A hero has one ability, of one kind: a passive, an opening or a power.** The kind is part of how the hero plays: a passive shapes every turn, an opening shapes the first few, and a power gives the player something to do with spare mana. Whatever the kind, its effect has to be one the hero's color is allowed.
- **Ophelia (`ophelia`) is paid for returning units, not given the return.** A power that raised one every turn did a rare card's work for less, over and over. The bonus grows each time the same unit comes back, so the deck has to supply both the deaths and the returns. Relentless counts as a return. A bonus for the rest of the game stays with the card in the graveyard and in the hand, and only a transform ends it. `bone-goliath`, one of that hero's signature cards, doubles only when it leaves the graveyard, after the hero's bonus, and loses the doubling when it dies, so returning it again and again adds up without running away.
- **Beatrice's signature cards reward attacking every turn**, as her passive does: `cinderkin` burns the hero each time it attacks, `warlords-banner` makes one attack count, and `starburst-shot` clears small blockers while still hitting the hero.
- **Sylvie (`sylvie`) heals a little for each mana gained beyond the turn's own.** It is green's only healing, and it pays only for doing what green does anyway, so it buys time for the large units without making green a color that heals. Mana that is already full pays nothing.
- **Sylvie's signature cards make extra mana worth more than the turn it saves:** one gains it, `sapwell-druid` draws for it, and `thirsting-oak` turns whatever mana there is into size. The druid's draw and the oak's Ward are exceptions to green's color rule, listed in `COLOR_EXCEPTIONS`. The draw has to be earned with a card that gains mana, so green still can't refill its hand from nothing, and Ward is there because one cheap answer would otherwise cost the player a whole turn's mana.
- **Rosalind (`rosalind`) keeps one upgrade at a time.** The kept upgrade goes to the next unit played from the hand, before its Debut; summoned tokens and returned units leave it alone, so it is never spent by accident. With only one kept, saving it for a better unit costs the uses of the power in between. It lies open by the portrait, so the opponent can plan for it.
- **`beastcall-arrow` is green's one way to draw, and it only finds a unit.** It is Rosalind's signature card: green looks for something to grow, while drawing any card stays blue's. The upgrade waits on the card in the hand, hidden from the opponent until the unit is played, and stacks with one her power has kept.
- **Rosalind's signature cards are the upgrade deck:** one finds a unit to upgrade, one (`ardensong`) upgrades what is already in play, and one (`packsworn`) grows with every upgrade. An upgrade counts once, when it lands: on a unit in play, on a card in the hand, or when a kept one is given out. Playing a unit that was upgraded in the hand doesn't count again.
- **A power is not a card.** It can't be countered and doesn't count toward anything that counts cards, so it stays reliable and never feeds another hero's ability.

## Lands
- **A deck brings one land, and every land is free to all.** It is a choice about how to play and not something to collect.
- **A land's effect replaces that turn's new mana and stops once mana is full.** The player gives up growth for it, so it is a trade and never a bonus on top.
- **A land starts working only once the middle of the game is reached.** Until then every turn gives its mana, because a turn of mana missed early costs far more than any land's effect gives back, and decks of large units feel it most.

## The opponent
- **A harder opponent thinks better; it never gets extra health, cards or mana, and never sees what a player couldn't.** Everything hidden is shuffled in the copy of the match it thinks with.
- **Easy makes mistakes on purpose**, in how it judges a play and by not blocking, so a new player wins by playing sensibly.
- **Hard brings stronger decks, held to the same rules as the player's.** They are the ready-made decks with their weakest cards swapped out, chosen by measured wins. The player's ready-made decks stay as they are, since they are also what a new player learns on.

## Feedback
- **Every change on the board is shown where it happens**, and a card the opponent plays is held up long enough to read. A trap being set shows nothing, since it is a secret.
- **Cards are handled like cards.** The player drags a card to play it, and what needs a target draws a line to it, so the card and the target's numbers are both in view. The opponent's card comes out of their hand and is turned over before it does anything.
- **Arrows show who attacks, and a line shows who blocks whom.** A letter on each unit had to be matched up by eye; a line is seen at once, and it is moved by dragging any part of it. A blocked attacker drops its arrows, so the arrows left are the damage still coming.
- **The battlefield holds units and nothing else**, and a unit shows its picture, attack, health and keyword marks. A status that stops it from attacking or blocking is written across it, because that changes the decision at once. Its name and rules are a tap away. A small screen has room for what a decision needs and not for what is only good to know.
- **A match is told one event at a time.** A banner is read first, then each fight is shown by itself, and numbers wait for their blow. Fast means few steps for the player, not quick animations: several things at once can't be followed. What the opponent did stays written in the middle until the player acts.
- **A tapped card is read where it lies**, enlarged, and the box between the two sides says only what its terms mean. The box leaves the hand and every unit's numbers in view, since those are what the player is comparing.
- **An effect is seen to travel from its cause to what it changes**, in the color of the card behind it, and the number changes when it arrives. A price is shown before what it pays for: the unit is torn apart and then its blood flies out, or the card is swallowed and then the new one is drawn. Otherwise the player sees numbers change and has to work out why.
- **What happens by itself says who did it.** A passive shows its picture and name over its hero before it acts, a land or a unit swells or sends its effect from where it stands. Nobody pressed anything, so without that the player can't tell a passive from a card.
- **A keyword shows when it matters, with the picture it is marked by.** Armor breaks as it takes the blow, Trample goes on to the hero, Ward lights up when something is aimed at its side. Seen at work, a mark is learned without reading its rule.
- **A turn's end is over before the next turn is announced.** What the end set off belongs to the player whose turn it was.
- **How a unit goes tells why it went.** One beaten in a fight or by damage breaks; one given up withers; one sent back to a hand is only lifted away.
- **Feedback never blocks a tap**, and it keeps to fades when the device asks for less motion.

## Playing friends
- **The server runs the match and tells each player only what they may see.** If the hand were sent and only hidden on the screen, anyone could read it. This is how online poker does it.
- **Friend matches pay nothing.** Two friends could otherwise lose to each other for gold all day.
- **The clock covers a turn, not each card**, so nobody can stall by playing slowly. It starts once the player has been shown what the opponent did, and a blocker gets their own time. There is no clock against the computer, since nobody is waiting.
- **Running out of time ends the turn, not the match.** A lost connection is then no worse than a few missed turns.
- **A trap being set isn't announced to anyone.** What the server doesn't mention can't be noticed.
- **Everyone signs in before playing.** Progress made without an account would have to be thrown away or merged on signing in, and merging would let people add up the free starting cards.
- **One player's matches against the computer are recorded, to judge the balance by a person's play.** The computer misplays some decks, so its win rates alone would have us fix decks that are fine in better hands. Only the player named on the server is recorded; nobody else's matches leave their device. A match given up counts as lost, since leaving out the bad ones would flatter the deck.
- **Accounts are a name and a password, without an email.** Less to fill in and nothing private to keep; the price is that a lost password is lost.

## Two colors
- **A two-color hero plays both colors' cards; a two-color card needs both colors in the hero.** The hero is the wider thing and the card the narrower one, so a two-color card is a reason to play that pair and not a card every deck of either color picks up.
- **A two-color card may use what either color may, and must use something from each.** If one of its colors could make the card alone, it is a one-color card, and a test says so.
- **A two-color deck gives up its colors' first heroes.** It gets the cards of two colors but neither one-color hero's ability, which is what those colors' cards were tuned around. That is the price of covering one color's weakness with the other.

## Daily goals
- **Three a day, picked by the date**, at most one of them asking for a color. They nudge the player toward another deck without needing two decks in a day.
- **A goal counts finished matches only.** Conceding pays nothing and counts for nothing, or starting and leaving would be the fastest way to earn.
- **A missed day costs nothing.** There are no streaks.

## Owning cards
- **One hero of each color is free, with that color's simplest ability; the rest cost gold.** A new player can try every color before spending anything, and learns a color before its variations. Every other hero costs the same, and a new player starts with enough for one, so the first is picked for how they play and not for what they cost. Opponents use every hero, so a locked one is met before it is bought.
- **An unlocked hero's ready-made deck is always playable; card ownership limits only what the builder can use.** A new player has to be able to play, and earn, before owning anything, and the ready-made decks are also the opponents.
- **Every match pays, a loss included.** Gold buys most of a player's cards, so a losing streak must still move the collection forward.
- **Gold is earned by playing and nothing else.** There is no purchase of gold or packs with money.
- **A pack does not repeat a finished card while its rarity has another to find.** Rarity is rolled first and the card is drawn from the ones still missing copies, so a pack always adds to the collection until a rarity is complete. Only then does a card turn into shards.
- **Crafting is how a player gets the card they want.** Packs alone leave a deck to luck, and once the commons are complete most of a pack would be wasted. One kind of shard serves every color, so there is one number to follow.
- **Owned cards can't be broken down for shards.** Nobody destroys a card by mistake or takes a deck apart to pay for another.
- **A chest comes every few wins and never expires.** It gives the next few matches something to aim at. It has no timer, weekly reset or limit, since a missed day costs nothing, and a loss takes nothing away.
- **Chests pay shards as well as a card.** Shards from finished rarities alone come so late that a new player could craft nothing for a long time.
- **Every difficulty counts the same toward a chest.** Hard already pays more gold, and a flat count is easier to read.
- **Rarity is how hard a card is to find, not how strong it is.** The stat budget and color rules apply the same at every rarity.
- **The builder opens on what the player owns.** Unowned cards sit on their own tab, shown without controls, so the list being built from is never mixed with cards that can't be added.
- **A save from an older version is converted, never wiped.** The match in progress is the exception: it is one match, so one from another version is dropped.
- **A backup that isn't whole is refused**, so a bad paste can't replace a good save.
- **Saved decks and the profile carry a format version and drop what they can't trust** (a card that no longer exists, a hero that is gone, a count out of range) without guessing a replacement. A deck left short by that opens in the builder to be finished.

