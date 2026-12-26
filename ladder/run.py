"""Updates the ladder. GitHub runs this overnight, Sydney time: see .github/workflows/ladder.yml

It asks the site for every bot, plays only the matches that a new or edited bot needs, and
sends the site the results. This repository is public and so is everything printed here, so
print nothing about any bot.
"""

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from ladder import ranking, referee

SITE = os.environ.get("SITE", "https://tokenthief.netlify.app")
GAMES = 1000
AT_ONCE = 2              # matches at the same time. Each keeps up to two processors busy.
TIME = 4.5 * 3600        # stop starting matches after this, and carry on tomorrow
HOUSE = {"greedy": "Greedy"}


def proof():
    """A note signed by GitHub, saying that this job runs from this repository."""
    url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=" + SITE
    request = urllib.request.Request(url, headers={
        "Authorization": "bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    with urllib.request.urlopen(request, timeout=30) as answer:
        return json.load(answer)["value"]


def call(path, body=None):
    for wait in (5, 20, 60, 0):
        try:
            request = urllib.request.Request(
                f"{SITE}/api/ladder/{path}", data=body and json.dumps(body).encode(),
                headers={"Authorization": "Bearer " + proof(), "Content-Type": "application/json",
                         "User-Agent": "ladder"})
            with urllib.request.urlopen(request, timeout=60) as answer:
                return json.load(answer)
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            print("The site didn't answer:", type(error).__name__, getattr(error, "code", ""))
            if not wait:
                raise SystemExit(1) from None
            time.sleep(wait)


def update(bots, saved, save, play=referee.play_match, picks_of=referee.picks, games=GAMES):
    """`bots` have id, by, ver and code. `saved` holds results from earlier runs, by version.

    Calls save(saved, ladder) as it goes. ladder is None until every match is in.
    """
    deadline = time.monotonic() + TIME
    now = {b["ver"] for b in bots}
    results = {k: v for k, v in saved.get("results", {}).items() if set(k.split("-")) <= now}
    picks = {k: v for k, v in saved.get("picks", {}).items() if k in now}
    out = {k: v for k, v in saved.get("out", {}).items() if k in now}
    fresh = {"results": results, "picks": picks, "out": out}
    key = lambda a, b: "-".join(sorted((a["ver"], b["ver"])))

    def run(pairs):
        """Play the matches we don't have yet. False if time ran out."""
        todo = {key(a, b): sorted((a, b), key=lambda x: x["ver"]) for a, b in pairs
                if key(a, b) not in results and a["ver"] != b["ver"]}
        print("Matches to play:", len(todo))
        with ThreadPoolExecutor(AT_ONCE) as pool:
            def one(pair):
                if time.monotonic() > deadline or any(b["ver"] in out for b in pair):
                    return None
                return play(pair[0]["code"], pair[1]["code"], games)
            waiting = {pool.submit(one, pair): (k, pair) for k, pair in todo.items()}
            for done in as_completed(waiting):
                k, pair = waiting[done]
                answer = done.result()
                if answer and "out" in answer:
                    for bot, why in zip(pair, answer["out"]):
                        if why:
                            out[bot["ver"]] = why
                elif answer:
                    results[k] = answer
                if answer:
                    save(fresh, None)
        return time.monotonic() <= deadline

    def table(playing):
        """Results by bot id, for ranking.py. Two bots with one script always draw."""
        found = {}
        for a in playing:
            for b in playing:
                if a["id"] < b["id"]:
                    r = results.get(key(a, b))
                    if a["ver"] == b["ver"]:
                        r = {"won": 0, "lost": 0, "drawn": 1}
                    elif r and a["ver"] > b["ver"]:
                        r = {"won": r["lost"], "lost": r["won"], "drawn": r["drawn"]}
                    if r:
                        found[a["id"], b["id"]] = r
        return found

    ladder = {"rows": [], "notes": {}}
    while True:
        playing = [b for b in bots if b["ver"] not in out]
        pairs = [(a, b) for i, a in enumerate(playing) for b in playing[i + 1:]]
        if not run([p for p in pairs if p[0]["by"] != p[1]["by"]]):
            return None
        if any(b["ver"] in out for b in playing):
            continue  # a bot was thrown out, so look again without it
        found = ranking.champion(playing, table(playing))
        if not found:
            break
        top, rival = found
        if not run([(top, b) for b in playing if b is not top]):
            return None
        if any(b["ver"] in out for b in playing):
            continue
        for bot in playing:
            if bot["ver"] not in picks:
                picks[bot["ver"]] = picks_of(bot["code"])
        scores = table(playing)
        listed, ladder["notes"] = ranking.places(
            playing, scores, {b["id"]: picks[b["ver"]] for b in playing}, top)
        ver = {b["id"]: b["ver"] for b in playing}
        ladder["rows"] = [{"id": i, "ver": ver[i], "against": rival if i == top["id"] else top["id"],
                           **ranking.between(scores, i, rival if i == top["id"] else top["id"])}
                          for i in listed]
        break
    for bot in bots:
        if bot["ver"] in out:
            ladder["notes"][bot["id"]] = {"problem": out[bot["ver"]]}
    save(fresh, ladder)
    return ladder


def main():
    work = call("work")
    folder = Path(__file__).resolve().parent.parent / "web/src/bots"
    house = [{"id": f"house/{name}", "by": "house/", "ver": "", "code": (folder / f"{name}.py").read_text("utf-8")}
             for name in HOUSE]
    for bot in house:
        bot["ver"] = hashlib.sha256(bot["code"].encode()).hexdigest()[:32]
    bots = work["bots"] + house
    state = sorted([b["id"], b["ver"]] for b in bots)
    if work["saved"].get("state") == state:
        call("save", {"checked": True})
        return print("No bot has changed, so the ladder stands.")

    def save(saved, ladder):
        body = {"saved": {**saved, "state": state if ladder else None}}
        if ladder:
            body["ladder"] = ladder
        call("save", body)

    print("The ladder is up to date." if update(bots, work["saved"], save)
          else "Out of time. The rest will be played in the next run.")


if __name__ == "__main__":
    main()
