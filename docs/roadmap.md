# Roadmap

Open work only. Each item is sized for one session: start it with "Do SFX-1 from docs/roadmap.md" in a fresh conversation. When it's done, delete it from here and record any changed rules in [design.md](design.md) or the README; `git log` keeps the history.

## Sound

- [ ] **SFX-1. Sound effects for card plays, hits and packs.** The game is silent, so a big hit and a small one feel the same, and opening a rare card has no moment. No music in this session.
  - **Read:** design.md → Feedback; `src/ui/motion.ts`, `showAction` and `settle` in `src/ui/fx.ts`, `shopTap` in `src/ui/profile.ts`.
  - **Cards:** picked up, put back, dealt from the deck, a unit landing (heavier for a costly one), a spell cast, an artifact placed, a trap set, the opponent's card turned over.
  - **Fights:** a unit struck, a hero struck, a unit dying, healing, a trap springing. Small hits and big hits differ by pitch and weight, not by a separate file for every number.
  - **Packs:** the pack tearing open, a card turning over, and a longer flourish for a rare, an epic and a legendary.
  - **Match:** your turn starting, winning, losing.
  - **How:** one `src/ui/sound.ts` with a `play(name)`, using Web Audio. Which file each sound uses goes in `content/sounds.json`, as `content/art.json` does for pictures. Nothing in `src/game/`. Sounds are timed to the motion they belong to (a hit at `HIT_AT`, a landing when the card arrives), not to the tap.
  - **Rules it must keep:**
    - The opponent setting a trap makes no sound: it's a secret, and a sound would give it away.
    - Sound only repeats what the screen already shows, so the game plays the same on mute.
    - Several things happening at once play as one or two sounds, never a pile (a sweep that kills six units).
  - **On a phone:** a browser allows sound only after the first tap, so unlock it there, and again when the player comes back to the game. It shouldn't stop the player's own music. Load the files after the first screen is drawn, and keep them small (aim for under 200 KB in all).
  - **Settings:** a sound switch, on by default, kept in the browser and left out of the backup code. If the sounds need a credit, it goes beside the picture credits.
  - **Done when:** each sound above plays once at the right moment in a real match and a pack opening, the switch silences all of it, and a test covers the opponent's trap staying silent.

**Questions for the user (sound):**
- **Where do the sounds come from?** Recorded sounds with a free license (CC0, no credit needed; Claude's default, checking the license of each file), or sounds made in code? Recorded ones suit cards and paper far better. Made ones cost no download but tend to sound like an old arcade game.
- **What character?** Claude's default is physical: paper, wood and dull thuds, with a little sparkle kept for rare cards and magic. The other way is bright and arcade-like.
- **Should the phone's silent switch mute the game?** Claude's default is yes, as most phone games do.
- **On or off the first time?** Claude's default is on.
- **Music later?** Not planned here. It would need its own switch and a much larger download.

**Suggestions (Claude's, none agreed yet):**
- **A sound for each color** when its spells land (fire, leaves, water, a bell, a low hum). It teaches the colors by ear and is the cheapest way to make spells feel different. Best done inside SFX-1 if the user likes it.
- **A landing sound of its own for each legendary card.** There are few of them, so it's little work for a lot of character. After SFX-1.
- **Hits that rise in pitch** when several units strike in one attack, so a wide attack builds up. The units strike together now, so they would have to go one after another, which makes fights slower: try it in play first.
- **A short vibration with big hits and rare cards** where the phone allows it. iPhone browsers don't offer it to web pages, so it would mostly wait for an installed app.
- **A quiet tick when a dragged card reaches a place it can be played**, so the player feels it without looking under their finger.
