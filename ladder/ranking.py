"""Works out the ladder from match results. No bot code runs here.

A bot is {"id", "by"}. results[(a, b)] is {"won", "lost", "drawn"} from a's side.
"""

SAME_STYLE = 0.6  # share of positions in which two bots choose the same move
PER_PLAYER = 3


def between(results, a, b):
    """The result from a's side, or None if they haven't played."""
    if (a, b) in results:
        return results[a, b]
    if (b, a) in results:
        r = results[b, a]
        return {"won": r["lost"], "lost": r["won"], "drawn": r["drawn"]}
    return None


def margin(r):
    return (r["won"] - r["lost"]) / (r["won"] + r["lost"] + r["drawn"])


def champion(bots, results):
    """The bot whose closest match against another player's bot was the best.

    Bots by the same player don't count against each other. Returns (bot, closest rival),
    or None if no two players have bots.
    """
    best = None
    for bot in bots:
        rivals = [(margin(between(results, bot["id"], r["id"])), r["id"])
                  for r in bots if r["by"] != bot["by"]]
        if rivals:
            worst = min(rivals)
            average = sum(m for m, _ in rivals) / len(rivals)
            if best is None or (worst[0], average) > best[0]:
                best = (worst[0], average), bot, worst[1]
    return best and (best[1], best[2])


def alike(a, b):
    return bool(a and b) and sum(x == y != -1 for x, y in zip(a, b)) / len(a) >= SAME_STYLE


def places(bots, results, picks, top):
    """Returns (listed ids in order, {id: why it isn't listed})."""
    rest = sorted((b for b in bots if b is not top),
                  key=lambda b: -margin(between(results, b["id"], top["id"])))
    listed, notes = [], {}
    for bot in [top, *rest]:
        own = [b for b in listed if b["by"] == bot["by"]]
        twin = next((b for b in own if alike(picks.get(b["id"]), picks.get(bot["id"]))), None)
        if twin:
            notes[bot["id"]] = {"same": twin["id"]}
        elif len(own) >= PER_PLAYER:
            notes[bot["id"]] = {"full": True}
        else:
            listed.append(bot)
    return [b["id"] for b in listed], notes
