"""Checks the ladder. The tests of sealed boxes need Docker, and are skipped without it."""

import json
import shutil
import subprocess
import sys
import unittest

from ladder import ranking, referee, run

FIRST = "def choose_move(state, legal):\n    return legal[0], 'because'\n"
DOCKER = shutil.which("docker") and subprocess.run(
    ["docker", "image", "inspect", referee.IMAGE], capture_output=True).returncode == 0


def score(won, lost, drawn=0):
    return {"won": won, "lost": lost, "drawn": drawn}


def bot(name, by, code=None):
    return {"id": name, "by": by, "ver": f"v{name}", "code": code or name}


class RankingTest(unittest.TestCase):
    def test_own_bots_do_not_count_against_each_other(self):
        bots = [bot("a1", "a"), bot("a2", "a"), bot("b1", "b")]
        # a1 only just loses to a2, by the same player, and that must not matter.
        results = {("a1", "a2"): score(49, 51), ("a1", "b1"): score(80, 20), ("a2", "b1"): score(60, 40)}
        self.assertEqual(ranking.champion(bots, results), (bots[0], "b1"))

    def test_closest_match_decides(self):
        bots = [bot("a", "a"), bot("b", "b"), bot("c", "c")]
        results = {("a", "b"): score(55, 45), ("a", "c"): score(55, 45), ("b", "c"): score(99, 1)}
        self.assertEqual(ranking.champion(bots, results)[0]["id"], "a")

    def test_one_player_is_not_a_ladder(self):
        self.assertIsNone(ranking.champion([bot("a1", "a"), bot("a2", "a")], {}))

    def test_three_places_and_one_for_each_style(self):
        bots = [bot("top", "b")] + [bot(f"a{i}", "a") for i in range(5)]
        results = {("top", f"a{i}"): score(50 + i, 50 - i) for i in range(5)}
        picks = {f"a{i}": [i] * 10 for i in range(5)}
        picks["a1"] = picks["a0"]
        picks["top"] = picks["a0"]  # another player's bot may share a style
        listed, notes = ranking.places(bots, results, picks, bots[0])
        self.assertEqual(listed, ["top", "a0", "a2", "a3"])
        self.assertEqual(notes, {"a1": {"same": "a0"}, "a4": {"full": True}})


class UpdateTest(unittest.TestCase):
    def update(self, bots, saved, strength):
        played, last = [], []

        def play(a, b, games):
            played.append({a, b})
            if "bad" in (a, b):
                return {"out": ["It broke." if x == "bad" else None for x in (a, b)]}
            return score(500 + strength[a] - strength[b], 500 - strength[a] + strength[b])

        ladder = run.update(bots, saved, lambda s, l: last.append(json.loads(json.dumps(s))),
                            play, lambda code: [strength[code]] * 9)
        return ladder, played, last[-1]

    def test_only_new_matches_are_played(self):
        strength = {"p": 30, "q": 10, "r": 20, "bad": 0, "q2": 90}
        bots = [bot("p", "ann"), bot("q", "bo"), bot("r", "ann"), bot("bad", "cy")]
        ladder, played, saved = self.update(bots, {}, strength)
        self.assertEqual([r["id"] for r in ladder["rows"]], ["p", "r", "q"])
        self.assertEqual(ladder["rows"][0]["against"], "q")
        self.assertEqual(ladder["rows"][2]["won"], 480)
        self.assertEqual(ladder["notes"], {"bad": {"problem": "It broke."}})
        ladder, played, saved = self.update(bots, saved, strength)
        self.assertEqual(played, [])
        bots[1] = {**bots[1], "ver": "vq2", "code": "q2"}
        ladder, played, saved = self.update(bots, saved, strength)
        self.assertEqual([r["id"] for r in ladder["rows"]][0], "q")
        self.assertTrue(all("q2" in pair for pair in played))
        self.assertFalse(any("vq" in k.split("-") for k in saved["results"]))


class RefereeTest(unittest.TestCase):
    """The same conversation, in a plain program instead of a sealed box."""

    def setUp(self):
        code = f"import sys; sys.path.insert(0, {str(referee.ROOT)!r}); exec(open({str(referee.ROOT / 'ladder/sealed.py')!r}).read())"
        referee.SealedBot.open_box = staticmethod(lambda name: [sys.executable, "-u", "-c", code])
        self.addCleanup(setattr, referee.SealedBot, "open_box", staticmethod(referee.box))

    def reason(self, script):
        return referee.play_match(script, FIRST, 20)["out"][0]

    def test_fair_match(self):
        self.assertEqual(sum(referee.play_match(FIRST, FIRST, 6).values()), 6)

    def test_bad_bots_are_thrown_out_and_explained(self):
        for script, expected in [
                ("x = 1", "couldn't start"),
                ("def choose_move(s, l):\n    return l[99]", "crashed (IndexError"),
                ("def choose_move(s, l):\n    return {'card': 'ox'}", "isn't a legal move"),
                ("import os\ndef choose_move(s, l):\n    os._exit(0)", "stopped running"),
                ("def choose_move(s, l):\n    while True: pass", "took longer than a second"),
                ("import time\ndef choose_move(s, l):\n    time.sleep(.05)\n    return l[0]", "too slow")]:
            with self.subTest(expected):
                self.assertIn(expected, self.reason(script))

    def test_a_flood_of_answers_is_stopped(self):
        flood = ("import gc, io\nout = next(o for o in gc.get_objects() if isinstance(o, io.TextIOWrapper) and o.name not in ('<stdin>', '<stderr>', '<stdout>'))\n"
                 "def choose_move(s, l):\n    while True: out.write('{}\\n' * 1000)\n")
        self.assertTrue(self.reason(flood))


@unittest.skipUnless(DOCKER, "needs Docker and " + referee.IMAGE)
class SealTest(unittest.TestCase):
    def inside(self, lines):
        """Run some code in the box, and get back what it found through a crash message."""
        script = "def choose_move(s, l):\n" + "".join(f"    {x}\n" for x in lines)
        return referee.play_match(script, FIRST, 20)["out"][0]

    def test_no_internet_secrets_or_writing(self):
        found = self.inside([
            "import os, socket, glob", "seen = []",
            "try: socket.create_connection(('1.1.1.1', 443), .3); seen.append('NET')", "except OSError: pass",
            "try: open('/ladder/x', 'w'); seen.append('WRITE')", "except OSError: pass",
            "try: open('/tmp/x', 'w'); seen.append('TMP')", "except OSError: pass",
            "seen += [k for k in os.environ if 'TOKEN' in k or 'GITHUB' in k]",
            "seen.append(os.getuid())", "seen += [f for f in glob.glob('/ladder/**', recursive=True) if 'run.py' in f or 'bots' in f]",
            "raise Exception(f'found {seen}')"])
        self.assertIn("found [65534]", found)

    def test_memory_hog_is_stopped(self):
        self.assertIn("stopped running", self.inside(["x = b'1' * 600_000_000", "return l[0]"]))

    def test_nothing_is_left_running(self):
        self.inside(["while True: pass"])
        left = subprocess.run(["docker", "ps", "-aq", "--filter", "name=bot-"], capture_output=True, text=True).stdout
        self.assertEqual(left, "")


if __name__ == "__main__":
    unittest.main()
