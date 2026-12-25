# Writing an Onitama bot

This guide is for Claude, or anyone else, writing a bot for this project. The
person will tell you how they want the bot to play.

## Ground rules

- Make one folder, `bots/<name>/`, with a `bot.py` in it. Change nothing outside it.
  To start, copy `bots/random_bot/bot.py`. Keep old versions as separate folders
  (`fox_v1`, `fox_v2`) so that a new one can be tested against them.
- The bot decides moves by itself, using only the messages it receives. It must not
  read other bots' folders or interfere with their programs.
- Use Python 3.9 or later and prefer the standard library. Ask before adding a package.
- Don't edit `core/`. It is shared with the other player, and changes there would
  make test results meaningless.

## The game

The board is 5x5. Files are `a` to `e` and ranks are `1` to `5`. Red starts on rank 1
and moves up. Blue starts on rank 5 and moves down. Each side has a master, on the
c file, and four students.

Each player holds two move cards, and a fifth lies at the side. All five are visible,
and nothing is random after the deal. On your turn:

1. Move one piece by one step shown on one of your two cards. Pieces jump over others.
   You can't land on your own piece. Landing on an enemy piece captures it.
2. The card you used goes to the side, and you take the card that was there. So the
   enemy gets the card you used after their next move.

You win by capturing the enemy master, or by moving your own master onto the enemy
temple, the square where their master started (`c5` for red, `c1` for blue). A student
on the temple does not win.

If you have no legal move, you must still swap one of your cards.
A game with no winner after 300 moves is a draw.

## Messages

The bot is a program that reads one JSON message per line from standard input and
prints one JSON reply per line. `random_bot` shows the whole loop.

**`start`**: a new game begins. Reply `{"type": "ready"}` within 30 seconds. Do slow
loading before this reply. One program plays many games, so clear anything remembered
from the last game here.

```json
{"type": "start", "game": "onitama", "you": "red", "time_limit": 5.0, "info": {...}}
```

`info` has every card's steps and the temple squares.

**`turn`**: choose a move. Reply `{"move": ...}` with one entry of `legal_moves`, unchanged.

```json
{"type": "turn",
 "state": {
   "to_move": "red",
   "pieces": {"red":  {"master": "c1", "students": ["a1", "b1", "d1", "e1"]},
              "blue": {"master": "c5", "students": ["a5", "b5", "d5", "e5"]}},
   "cards": {"red": ["ox", "boar"], "blue": ["crab", "eel"], "side": "horse"}},
 "legal_moves": [{"card": "ox", "from": "a1", "to": "a2"}, ...]}
```

`to_move` is always your own colour. The state is complete, so no history is needed.
When you can only swap a card, `from` and `to` are `null`.

**`end`**: the game is over. It has `winner` (`null` for a draw) and `reason`. Don't reply.

A bot loses the game at once if it:

- takes longer than `time_limit` seconds over a move. Stop at about half of it, because
  the clock also counts the time taken to pass messages.
- replies with something other than a legal move.
- crashes.
- prints anything else before its reply. Debug text must go to `sys.stderr`:
  `print("thinking", file=sys.stderr)`

## Looking ahead

A bot can use the real rules instead of writing its own:

```python
from core import onitama

onitama.legal_moves(state)       # list of moves; empty only when the game is over
onitama.apply_move(state, move)  # the new state; the old one is unchanged
onitama.result(state)            # None, or (winner, reason)
onitama.other("red")             # "blue"
onitama.CARDS["tiger"]           # (stamp colour, [(right, forward), ...])
```

This import works when the bot is run by `bench.py` or `play.py`. `bots/greedy_bot`
is a short example. These functions favour clarity over speed. A bot that searches
deeply may want its own faster version inside its folder. If so, compare its moves with
`onitama.legal_moves` over many random positions before trusting it.

Deeper search is the usual way to get stronger: search one move deeper at a time
until time runs short, then play the best move found so far.

## Testing

Run these from the project folder, not the bot's folder.

    python bench.py <name> --games 10

This checks the bot in rare positions, plays it against every other bot, and saves
each lost game as text in `replays/`. Fix every line marked PROBLEM first.

    python bench.py <name> --against greedy_bot --games 100 --seed 1

- "Too close to call" means the difference could be luck. Play more games before
  saying that one version is better than another.
- The same `--seed` deals the same cards again, which makes versions easier to compare.
- `--time 1` gives quicker tests for a bot that uses all its time, if the bot reads
  `time_limit` from the `start` message. Always do so instead of assuming 5 seconds.
- "Why it lost" counts the losses by reason, such as its master being captured or a
  move taking too long. Work on the commonest reason first.
- Read the quickest loss listed for it, find the move that lost the game, and work out
  why the bot chose it.

When you finish, tell the person how the bot decides, its results against each
opponent, and its slowest move.
