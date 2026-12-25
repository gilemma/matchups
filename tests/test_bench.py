import tempfile
import unittest
from pathlib import Path

import bench
from core import onitama
from core.bot import Bot
from core.match import GameRecord

BOTS = Path(__file__).resolve().parent.parent / "bots"

# Assumes that every move has a "from" square, so it fails when none can move.
CARELESS_BOT = """
import json, sys
for line in sys.stdin:
    message = json.loads(line)
    if message["type"] == "start":
        print('{"type": "ready"}')
    elif message["type"] == "turn":
        moves = [m for m in message["legal_moves"] if m["from"]]
        print(json.dumps({"move": moves[0] if moves else "help"}))
"""


class Bench(unittest.TestCase):
    def open(self, folder):
        bot = Bot(folder)
        self.addCleanup(bot.close)
        return bot

    def test_included_bots_pass_the_check(self):
        for name in ("random_bot", "greedy_bot"):
            self.assertEqual(bench.check(onitama, self.open(BOTS / name), 5), [])

    def test_check_finds_a_careless_bot(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "bot.py").write_text(CARELESS_BOT)
            bot = self.open(folder)
            problems = bench.check(onitama, bot, 5)
            bot.close()
        self.assertEqual(len(problems), 2)
        self.assertIn("no legal move, the bot sent an illegal move", problems[0])

    def test_loss_reasons(self):
        bots = {"red": "fox", "blue": "owl"}
        beaten = GameRecord(onitama, bots, [], winner="blue",
                            reason="captured the master")
        late = GameRecord(onitama, bots, [], winner="blue", failed=["red"],
                          reason="red took longer than 5 seconds")
        self.assertEqual(bench.loss_reason(beaten, "red"), "owl captured the master")
        self.assertEqual(bench.loss_reason(late, "red"), "fox took longer than 5 seconds")

    def test_losses_are_grouped_by_reason(self):
        lines = bench.loss_lines([("late", 3, "a"), ("caught", 9, "b"), ("caught", 7, "c")])
        self.assertEqual(lines, ["2 x caught. Quickest: c (7 moves)",
                                 "1 x late. Quickest: a (3 moves)"])

    def test_verdict(self):
        self.assertEqual(bench.verdict(55, 45), "too close to call")
        self.assertEqual(bench.verdict(70, 30), "stronger")
        self.assertEqual(bench.verdict(30, 70), "weaker")
        self.assertEqual(bench.verdict(0, 0), "too close to call")


if __name__ == "__main__":
    unittest.main()
