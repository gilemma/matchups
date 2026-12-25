"""Play local matches between two bots.

    python play.py random_bot random_bot --games 10
"""

import argparse
import random
import sys
from datetime import datetime
from pathlib import Path

from core import onitama
from core.bot import Bot
from core.match import play_series, replay_text

ROOT = Path(__file__).resolve().parent


def open_bot(name):
    try:
        return Bot(ROOT / "bots" / name)
    except FileNotFoundError as error:
        sys.exit(str(error))


def main():
    parser = argparse.ArgumentParser(description="Play local matches between two bots.")
    parser.add_argument("bot_a", help="name of a folder in bots/")
    parser.add_argument("bot_b", help="name of a folder in bots/ (may be the same)")
    parser.add_argument("--games", type=int, default=10)
    parser.add_argument("--time", type=float, default=5.0, help="seconds per move")
    parser.add_argument("--max-moves", type=int, default=300,
                        help="call a draw after this many moves")
    parser.add_argument("--seed", help="repeat the same card deals")
    args = parser.parse_args()

    bot_a, bot_b = open_bot(args.bot_a), open_bot(args.bot_b)
    if bot_a.name == bot_b.name:
        bot_a.name += " (1)"
        bot_b.name += " (2)"

    seed = args.seed or str(random.randrange(10**6))
    stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
    folder = ROOT / "replays" / f"{stamp}_{args.bot_a}_vs_{args.bot_b}"
    folder.mkdir(parents=True)

    wins = {bot_a: 0, bot_b: 0, None: 0}
    try:
        series = play_series(onitama, bot_a, bot_b, args.games, seed,
                             args.time, args.max_moves)
        for number, (record, winner) in enumerate(series, 1):
            wins[winner] += 1
            (folder / f"game_{number:04}.txt").write_text(
                replay_text(record), encoding="utf-8")
            outcome = f"{winner.name} wins as {record.winner}" if winner else "draw"
            print(f"Game {number}: {outcome}, {record.reason} "
                  f"({len(record.moves)} moves)")
    except KeyboardInterrupt:
        print("Stopped.")
    finally:
        bot_a.close()
        bot_b.close()

    print(f"\n{bot_a.name}: {wins[bot_a]}   {bot_b.name}: {wins[bot_b]}   "
          f"draws: {wins[None]}")
    print(f"Seed: {seed}\nReplays: {folder}")


if __name__ == "__main__":
    main()
