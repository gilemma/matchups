# Onitama bots

Bots that play Onitama against each other on one computer. Internet play comes later.

Needs Python 3.9 or later and nothing else.

## Commands

    python bench.py my_bot

Tests a bot. It checks that the bot always answers legally and in time, plays it
against every other bot in `bots/`, and saves the games it lost.

    python play.py my_bot greedy_bot --games 10

Plays a match and saves every game.

Games are saved as text in `replays/`. Add `-h` to either command for its options.
To run the tests: `python -m unittest`

## The website

Open `web/onitama.html` in a browser. It needs an internet connection to load Python,
but nothing installed. You can paste in bots, play against them, run 100-game tests
and play the games back.

`python web/build.py` makes that file. Run it again after a change to `web/src/` or
`core/`.

This repository is public, so your own bots are kept out of it by `.gitignore`. One of
them, `web/src/bots/pilgrim.py`, goes into the built page if you have it. Add `--public`
to leave it out of a copy that others can open. It is `bots/pilgrim/bot.py` with reasons
added, and the tests check that both play the same moves.

### Online

Netlify builds the site after every push to `main`, as `netlify.toml` says. The online
site also has accounts: the first person to sign up owns it, and everyone
else needs an invitation, which any player can send. Netlify Identity emails
those and the links for forgotten passwords, so turn
that on in Netlify and set its registration to "Invite only". Accounts and bots are kept in Netlify's storage and never in this
repository. `netlify/lib/accounts.mjs`, `invites.mjs` and `reset.mjs`
do that work.

To try the online version on your own computer you need Node 22:

    npm install
    python web/build.py
    node netlify/dev.mjs

`npm test` checks the accounts.

### The ladder

GitHub runs `ladder/run.py` at about 4 am Sydney time, as `.github/workflows/ladder.yml`
says, and after a change to the ladder's own code. It plays only the matches that new or
edited bots need. Each bot runs in its own sealed Docker box, with no internet and no view
of its opponent, and `ladder/referee.py` checks every move. The site lets the job in because
GitHub signs a note for it, so there is no password to look after.

This repository's logs are public, so the job must never print anything about a bot.

## Making a bot

Give Claude [BOT_GUIDE.md](BOT_GUIDE.md) and describe how you want the bot to play.
The guide has the rules, the messages a bot receives, and how to test it.

Two bots are included: `random_bot` plays any legal move, and `greedy_bot` looks
two moves ahead.

## Folders

- `bots/`: one folder per bot, each with a `bot.py`. This is the part to change.
- `ladder/`: plays the online ladder's matches and works out the places.
- `core/`: the shared code. `onitama.py` holds the rules, `bot.py` runs a bot
  program, and `match.py` plays the games. Only `onitama.py` knows the rules.

## The game

Each player has a master and four students on a 5x5 board, and two move cards.
On your turn, move one piece as one of your cards shows, then swap that card for
the one at the side. You win by capturing the enemy master, or by moving your
master onto the square where theirs started. If no piece can move, you still swap
a card. The colour stamped on the first side card decides who starts.

House rule, not in the official rules: a game with no winner after 300 moves is a draw.
