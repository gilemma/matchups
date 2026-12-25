"""Runs pasted bots inside the browser, using the shared rules and match code.

The page calls handle(name, json) and gets JSON back. It has one safeguard that this
file can't provide: if a bot never answers, the page stops Python and starts it again.
That is why beat() is called with the bot's name before any bot code runs.
"""

import ast
import copy
import io
import json
import sys
import time
import traceback
import types

from core import onitama as game
from core.bot import BotError
from core.match import play_series

MOVE_LIMIT = 1.0      # seconds for any one move
AVERAGE_LIMIT = 0.02  # seconds a move on average, for the ladder
MAX_BROKEN = 3        # stop a match after a bot breaks the rules this many times
PAGE_ONLY = {"js", "pyodide", "pyodide_js", "_pyodide", "_pyodide_core", "micropip", "arena"}

beat = lambda name: None      # the page replaces these two
progress = lambda text: None
sys.stdin = io.StringIO("")   # a bot written for bench.py finds no messages waiting


class LoadError(Exception):
    """The script can't be used at all."""


def problem(error):
    """What went wrong in a bot's own code, with the line it happened on."""
    text = f"{type(error).__name__}: {error}".strip().rstrip(":")
    if isinstance(error, SyntaxError):
        return f"has a mistake on line {error.lineno} ({error.msg})"
    lines = [f.lineno for f in traceback.extract_tb(error.__traceback__)
             if f.filename == "<bot>"]
    return f"crashed on line {lines[-1]} ({text})" if lines else f"crashed ({text})"


class WebBot:
    """A pasted script, with the same methods as core.bot.Bot."""

    def __init__(self, name, source):
        self.name = name
        self.reasons, self.times = [], []
        beat(name)
        try:
            tree = ast.parse(source, "<bot>")
            for node in ast.walk(tree):
                names = ([a.name for a in node.names] if isinstance(node, ast.Import)
                         else [node.module or ""] if isinstance(node, ast.ImportFrom) else [])
                for each in names:
                    if each.split(".")[0] in PAGE_ONLY:
                        raise LoadError(f"imports {each} on line {node.lineno}, "
                                        "which bots can't use")
            module = types.ModuleType("bot")
            exec(compile(tree, "<bot>", "exec"), module.__dict__)
        except LoadError:
            raise
        except ImportError as error:
            raise LoadError(f"needs something that isn't available here ({error})") from None
        except (Exception, SystemExit) as error:
            raise LoadError(problem(error)) from None
        self.function = getattr(module, "choose_move", None)
        if not callable(self.function):
            raise LoadError("has no function called choose_move")

    def start_game(self, message):
        self.reasons = []

    def end_game(self, message):
        pass

    def choose(self, state, legal_moves, time_limit):
        beat(self.name)
        began = time.perf_counter()
        try:
            answer = self.function(copy.deepcopy(state), copy.deepcopy(legal_moves))
        except (Exception, SystemExit) as error:
            raise BotError(problem(error)) from None
        seconds = time.perf_counter() - began
        self.times.append(seconds)
        pair = isinstance(answer, (tuple, list)) and len(answer) == 2
        move, reason = answer if pair else (answer, "")
        if move not in legal_moves:
            shown = repr(move)
            raise BotError("returned something that isn't a legal move: "
                           + (shown if len(shown) < 100 else shown[:100] + "..."))
        if seconds > time_limit:
            raise BotError(f"took {seconds:.1f} seconds over a move")
        self.reasons.append(str(reason or "")[:3000])
        return next(m for m in legal_moves if m == move), seconds


# --- What the page can ask for ---------------------------------------------------

