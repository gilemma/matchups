"""The rules of Onitama (base game). Nothing outside this file knows them.

The match code only uses these names, so another game could replace this file:
    NAME, PLAYERS, info(), new_game(rng), to_move(state), legal_moves(state),
    apply_move(state, move), result(state), move_text(state, move), render(state),
    rare_positions()

States and moves are plain JSON data, because bots receive them as they are.

Squares are named like chess squares: files a-e, ranks 1-5. Red starts on rank 1
and moves up; blue starts on rank 5 and moves down.

State:
    {"to_move": "red",
     "pieces": {"red":  {"master": "c1", "students": ["a1", "b1", "d1", "e1"]},
                "blue": {"master": "c5", "students": ["a5", "b5", "d5", "e5"]}},
     "cards": {"red": ["ox", "boar"], "blue": ["crab", "eel"], "side": "tiger"}}
    A captured master is None.

Move:
    {"card": "tiger", "from": "c1", "to": "c3"}
    With no legal move, a player still swaps a card: "from" and "to" are None.
"""

NAME = "onitama"
PLAYERS = ("red", "blue")
TEMPLES = {"red": "c1", "blue": "c5"}
FILES = "abcde"

# Card: (stamp colour, steps). A step is (right, forward) as its player sees it.
# The stamp on the side card decides who starts.
CARDS = {
    "tiger":    ("blue", [(0, 2), (0, -1)]),
    "dragon":   ("red",  [(-2, 1), (2, 1), (-1, -1), (1, -1)]),
    "frog":     ("red",  [(-2, 0), (-1, 1), (1, -1)]),
    "rabbit":   ("blue", [(2, 0), (1, 1), (-1, -1)]),
    "crab":     ("blue", [(-2, 0), (2, 0), (0, 1)]),
    "elephant": ("red",  [(-1, 0), (1, 0), (-1, 1), (1, 1)]),
    "goose":    ("blue", [(-1, 0), (1, 0), (-1, 1), (1, -1)]),
    "rooster":  ("red",  [(-1, 0), (1, 0), (1, 1), (-1, -1)]),
    "monkey":   ("blue", [(-1, 1), (1, 1), (-1, -1), (1, -1)]),
    "mantis":   ("red",  [(-1, 1), (1, 1), (0, -1)]),
    "horse":    ("red",  [(-1, 0), (0, 1), (0, -1)]),
    "ox":       ("blue", [(1, 0), (0, 1), (0, -1)]),
    "crane":    ("blue", [(0, 1), (-1, -1), (1, -1)]),
    "boar":     ("red",  [(-1, 0), (1, 0), (0, 1)]),
    "eel":      ("blue", [(1, 0), (-1, 1), (-1, -1)]),
    "cobra":    ("red",  [(-1, 0), (1, 1), (1, -1)]),
}


def other(player):
    return "blue" if player == "red" else "red"


def info():
    """Fixed facts a bot needs in order to look ahead."""
    return {"cards": {name: [list(step) for step in steps]
                      for name, (_, steps) in CARDS.items()},
            "temples": dict(TEMPLES)}


def new_game(rng):
    """Deal two cards each and one to the side."""
    deal = rng.sample(sorted(CARDS), 5)
    return {
        "to_move": CARDS[deal[4]][0],
        "pieces": {
            "red": {"master": "c1", "students": ["a1", "b1", "d1", "e1"]},
            "blue": {"master": "c5", "students": ["a5", "b5", "d5", "e5"]},
        },
        "cards": {"red": deal[0:2], "blue": deal[2:4], "side": deal[4]},
    }


def to_move(state):
    return state["to_move"]


def _squares(side):
    return [side["master"]] * (side["master"] is not None) + side["students"]


def _step(square, step, player):
    """The square that a step leads to, or None if it is off the board."""
    sign = 1 if player == "red" else -1
    x = FILES.index(square[0]) + sign * step[0]
    y = int(square[1]) + sign * step[1]
    return FILES[x] + str(y) if 0 <= x < 5 and 1 <= y <= 5 else None


