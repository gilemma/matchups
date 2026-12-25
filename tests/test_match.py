import tempfile
import unittest
from pathlib import Path

from core import onitama
from core.bot import Bot
from core.match import play_game, play_series, replay_text

RANDOM_BOT = Path(__file__).resolve().parent.parent / "bots" / "random_bot"

BOT = """
import json, sys, time
for line in sys.stdin:
    message = json.loads(line)
    if message["type"] == "start":
        print('{"type": "ready"}')
    elif message["type"] == "turn":
        legal = message["legal_moves"]
        %s
"""


class Matches(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.random_bot = self.open(RANDOM_BOT)

    def open(self, folder):
        bot = Bot(folder)
        self.addCleanup(bot.close)
        return bot

    def write_bot(self, code):
        folder = Path(self.folder.name) / f"bot{len(list(Path(self.folder.name).iterdir()))}"
        folder.mkdir()
        (folder / "bot.py").write_text(code)
        return self.open(folder)

    def assert_forfeit(self, code, reason, time_limit=5.0):
        bad = self.write_bot(code)
        record = play_game(onitama, {"red": bad, "blue": self.random_bot}, 1, time_limit)
        self.assertEqual(record.winner, "blue")
        self.assertIn(reason, record.reason)

    def test_illegal_move_loses(self):
        self.assert_forfeit(
            BOT % """print('{"move": {"card": "ox", "from": "a1", "to": "e5"}}')""",
            "illegal move")

    def test_debug_print_loses_with_a_hint(self):
        self.assert_forfeit(BOT % "print('thinking')", "sys.stderr")

    def test_reply_without_move_loses(self):
        self.assert_forfeit(BOT % "print('{}')", "without a move")

    def test_slow_bot_loses(self):
        self.assert_forfeit(BOT % "time.sleep(60)", "took longer than 0.3", 0.3)

    def test_crash_loses(self):
        self.assert_forfeit(BOT % "sys.exit()", "stopped running")

    def test_bot_that_does_not_start_loses(self):
        self.assert_forfeit("", "stopped running")

    def test_late_answer_does_not_reach_the_next_game(self):
        slow_once = self.write_bot(BOT % (
            "time.sleep(0 if __import__('os').path.exists('x') else "
            "open('x', 'w').close() or 2); print(json.dumps({'move': legal[0]}))"))
        bots = {"red": slow_once, "blue": self.random_bot}
        self.assertIn("took longer", play_game(onitama, bots, 1, 0.5).reason)
        second = play_game(onitama, bots, 1, 5)
        self.assertIn(second.reason, ("captured the master", "reached the temple"))

    def test_move_limit_is_a_draw(self):
        bots = {"red": self.random_bot, "blue": self.open(RANDOM_BOT)}
        record = play_game(onitama, bots, 1, max_moves=1)
        self.assertIsNone(record.winner)
        self.assertIn("no winner", record.reason)

    def test_series_swaps_seats_on_the_same_deal(self):
        rival = self.open(RANDOM_BOT)
        rival.name = "rival"
        games = [r for r, _ in play_series(onitama, self.random_bot, rival, 4, "s")]
        self.assertEqual([r.bots["red"] for r in games],
                         ["random_bot", "rival", "random_bot", "rival"])
        self.assertEqual(games[0].states[0], games[1].states[0])
        self.assertNotEqual(games[0].states[0], games[2].states[0])
        text = replay_text(games[0])
        self.assertIn(f"\n{len(games[0].moves)}. ", text)


if __name__ == "__main__":
    unittest.main()
