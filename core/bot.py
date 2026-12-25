"""Runs a bot as a separate program and talks to it in lines of JSON.

This file knows nothing about any particular game.
"""

import json
import os
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path

START_LIMIT = 30  # seconds to load and say "ready"
ROOT = Path(__file__).resolve().parent.parent


class BotError(Exception):
    """The bot broke the rules of the conversation, and loses the game."""


class Bot:
    """A bot folder containing bot.py. The program starts when it is first needed."""

    def __init__(self, folder):
        self.folder = Path(folder).resolve()
        self.name = self.folder.name
        if not (self.folder / "bot.py").is_file():
            raise FileNotFoundError(f"No bot.py in {self.folder}")
        self._process = None
        self._lines = None

    def start_game(self, message):
        """Tell the bot about a new game and wait until it is ready."""
        if self._process is None:
            self._launch()
        reply = self._ask({"type": "start", **message}, START_LIMIT)
        if reply.get("type") != "ready":
            self._fail(f"answered the start message with {_short(reply)}, not ready")

    def choose(self, state, legal_moves, time_limit):
        """Ask for a move. Returns (move, seconds taken)."""
        began = time.perf_counter()
        reply = self._ask(
            {"type": "turn", "state": state, "legal_moves": legal_moves}, time_limit)
        seconds = time.perf_counter() - began
        if "move" not in reply:
            self._fail(f"sent a reply without a move: {_short(reply)}")
        if reply["move"] not in legal_moves:
            self._fail(f"sent an illegal move: {_short(reply['move'])}")
        return reply["move"], seconds

    def end_game(self, message):
        """Tell the bot how the game ended. No answer is expected."""
        if self._process is not None:
            try:
                self._send({"type": "end", **message})
            except BotError:
                pass  # The game is already decided. A new program starts next time.

    def close(self):
        if self._process is None:
            return
        process, self._process = self._process, None
        process.kill()
        process.wait()
        try:
            process.stdin.close()
        except OSError:
            pass

    def _launch(self):
        # -u sends each printed line at once, so a bot can't hang by not flushing.
        # Error output goes to the terminal, where the bot's author can see it.
        # PYTHONPATH lets a bot use the rules: from core import onitama
        paths = [str(ROOT), os.environ.get("PYTHONPATH")]
        env = {**os.environ, "PYTHONPATH": os.pathsep.join(filter(None, paths))}
        self._process = subprocess.Popen(
            [sys.executable, "-u", "bot.py"], cwd=self.folder, env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            encoding="utf-8", errors="replace")
        self._lines = queue.Queue()
        threading.Thread(target=_read_lines, daemon=True,
                         args=(self._process.stdout, self._lines)).start()

    def _send(self, message):
        try:
            self._process.stdin.write(json.dumps(message) + "\n")
            self._process.stdin.flush()
        except OSError:
            self._fail("stopped running")

    def _ask(self, message, limit):
        while not self._lines.empty():  # Ignore anything printed between turns.
            if self._lines.get() is None:
                self._fail("stopped running")
        self._send(message)
        try:
            line = self._lines.get(timeout=limit)
        except queue.Empty:
            self._fail(f"took longer than {limit:g} seconds")
        if line is None:
            self._fail("stopped running")
        try:
            reply = json.loads(line)
        except ValueError:
            reply = None
        if not isinstance(reply, dict):
            self._fail(f"printed something that is not a reply: {_short(line.strip())} "
                       "(print debug text to sys.stderr)")
        return reply

    def _fail(self, reason):
        """Stop the program, so that a late answer can't reach the next game."""
        self.close()
        raise BotError(reason)


def _read_lines(stream, lines):
    with stream:
        for line in stream:
            lines.put(line)
    lines.put(None)


def _short(value):
    text = value if isinstance(value, str) else json.dumps(value)
    return text if len(text) <= 100 else text[:100] + "..."