def view(state):
    """Everything the board needs to show for the player whose turn it is."""
    legal, danger, threat = game.legal_moves(state), [], None
    for move in legal:
        after = game.apply_move(state, move)
        danger.append(not game.result(after) and any(
            reply["from"] and (reply["to"] == move["to"]
                               or game.result(game.apply_move(after, reply)))
            for reply in game.legal_moves(after)))
    if legal:
        passed = {**state, "to_move": game.other(state["to_move"])}
        threat = next((m for m in game.legal_moves(passed)
                       if m["from"] and game.result(game.apply_move(passed, m))), None)
    return {"legal": legal, "danger": danger, "threat": threat, "result": game.result(state)}


def do_facts():
    """The card steps and stamps, for drawing."""
    return {"cards": game.CARDS, "temples": game.TEMPLES}


def do_deal(starter=None):
    import random
    while True:
        state = game.new_game(random)
        if starter in (None, state["to_move"]):
            return state


def do_follow(deal, moves):
    """Every state of a game, and what the player to move can do now."""
    states = [deal]
    for move in moves:
        if move not in game.legal_moves(states[-1]):
            raise ValueError("The saved game doesn't fit the rules")
        states.append(game.apply_move(states[-1], move))
    return {"states": states, **view(states[-1])}


def do_choose(name, source, state):
    bot = WebBot(name, source)
    move, seconds = bot.choose(state, game.legal_moves(state), MOVE_LIMIT)
    return {"move": move, "reason": bot.reasons[-1], "seconds": seconds}


def do_check(name, source, rivals):
    """Try a script on odd positions and a few games. Returns its problems."""
    try:
        bot = WebBot(name, source)
    except LoadError as error:
        return {"problems": [f"The script {error}."]}
    problems = []
    for title, state in game.rare_positions().items():
        try:
            bot.choose(state, game.legal_moves(state), MOVE_LIMIT)
        except BotError as error:
            problems.append(f"When {title}, the bot {error}.")
    for rival, code in rivals:
        for record, _ in play_series(game, bot, WebBot(rival, code), 6, "check", MOVE_LIMIT):
            seat = next(s for s, n in record.bots.items() if n == name)
            if seat in record.failed:
                problems.append(f"After {len(record.moves)} moves of a game, the bot "
                                f"{record.reason.removeprefix(seat + ' ')}.")
    times = bot.times or [0]
    return {"problems": list(dict.fromkeys(problems))[:5],
            "average": sum(times) / len(times), "slowest": max(times),
            "slow": sum(times) / len(times) > AVERAGE_LIMIT,
            "gives_reasons": any(bot.reasons)}


def do_match(a, b, games, seed):
    """Play two [name, source] bots, reporting each game as it ends."""
    first, second = WebBot(*a), WebBot(*b)
    won = lost = drawn = 0
    broken = {first: 0, second: 0}
    for record, winner in play_series(game, first, second, games, seed, MOVE_LIMIT):
        # The first bot is red in even games: see play_series.
        seats = {"red": first, "blue": second}
        if (won + lost + drawn) % 2:
            seats = {"red": second, "blue": first}
        seat = "red" if seats["red"] is first else "blue"
        won, lost, drawn = won + (winner is first), lost + (winner is second), \
            drawn + (winner is None)
        waiting = {s: iter(bot.reasons) for s, bot in seats.items()}
        for s in record.failed:
            broken[seats[s]] += 1
        progress(json.dumps({
            "seat": seat, "deal": record.states[0], "winner": record.winner,
            "reason": record.reason, "failed": record.failed,
            "moves": [m for _, m, _ in record.moves],
            "reasons": [next(waiting[p], "") for p, _, _ in record.moves]}))
        if max(broken.values()) >= MAX_BROKEN:
            break
    return {"won": won, "lost": lost, "drawn": drawn,
            "stopped": max(broken.values()) >= MAX_BROKEN}


def handle(name, arguments):
    """Answer the page. Problems the player can fix come back as {"error": ...}."""
    try:
        return json.dumps({"ok": globals()["do_" + name](**json.loads(arguments))})
    except LoadError as error:
        return json.dumps({"error": f"The script {error}."})
    except BotError as error:
        return json.dumps({"error": f"The bot {error}."})
