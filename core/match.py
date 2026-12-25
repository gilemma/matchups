"""Plays games between bots and writes replays.

This file knows nothing about any particular game. It uses only the functions
listed at the top of core/onitama.py.
"""

import random
from dataclasses import dataclass, field

from .bot import BotError


@dataclass
class GameRecord:
    game: object
    bots: dict                                  # seat -> bot name
    states: list                                # one more than moves
    moves: list = field(default_factory=list)   # (player, move, seconds)
    winner: str = None                          # a seat, or None for a draw
    reason: str = ""
    failed: list = field(default_factory=list)  # seats that broke the bot rules


def play_game(game, bots, seed, time_limit=5.0, max_moves=300):
    """Play one game. `bots` maps each seat, such as "red", to a Bot."""
    state = game.new_game(random.Random(seed))
    record = GameRecord(game, {seat: bot.name for seat, bot in bots.items()}, [state])
    record.winner, record.reason = _play(game, bots, record, time_limit, max_moves)
    for bot in bots.values():
        bot.end_game({"winner": record.winner, "reason": record.reason})
    return record


def start_message(game, seat, time_limit):
    return {"game": game.NAME, "you": seat, "time_limit": time_limit,
            "info": game.info()}


def _play(game, bots, record, time_limit, max_moves):
    failed = {}
    for seat, bot in bots.items():
        try:
            bot.start_game(start_message(game, seat, time_limit))
        except BotError as error:
            failed[seat] = str(error)
    if failed:
        record.failed = list(failed)
        working = [seat for seat in bots if seat not in failed]
        reason = "; ".join(f"{seat} {why}" for seat, why in failed.items())
        return (working[0] if len(working) == 1 else None), reason

    while True:
        state = record.states[-1]
        result = game.result(state)
        if result:
            return result
        if len(record.moves) >= max_moves:
            return None, f"no winner after {max_moves} moves"
        player = game.to_move(state)
        try:
            move, seconds = bots[player].choose(
                state, game.legal_moves(state), time_limit)
        except BotError as error:
            record.failed = [player]
            return next(seat for seat in bots if seat != player), f"{player} {error}"
        record.moves.append((player, move, seconds))
        record.states.append(game.apply_move(state, move))


def play_series(game, bot_a, bot_b, games, seed, time_limit=5.0, max_moves=300):
    """Yield (record, winning bot or None) for each game.

    Each deal is played twice with the seats swapped, so neither bot gains from
    lucky cards.
    """
    first, second = game.PLAYERS
    for number in range(games):
        pair = (bot_a, bot_b) if number % 2 == 0 else (bot_b, bot_a)
        bots = {first: pair[0], second: pair[1]}
        record = play_game(game, bots, f"{seed}-{number // 2}", time_limit, max_moves)
        yield record, bots.get(record.winner)


def replay_text(record):
    """The whole game as text: every move and the board after it."""
    game = record.game
    names = ", ".join(f"{seat} = {name}" for seat, name in record.bots.items())
    outcome = f"{record.winner} wins" if record.winner else "draw"
    lines = [f"{game.NAME}: {names}",
             f"Result: {outcome} ({record.reason}) after {len(record.moves)} moves",
             "", "Start", game.render(record.states[0])]
    for number, (player, move, seconds) in enumerate(record.moves, 1):
        text = game.move_text(record.states[number - 1], move)
        lines += ["", f"{number}. {player} {text}  [{seconds:.2f}s]",
                  game.render(record.states[number])]
    return "\n".join(lines) + "\n"
