"""Runs one bot inside its sealed box. The referee talks to it in lines of JSON.

The first line holds the bot's script. Each later line holds a position, and is
answered with a move. Nothing in here is trusted: the referee checks every answer.
"""

import json
import os
import sys
import types

answers = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(os.open(os.devnull, os.O_WRONLY), 1)  # a bot that prints can't confuse the referee
sys.path.insert(0, "/ladder")


def say(message):
    answers.write(json.dumps(message) + "\n")
    answers.flush()


def explain(error):
    return f"{type(error).__name__}: {error}"[:200]


try:
    script = json.loads(sys.stdin.readline())["script"]
    module = types.ModuleType("bot")
    exec(compile(script, "<bot>", "exec"), module.__dict__)
    choose_move = module.choose_move
    say({"ready": True})
except BaseException as error:
    say({"error": explain(error)})
    sys.exit()

for line in sys.stdin:
    asked = json.loads(line)
    try:
        answer = choose_move(asked["state"], asked["legal_moves"])
        if isinstance(answer, (tuple, list)) and len(answer) == 2:
            answer = answer[0]  # the reason stays in the box
        reply = {"move": answer}
        json.dumps(reply)
    except BaseException as error:
        reply = {"error": explain(error)}
    say(reply)
