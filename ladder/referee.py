"""Plays bots against each other, each in its own sealed box.

A box has no internet, no passwords, no view of the other bot, and little memory. Its
only way out is one line of JSON at a time, which this file checks against the rules.
"""

import itertools
import json
import queue
import random
import subprocess
import threading
import time
from pathlib import Path

from core import onitama as game
from core.bot import BotError
from core.match import play_series

ROOT = Path(__file__).resolve().parent.parent
IMAGE = "python:3.13-slim"
START_LIMIT = 30      # seconds for a box to open and load the bot
MOVE_LIMIT = 1.0      # seconds for any one move
AVERAGE_LIMIT = 0.04  # twice what players are told, since the computer is shared and busy
MAX_BROKEN = 3        # broken games before a bot is out
MAX_LINE = 5000       # characters in one answer
numbers = itertools.count()


def box(name):
    """The command that opens a sealed box."""
    return ["docker", "run", "--rm", "-i", "--name", name, "--network", "none", "--read-only",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "65534:65534",
            "--memory", "256m", "--memory-swap", "256m", "--cpus", "1", "--pids-limit", "32",
            "--log-driver", "none",
            "-v", f"{ROOT / 'core'}:/ladder/core:ro",
            "-v", f"{ROOT / 'ladder' / 'sealed.py'}:/ladder/sealed.py:ro",
            IMAGE, "python", "-I", "-B", "-u", "/ladder/sealed.py"]


class SealedBot:
    """A script in a box, with the methods that core.match needs."""

    open_box = staticmethod(box)

    def __init__(self, name, script):
        self.name, self.script = name, script
        self.moves = self.seconds = 0
        self.process = None

    def start_game(self, message):
        if self.process is None:
            self._open()

    def end_game(self, message):
        pass

    def choose(self, state, legal_moves, time_limit):
        began = time.perf_counter()
        reply = self._ask({"state": state, "legal_moves": legal_moves}, time_limit)
        seconds = time.perf_counter() - began
        self.moves += 1
        self.seconds += seconds
        if "error" in reply:
            raise BotError(f"crashed ({str(reply['error'])[:200]})")
        if reply.get("move") not in legal_moves:
            self._fail("returned something that isn't a legal move")
        return next(m for m in legal_moves if m == reply["move"]), seconds

    def close(self):
        if self.process is None:
            return
        process, self.process = self.process, None
        process.kill()
        if self.open_box is box:  # killing the docker command alone leaves the box running
            subprocess.run(["docker", "rm", "-f", self.box_name],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        process.wait()
        for pipe in (process.stdin, process.stdout):
            try:
                pipe.close()
            except (OSError, ValueError):
                pass

    def _open(self):
        self.box_name = f"bot-{next(numbers)}"
        self.process = subprocess.Popen(self.open_box(self.box_name), stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        # A small queue, so that a bot pouring out text fills its own box and not our memory.
        self.lines = queue.Queue(maxsize=2)
        threading.Thread(target=_listen, args=(self.process.stdout, self.lines), daemon=True).start()
        reply = self._ask({"script": self.script}, START_LIMIT)
        if "ready" not in reply:
            self._fail(f"couldn't start ({str(reply.get('error', ''))[:200]})")

    def _ask(self, message, limit):
        if not self.lines.empty():
            self._fail("answered before it was asked")
        try:
            self.process.stdin.write(json.dumps(message).encode() + b"\n")
            self.process.stdin.flush()
            line = self.lines.get(timeout=limit)
        except queue.Empty:
            self._fail("took longer than a second" if limit == 1 else f"took longer than {limit:g} seconds")
        except OSError:
            line = None
        if line is None:
            self._fail("stopped running")
        try:
            reply = json.loads(line)
        except (ValueError, RecursionError):
            reply = None
        if not isinstance(reply, dict):
            self._fail("sent an answer that makes no sense")
        return reply

    def _fail(self, message):
        self.close()  # the next game gets a fresh box
        raise BotError(message)


def _listen(stream, lines):
    try:
        while line := stream.readline(MAX_LINE):
            lines.put(line, timeout=600)
    except (OSError, ValueError, queue.Full):
        return
    try:
        lines.put(None, timeout=600)
    except queue.Full:
        pass


def play_match(first, second, games):
    """Returns {"won", "lost", "drawn"} for the first script, or {"out": [reason, reason]}."""
    a, b = SealedBot("a", first), SealedBot("b", second)
    total = {"won": 0, "lost": 0, "drawn": 0}
    broken, out = {"a": 0, "b": 0}, [None, None]
    try:
        for record, winner in play_series(game, a, b, games, str(random.random()), MOVE_LIMIT):
            total["won" if winner is a else "lost" if winner is b else "drawn"] += 1
            for seat in record.failed:
                broken[record.bots[seat]] += 1
            for i, bot in enumerate((a, b)):
                if broken[bot.name] >= MAX_BROKEN:
                    seat = next((s for s in record.failed if record.bots[s] == bot.name), None)
                    why = record.reason.split(f"{seat} ", 1)[-1] if seat else "kept breaking the rules"
                    out[i] = f"It broke the rules in {MAX_BROKEN} games. The last time, it {why}."
                elif bot.moves >= 200 and bot.seconds / bot.moves > AVERAGE_LIMIT:
                    out[i] = f"It's too slow, at {bot.seconds / bot.moves:.2f} seconds a move."
            if any(out):
                return {"out": out}
        return total
    finally:
        a.close()
        b.close()


# ---- Style: bots that choose the same moves have the same style ---------------------------
def positions(count=300):
    """The same positions every time, from games of random moves."""
    rng, found = random.Random("style"), []
    while len(found) < count:
        state = game.new_game(rng)
        for turn in range(rng.randrange(1, 24)):
            state = game.apply_move(state, rng.choice(game.legal_moves(state)))
            if game.result(state):
                break
        if not game.result(state) and len(game.legal_moves(state)) > 3:
            found.append(state)
    return found


def picks(script):
    """The number of the move that the bot chooses in each position, or -1 if it can't."""
    bot, chosen = SealedBot("style", script), []
    try:
        for state in positions():
            legal = game.legal_moves(state)
            try:
                bot.start_game({})
                chosen.append(legal.index(bot.choose(state, legal, MOVE_LIMIT)[0]))
            except BotError:
                chosen.append(-1)
                if chosen.count(-1) >= MAX_BROKEN:
                    return []
        return chosen
    finally:
        bot.close()
