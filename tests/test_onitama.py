import random
import unittest

from core import onitama as game


def position(red, blue, red_cards, blue_cards, side, to_move="red"):
    """Each side is a list of squares, master first."""
    return {"to_move": to_move,
            "pieces": {"red": {"master": red[0], "students": red[1:]},
                       "blue": {"master": blue[0], "students": blue[1:]}},
            "cards": {"red": red_cards, "blue": blue_cards, "side": side}}


def targets(state, card):
    return {m["to"] for m in game.legal_moves(state) if m["card"] == card}


class Rules(unittest.TestCase):
    def test_deal(self):
        for seed in range(50):
            state = game.new_game(random.Random(seed))
            cards = state["cards"]
            self.assertEqual(len({*cards["red"], *cards["blue"], cards["side"]}), 5)
            self.assertEqual(state["to_move"], game.CARDS[cards["side"]][0])

    def test_sixteen_cards_eight_of_each_stamp(self):
        stamps = [stamp for stamp, _ in game.CARDS.values()]
        self.assertEqual((stamps.count("red"), stamps.count("blue")), (8, 8))

    def test_mirrored_cards(self):
        for a, b in (("frog", "rabbit"), ("goose", "rooster"),
                     ("horse", "ox"), ("eel", "cobra")):
            mirrored = {(-x, y) for x, y in game.CARDS[a][1]}
            self.assertEqual(mirrored, set(game.CARDS[b][1]))

    def test_cards_turn_round_for_blue(self):
        red = position(["c3"], ["a5"], ["frog", "tiger"], ["ox", "boar"], "crab")
        self.assertEqual(targets(red, "frog"), {"a3", "b4", "d2"})
        blue = position(["a1"], ["c3"], ["ox", "boar"], ["frog", "tiger"], "crab", "blue")
        self.assertEqual(targets(blue, "frog"), {"e3", "d2", "b4"})
        self.assertEqual(targets(blue, "tiger"), {"c1", "c4"})

    def test_own_pieces_and_edges_block(self):
        state = position(["a1", "a2"], ["c5"], ["ox", "boar"], ["crab", "eel"], "tiger")
        moves = [m for m in game.legal_moves(state)
                 if m["card"] == "ox" and m["from"] == "a1"]
        self.assertEqual([m["to"] for m in moves], ["b1"])

    def test_capture_and_card_swap(self):
        state = position(["c1", "c3"], ["c5", "c4"], ["ox", "boar"], ["crab", "eel"], "tiger")
        after = game.apply_move(state, {"card": "ox", "from": "c3", "to": "c4"})
        self.assertEqual(after["pieces"]["blue"]["students"], [])
        self.assertEqual(after["cards"],
                         {"red": ["tiger", "boar"], "blue": ["crab", "eel"], "side": "ox"})
        self.assertEqual(after["to_move"], "blue")
        self.assertEqual(state["pieces"]["blue"]["students"], ["c4"])

    def test_capturing_the_master_wins(self):
        state = position(["c1", "b4"], ["b5"], ["ox", "boar"], ["crab", "eel"], "tiger")
        after = game.apply_move(state, {"card": "ox", "from": "b4", "to": "b5"})
        self.assertEqual(game.result(after), ("red", "captured the master"))
        self.assertEqual(game.legal_moves(after), [])

    def test_only_a_master_wins_at_the_temple(self):
        state = position(["b4", "c4"], ["a5"], ["ox", "elephant"], ["crab", "eel"], "tiger")
        student = game.apply_move(state, {"card": "ox", "from": "c4", "to": "c5"})
        self.assertIsNone(game.result(student))
        master = game.apply_move(state, {"card": "elephant", "from": "b4", "to": "c5"})
        self.assertEqual(game.result(master), ("red", "reached the temple"))

    def test_blue_wins_at_reds_temple(self):
        state = position(["a1"], ["c2"], ["ox", "eel"], ["boar", "crab"], "tiger", "blue")
        after = game.apply_move(state, {"card": "boar", "from": "c2", "to": "c1"})
        self.assertEqual(game.result(after), ("blue", "reached the temple"))

    def test_no_legal_move_still_swaps_a_card(self):
        state = position(["a1", "a2", "a3", "a4", "a5"], ["c5"],
                         ["tiger", "horse"], ["ox", "boar"], "eel")
        self.assertEqual(game.legal_moves(state),
                         [{"card": "tiger", "from": None, "to": None},
                          {"card": "horse", "from": None, "to": None}])
        after = game.apply_move(state, game.legal_moves(state)[1])
        self.assertEqual(after["pieces"], state["pieces"])
        self.assertEqual(after["cards"],
                         {"red": ["tiger", "eel"], "blue": ["ox", "boar"], "side": "horse"})
        self.assertEqual(after["to_move"], "blue")


if __name__ == "__main__":
    unittest.main()
