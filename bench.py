"""Test a bot: check that it behaves, then play it against your other bots.

    python bench.py my_bot
"""

import argparse
import random
import sys
from datetime import datetime

from core import onitama
from core.bot import BotError
from core.match import play_series, replay_text, start_message
from play import ROOT, open_bot


MAX_BROKEN = 3  # give up on an opponent after this many games lost by broken rules


def check(game, bot, time_limit):
    """Try positions that seldom come up in play. Returns a list of problems."""
    problems = []
    for name, state in game.rare_positions().items():
        try:
            bot.start_game(start_message(game, game.to_move(state), time_limit))
            bot.choose(state, game.legal_moves(state), time_limit)
        except BotError as error:
            problems.append(f"When {name}, the bot {error}")
    return problems


def verdict(won, lost):
    """Whether the gap is too big to be luck (about 95% sure)."""
    if abs(won - lost) <= 2 * (won + lost) ** 0.5:
        return "too close to call"
    return "stronger" if won > lost else "weaker"


def loss_reason(record, seat):
    """Why the bot in this seat lost, with bot names in place of seats."""
    if seat in record.failed:
        return f"{record.bots[seat]} {record.reason.removeprefix(seat + ' ')}"
    return f"{record.bots[record.winner]} {record.reason}"


def loss_lines(losses):
    """Summarise (reason, moves, file) losses: one line per reason, commonest first."""
    groups = {}
    for reason, moves, file in losses:
        groups.setdefault(reason, []).append((moves, file))
    return [f"{len(games)} x {reason}. Quickest: {min(games)[1]} ({min(games)[0]} moves)"
            for reason, games in sorted(groups.items(), key=lambda g: -len(g[1]))]


def play_opponent(game, bot, rival, args, seed, folder):
    """Play one opponent, save the lost games and print a summary."""
    won = lost = drawn = 0
    slowest = 0.0
    losses = []  # (reason, moves, file)
    broke = rival_broke = 0  # games in which each broke the bot rules
    series = play_series(game, bot, rival, args.games, seed, args.time)
    for number, (record, winner) in enumerate(series, 1):
        print(f"\r{rival.name}: game {number} of {args.games}", end="", flush=True)
        seat = next(s for s, name in record.bots.items() if name == bot.name)
        slowest = max([slowest] + [t for player, _, t in record.moves if player == seat])
        rival_broke += any(s != seat for s in record.failed)
        won += winner is bot
        lost += winner is rival
        drawn += winner is None
        if winner is rival or seat in record.failed:
            folder.mkdir(parents=True, exist_ok=True)
            file = folder / f"loss_to_{rival.name}_{number:04}.txt"
            file.write_text(replay_text(record), encoding="utf-8")
            losses.append((loss_reason(record, seat), len(record.moves), file.name))
            broke += seat in record.failed
        if broke == MAX_BROKEN:
            break

    print(f"\r{rival.name}: won {won}, lost {lost}, drawn {drawn}. "
          f"Verdict: {verdict(won, lost)}. Slowest move {slowest:.2f}s.")
    if losses:
        print("  Why it lost:")
        print("\n".join(f"    {line}" for line in loss_lines(losses)))
    if broke:
        print(f"  PROBLEM: {bot.name} broke the rules in {broke} games.")
        if broke == MAX_BROKEN:
            print("  Stopped early. Fix this before testing further.")
    if rival_broke:
        print(f"  Note: {rival.name} broke the rules in {rival_broke} games.")
    return not broke


def main():
    parser = argparse.ArgumentParser(
        description="Check a bot, then play it against your other bots.")
    parser.add_argument("bot", help="name of a folder in bots/")
    parser.add_argument("--against", nargs="+", metavar="BOT",
                        help="only these opponents (default: every other bot)")
    parser.add_argument("--games", type=int, default=100, help="games per opponent")
    parser.add_argument("--time", type=float, default=5.0, help="seconds per move")
    parser.add_argument("--seed", help="repeat the same card deals")
    parser.add_argument("--check-only", action="store_true", help="skip the matches")
    args = parser.parse_args()

    bot = open_bot(args.bot)
    names = args.against or sorted(
        f.parent.name for f in (ROOT / "bots").glob("*/bot.py")
        if f.parent.name != bot.name)
    if bot.name in names:
        sys.exit("A bot can't be its own opponent here. Use play.py for that.")
    rivals = [open_bot(name) for name in names]
    seed = args.seed or str(random.randrange(10**6))
    stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
    folder = ROOT / "replays" / f"{stamp}_bench_{bot.name}"

    good = True
    try:
        problems = check(onitama, bot, args.time)
        if problems:
            print("Rare positions: PROBLEM")
            print("\n".join(f"  {problem}" for problem in problems))
            good = False
        else:
            print("Rare positions: ok")
        if not args.check_only:
            for rival in rivals:
                good &= play_opponent(onitama, bot, rival, args, seed, folder)
                rival.close()
            print(f"\nSeed: {seed}")
            if folder.exists():
                print(f"Lost games: {folder}")
    except KeyboardInterrupt:
        print("\nStopped.")
        good = False
    finally:
        for each in [bot, *rivals]:
            each.close()
    sys.exit(0 if good else 1)


if __name__ == "__main__":
    main()
