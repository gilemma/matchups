"""Checks the part of the website that runs bots. Run with: python -m unittest"""

import importlib.util
import json
import random
import sys
import unittest
from pathlib import Path

from core import onitama

ROOT = Path(__file__).resolve().parent.parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    stdin = sys.stdin
    spec.loader.exec_module(module)
    sys.stdin = stdin  # arena.py empties it for the browser
    return module


arena = load("web_arena", "web/src/arena.py")
GREEDY = (ROOT / "web/src/bots/greedy.py").read_text(encoding="utf-8")


def ask(what, **arguments):
    return json.loads(arena.handle(what, json.dumps(arguments)))


class WebTest(unittest.TestCase):
    @unittest.skipUnless((ROOT / "web/src/bots/pilgrim.py").exists(), "a private bot")
    def test_website_pilgrim_plays_the_same_moves(self):
        original = load("pilgrim_original", "bots/pilgrim/bot.py")
        website = load("pilgrim_website", "web/src/bots/pilgrim.py")
        for number in range(60):
            state = onitama.new_game(random.Random(number))
            for turn in range(40):
                legal = onitama.legal_moves(state)
                if not legal:
                    break
                random.seed(turn)
                move = original.choose_move(state, legal)
                random.seed(turn)
                self.assertEqual(website.choose_move(state, legal)[0], move)
                state = onitama.apply_move(state, move)

    def test_bad_scripts_are_explained(self):
        for source, expected in [
                ("def choose_move(a b): pass", "mistake on line 1"),
                ("x = 1", "no function called choose_move"),
                ("import js", "can't use"),
                ("def choose_move(s, l):\n    return l[99]", "crashed on line 2"),
                ("def choose_move(s, l):\n    return 5", "isn't a legal move")]:
            answer = ask("check", name="x", source=source, rivals=[])
            self.assertIn(expected, answer["ok"]["problems"][0])

    def test_match_reports_every_game(self):
        games = []
        arena.progress = lambda text: games.append(json.loads(text))
        total = ask("match", a=["a", GREEDY], b=["b", GREEDY], games=6, seed="1")["ok"]
        self.assertEqual(total["won"] + total["lost"] + total["drawn"], len(games))
        self.assertEqual(len(games), 6)
        self.assertEqual(sum(g["winner"] == g["seat"] for g in games), total["won"])
        for g in games:
            self.assertEqual(len(g["moves"]), len(g["reasons"]))
            self.assertTrue(all(g["reasons"]))
            states = ask("follow", deal=g["deal"], moves=g["moves"])["ok"]
            # A draw after 300 moves has no result in the rules themselves.
            self.assertEqual((states["result"] or [None])[0], g["winner"])


if __name__ == "__main__":
    unittest.main()