def legal_moves(state):
    """Every legal move. Empty only when the game is over."""
    if result(state):
        return []
    player = state["to_move"]
    own = _squares(state["pieces"][player])
    hand = state["cards"][player]
    moves = []
    for card in hand:
        for start in own:
            for step in CARDS[card][1]:
                end = _step(start, step, player)
                if end and end not in own:
                    moves.append({"card": card, "from": start, "to": end})
    # No piece can move: the player must still swap one of their cards.
    return moves or [{"card": card, "from": None, "to": None} for card in hand]


def apply_move(state, move):
    """The state after a legal move. The given state is left unchanged."""
    player = state["to_move"]
    enemy = other(player)
    start, end = move["from"], move["to"]
    pieces = {p: {"master": s["master"], "students": list(s["students"])}
              for p, s in state["pieces"].items()}
    if start is not None:
        mine, theirs = pieces[player], pieces[enemy]
        if mine["master"] == start:
            mine["master"] = end
        else:
            mine["students"][mine["students"].index(start)] = end
        if theirs["master"] == end:
            theirs["master"] = None
        elif end in theirs["students"]:
            theirs["students"].remove(end)
    cards = state["cards"]
    return {
        "to_move": enemy,
        "pieces": pieces,
        "cards": {
            player: [cards["side"] if c == move["card"] else c for c in cards[player]],
            enemy: list(cards[enemy]),
            "side": move["card"],
        },
    }


def result(state):
    """None while the game goes on, otherwise (winner, reason)."""
    for player in PLAYERS:
        enemy = other(player)
        if state["pieces"][enemy]["master"] is None:
            return player, "captured the master"
        if state["pieces"][player]["master"] == TEMPLES[enemy]:
            return player, "reached the temple"
    return None


def move_text(state, move):
    """One line for a replay, given the state before the move."""
    if move["from"] is None:
        return f"no legal move, swaps {move['card']}"
    player = state["to_move"]
    piece = "master" if state["pieces"][player]["master"] == move["from"] else "student"
    text = f"{move['card']}: {piece} {move['from']} to {move['to']}"
    enemy = state["pieces"][other(player)]
    if move["to"] == enemy["master"]:
        text += ", takes master"
    elif move["to"] in enemy["students"]:
        text += ", takes student"
    return text


def render(state):
    """The board as text. Capitals are masters."""
    symbols = {}
    for player, letter in (("red", "r"), ("blue", "b")):
        side = state["pieces"][player]
        symbols.update({square: letter for square in side["students"]})
        if side["master"]:
            symbols[side["master"]] = letter.upper()
    cards = state["cards"]
    notes = {5: f"blue: {', '.join(cards['blue'])}",
             3: f"side: {cards['side']}",
             1: f"red:  {', '.join(cards['red'])}"}
    lines = []
    for rank in range(5, 0, -1):
        row = " ".join(symbols.get(f + str(rank), ".") for f in FILES)
        lines.append(f"  {rank}  {row}   {notes.get(rank, '')}".rstrip())
    return "\n".join(lines + ["     a b c d e"])


def rare_positions():
    """Legal positions that seldom come up in play, for checking bots."""
    def position(player, red, blue, red_cards, blue_cards):
        return {"to_move": player,
                "pieces": {"red": {"master": red[0], "students": red[1:]},
                           "blue": {"master": blue[0], "students": blue[1:]}},
                "cards": {"red": red_cards, "blue": blue_cards, "side": "eel"}}

    stuck, free = ["tiger", "horse"], ["ox", "boar"]
    return {
        "red has no legal move": position(
            "red", ["a1", "a2", "a3", "a4", "a5"], ["c5"], stuck, free),
        "blue has no legal move": position(
            "blue", ["c1"], ["e5", "e4", "e3", "e2", "e1"], free, stuck),
        "only the masters are left": position("red", ["c2"], ["b4"], stuck, free),
    }
