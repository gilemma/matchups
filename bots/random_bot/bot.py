"""Plays a random legal move. Copy this folder to start a new bot."""

import json
import random
import sys


def choose_move(state, legal_moves):
    return random.choice(legal_moves)


for line in sys.stdin:
    message = json.loads(line)
    if message["type"] == "start":
        print(json.dumps({"type": "ready"}))
    elif message["type"] == "turn":
        move = choose_move(message["state"], message["legal_moves"])
        print(json.dumps({"move": move}))
