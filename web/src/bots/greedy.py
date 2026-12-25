"""Looks one move ahead for itself and one for the enemy.

Wins at once if it can, avoids moves that let the enemy win next turn, and
otherwise tries to come out ahead on students.
"""

import random

from core import onitama


def score(state, move):
    """How good a move is: 100 wins, -100 lets the enemy win, else the student lead."""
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
    ties = scores.count(best)
    move = random.choice([m for m, s in zip(legal_moves, scores) if s == best])

    if best == 100:
        why = "This wins the game."
    elif best == -100:
        why = "Every move lets you win next turn, so I pick any."
    else:
        lead = f"{best} ahead" if best > 0 else f"{-best} behind" if best else "level"
        why = f"Whatever you reply, I'm at worst {lead} on students."
    if ties > 1:
        why += f" {ties} moves scored the same, so I picked one at random."
    return move, why
