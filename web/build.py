"""Puts the website into one file, onitama.html, using the shared rules in core/.

    python web/build.py            includes web/src/bots/pilgrim.py, if you have it
    python web/build.py --public   leaves it out, for a copy that others can open
"""

import base64
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT, SRC = HERE.parent, HERE / "src"
PYODIDE = "https://cdn.jsdelivr.net/npm/pyodide@314.0.8/"  # Python for browsers

sys.path.insert(0, str(ROOT))
from core import onitama


def read(path):
    return path.read_text(encoding="utf-8")


cards = "\n".join(f"{name}: " + ", ".join(f"({r}, {f})" for r, f in steps)
                  for name, (_, steps) in onitama.CARDS.items())
files = {
    "worker": read(SRC / "worker.js").replace("{{PYODIDE}}", PYODIDE),
    "prompt": read(SRC / "prompt.txt").replace("{{CARDS}}", cards),
    "sounds": json.loads(read(SRC / "sounds.json")),
    "greedy": read(SRC / "bots/greedy.py"),
    "random": read(SRC / "bots/random.py"),
    "python": {"arena.py": read(SRC / "arena.py"),
               **{f"core/{name}": read(ROOT / "core" / name)
                  for name in ("__init__.py", "onitama.py", "match.py", "bot.py")}},
}
if (SRC / "bots/pilgrim.py").exists() and "--public" not in sys.argv:
    files["pilgrim"] = read(SRC / "bots/pilgrim.py")

page = read(SRC / "index.html")
for mark, text in (("{{PYODIDE}}", PYODIDE), ("{{STYLE}}", read(SRC / "style.css")), ("{{APP}}", read(SRC / "app.js")),
                   ("{{FILES}}", json.dumps(files).replace("</", "<\\/"))):
    page = page.replace(mark, text)
script = page.split("<script>")[1].split("</script>")[0]
digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
page = page.replace("{{HASH}}", "sha256-" + digest, 1)
(HERE / "onitama.html").write_text(page, encoding="utf-8")
print("Built", HERE / "onitama.html")
