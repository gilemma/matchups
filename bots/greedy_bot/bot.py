"""Looks one move ahead for itself and one for the enemy.

Wins at once if it can, avoids moves that let the enemy win next turn, and
otherwise tries to come out ahead on students.
"""

import json
import random
import sys

from core import onitama


def score(state, move):
    me = state["to_move"]
    enemy = onitama.other(me)
    after = onitama.apply_move(state, move)
    if onitama.result(after):
        return 100
    worst = 100
    for reply in onitama.legal_moves(after):
        end = onitama.apply_move(after, reply)
        if onitama.result(end):
            return -100
        pieces = end["pieces"]
        worst = min(worst, len(pieces[me]["students"]) - len(pieces[enemy]["students"]))
    return worst


def choose_move(state, legal_moves):
    scores = [score(state, move) for move in legal_moves]
    best = max(scores)
    return random.choice([m for m, s in zip(legal_moves, scores) if s == best])


for line in sys.stdin:
    message = json.loads(line)
    if message["type"] == "start":
        print(json.dumps({"type": "ready"}))
    elif message["type"] == "turn":
        move = choose_move(message["state"], message["legal_moves"])
        print(json.dumps({"move": move}))
