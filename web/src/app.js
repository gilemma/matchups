{
const $ = id => document.getElementById(id), cap = s => s[0].toUpperCase() + s.slice(1);
const esc = s => String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const other = p => p === "red" ? "blue" : "red";
const GAMES = 100, MAX_MOVES = 300, SILENCE = 5000;

// ---- Python, in a worker. ask() returns a promise. -----------------------------------
const Python = (() => {
  let worker, waiting = new Map(), next = 1, last = "", heard = 0, isReady = false, onProgress = null;
  // A data: address works when the page is opened as a plain file, and it also keeps
  // bots away from the page's saved data.
  const url = "data:text/javascript;charset=utf-8," + encodeURIComponent(FILES.worker);
  function fail(message) { for (const w of waiting.values()) w.no(new Error(message)); waiting.clear(); }
  function start() {
    isReady = false;
    worker = new Worker(url, {type: "module"});
    worker.onmessage = ({data: d}) => {
      heard = Date.now();
      if (d.ready) { isReady = true; $("load").hidden = true; }
      else if (d.failed) { $("load").hidden = false; $("load").textContent = "Python couldn't load. Check your internet connection, then reload this page."; fail("Python couldn't load"); }
      else if (d.beat) last = d.beat;
      else if (d.progress) onProgress?.(d.progress);
      else { const w = waiting.get(d.id); waiting.delete(d.id); if (!w) return;
        if ("ok" in d) w.yes(d.ok); else w.no(new Error(d.error || d.broken)); }
    };
    worker.onerror = () => { $("load").hidden = false; $("load").textContent = "Python couldn't load. Check your internet connection, then reload this page."; };
    worker.postMessage({files: FILES.python});
  }
  function restart(message) { worker.terminate(); const old = waiting; waiting = new Map(); start(); for (const w of old.values()) w.no(new Error(message)); }
  // A bot stuck in an endless loop stops sending beats. Stop Python and start afresh.
  setInterval(() => {
    if (document.hidden) heard = Date.now();
    else if (isReady && waiting.size && Date.now() - heard > SILENCE) restart(`${last} took more than ${SILENCE / 1000} seconds over a move, so it was stopped. It may be stuck in a loop.`);
  }, 500);
  start();
  return {
    ask(what, args = {}, progress) {
      onProgress = progress || null; if (!waiting.size) heard = Date.now();
      return new Promise((yes, no) => { const id = next++; waiting.set(id, {yes, no}); worker.postMessage({id, ask: what, with: args}); });
    },
    stop() { restart("Stopped."); },
  };
})();

// ---- Saved bots and games -------------------------------------------------------------
const KEY = "onitama-arena-1";
let store = {bots: [], games: {}, danger: true};
try { store = {...store, ...JSON.parse(localStorage.getItem(KEY) || "{}")}; } catch {}
function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); return true; } catch { return false; } }
const STOCK = [
  {id: "stock-greedy", name: "Greedy", about: "Looks one move ahead for each side and tries to win students.", code: FILES.greedy},
  {id: "stock-random", name: "Random", about: "Plays any legal move.", code: FILES.random}];
if (!store.seeded) { // The builder's own bot. Public builds leave it out.
  if (FILES.pilgrim) store.bots.push({id: "pilgrim", name: "Pilgrim", code: FILES.pilgrim, edited: Date.now(), versions: [], check: null});
  store.seeded = true; save();
}
const mine = () => store.bots.filter(b => !b.deleted), all = () => [...mine(), ...STOCK];
const find = id => all().find(b => b.id === id), pair = b => [b.name, b.code];
const usable = b => !b.check?.problems.length;
function when(t) {
  const d = new Date(t), days = Math.round((new Date().setHours(0,0,0,0) - new Date(t).setHours(0,0,0,0)) / 864e5);
  const time = d.toLocaleTimeString([], {hour: "numeric", minute: "2-digit"});
  return days === 0 ? `today at ${time}` : days === 1 ? `yesterday at ${time}` : d.toLocaleDateString([], {day: "numeric", month: "short", year: "numeric"});
}
const speed = s => s < 0.001 ? "less than 0.001 seconds" : `${s.toFixed(3)} seconds`;

// ---- Pages ------------------------------------------------------------------------------
let facts = null, token = 0;
const views = ["bots", "edit", "test", "board"];
function show(name) { for (const v of views) $("v-" + v).hidden = v !== name; document.body.classList.toggle("board", name === "board"); }
function route() {
  const h = location.hash.slice(1);
  if (h === "rules") return;
  token++; clearTimeout(timer);
  const [page, ...rest] = h.split("-"), id = rest.join("-");
  if (page === "new" || (page === "edit" && find(id))) { openEditor(page === "new" ? null : find(id)); show("edit"); }
  else if (page === "test") { openTest(id); show("test"); }
  else if (page === "play" && find(id)) { show("board"); openPlay(find(id)); }
  else if (page === "replay" && match?.list[+id - 1]) { show("board"); openReplay(+id - 1); }
  else { drawBots(); show("bots"); }
  scrollTo(0, 0);
}
addEventListener("hashchange", route);

// ---- Bot list ----------------------------------------------------------------------------
function drawBots() {
  const line = b => !b.check ? `<p>Edited ${when(b.edited)}</p>`
    : b.check.problems.length ? `<p class="bad-note">Needs fixing before it can play. Edited ${when(b.edited)}</p>`
    : `<p class="good-note">Ready. Edited ${when(b.edited)}${b.last ? `. Last test: won ${b.last.won} of ${b.last.won + b.last.lost + b.last.drawn} against ${esc(b.last.name)}` : ""}</p>`;
  const go = (b, ok) => ok ? `<a class="btn" href="#play-${b.id}">Play against it</a><a class="btn alt" href="#test-${b.id}">Test match</a>` : "";
  $("mybots").innerHTML = mine().map(b => `<div class="bot"><h3>${esc(b.name)}</h3>${line(b)}<div class="opts">${go(b, usable(b))}<a class="btn alt" href="#edit-${b.id}">Edit</a><button class="btn alt" data-del="${b.id}">Delete</button></div></div>`).join("") || `<div class="bot"><h3>No bots yet</h3><p style="margin:0">Choose New bot to add your first one.</p></div>`;
  $("stock").innerHTML = STOCK.map(b => `<div class="bot"><h3>${b.name}</h3><p>${b.about}</p><div class="opts"><a class="btn" href="#play-${b.id}">Play against it</a><button class="btn alt" data-copy="${b.id}">Start a bot from its code</button></div></div>`).join("");
}
let sure = null, seedCode = null;
$("mybots").addEventListener("click", e => {
  const id = e.target.dataset.del; if (!id) return;
  if (sure !== id) { sure = id; e.target.textContent = "Tap again to delete"; setTimeout(() => { if (sure === id) { sure = null; e.target.textContent = "Delete"; } }, 4000); return; }
  sure = null; find(id).deleted = Date.now(); delete store.games[id]; save(); drawBots();
});
$("stock").addEventListener("click", e => { const b = find(e.target.dataset.copy); if (b) { seedCode = b.code; location.hash = "new"; } });

// ---- Editor ------------------------------------------------------------------------------
let editing = null;
function openEditor(b) {
  editing = b;
  $("edit-title").textContent = b ? "Edit " + b.name : "New bot"; $("prompt-box").hidden = !!b;
  $("bot-name").value = b?.name || ""; $("bot-code").value = b?.code ?? seedCode ?? ""; seedCode = null;
  $("prompt").textContent = FILES.prompt; $("verdict").innerHTML = b?.check?.problems.length ? verdict(b) : "";
}
async function copy(button, text) {
  const was = button.dataset.was ||= button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; }
  catch { button.textContent = "Couldn't copy. Select the text instead"; }
  setTimeout(() => button.textContent = was, 2500);
}
$("copy-prompt").addEventListener("click", e => copy(e.target, FILES.prompt));
const repairText = b => `The website that runs my Onitama bot found ${b.check.problems.length > 1 ? "these problems" : "this problem"}:\n\n${b.check.problems.map(p => "- " + p).join("\n")}\n\nFix the script and give me the whole thing again, not just the changed part.\n\n${b.code}`;
function verdict(b) {
  const c = b.check;
  if (c.problems.length) return `<div class="panel"><h2>Saved, but it needs fixing</h2><ul>${c.problems.map(p => `<li>${esc(p)}</li>`).join("")}</ul><p style="margin-top:12px"><button class="btn" id="copy-fix">Copy a message for the chatbot</button></p></div>`;
  return `<div class="panel"><h2>${esc(b.name)} is ready</h2><p>It played legal moves in every test. It takes ${speed(c.average)} a move on average.</p>`
    + (c.slow ? `<p class="bad-note">That's too slow for the ladder, which allows 0.02 seconds. You can still play and test it.</p>` : "")
    + (c.gives_reasons ? "" : `<p>It doesn't give reasons for its moves, so you won't see its thinking. Ask your chatbot to return a reason with each move.</p>`)
    + `<div class="opts"><a class="btn" href="#play-${b.id}">Play against it</a><a class="btn alt" href="#test-${b.id}">Test match</a></div></div>`;
}
$("verdict").addEventListener("click", e => { if (e.target.id === "copy-fix") copy(e.target, repairText(editing)); });
$("save").addEventListener("click", async () => {
  const name = $("bot-name").value.trim(), code = $("bot-code").value.replace(/^\s*```\w*\n|\n```\s*$/g, "");
  const say = t => $("verdict").innerHTML = `<div class="panel"><p style="margin:0">${esc(t)}</p></div>`;
  if (!name) return say("Give the bot a name first.");
  if (!code.trim()) return say("Paste the bot's Python script first.");
  if (all().some(b => b !== editing && b.name.toLowerCase() === name.toLowerCase())) return say(`There's already a bot called ${name}. Choose another name.`);
  if (!editing) { editing = {id: "b" + Date.now().toString(36), versions: []}; store.bots.push(editing); }
  const b = editing;
  if (b.code !== code || b.name !== name) {
    if (b.code && b.code !== code) { b.versions.push({code: b.code, edited: b.edited}); delete b.last; }
    b.name = name; b.code = code; b.edited = Date.now();
  }
  const at = token; $("save").disabled = true; say("Checking the script in odd positions and a few games.");
  try { b.check = await Python.ask("check", {name: b.name, source: code, rivals: STOCK.map(pair)}); }
  catch (e) { b.check = {problems: [e.message]}; }
  $("save").disabled = false;
  const kept = save();
  if (at !== token) return;
  $("edit-title").textContent = "Edit " + name; $("prompt-box").hidden = true;
  $("verdict").innerHTML = verdict(b) + (kept ? "" : `<p class="bad-note">This browser wouldn't save the bot, so it will be lost when you close the page.</p>`);
});

// ---- Test match ----------------------------------------------------------------------------
let match = null, running = false;
function openTest(id) {
  const options = bots => bots.filter(usable).map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join("");
  const a = id || match?.a.id, b = match?.b.id;
  $("bot-a").innerHTML = options(all()); $("bot-b").innerHTML = options(all());
  if (find(a)) $("bot-a").value = a;
  $("bot-b").value = find(b) && b !== $("bot-a").value ? b : all().find(x => usable(x) && x.id !== $("bot-a").value).id;
  drawMatch();
}
function why(g) { // How a lost or won game ended, in words
  const winner = g.winner && (g.winner === g.seat ? match.a : match.b).name;
  if (!g.winner) return "No winner after 300 moves";
  if (g.failed.length) { const s = g.failed[0]; return `${(s === g.seat ? match.a : match.b).name} ${g.reason.replace(s + " ", "")}`; }
  return `${winner} ${g.reason}`;
}
function drawMatch() {
  const box = $("outcome"); if (!match) { box.innerHTML = ""; return; }
  const {a, b, list} = match, won = list.filter(g => g.winner === g.seat).length, drawn = list.filter(g => !g.winner).length, lost = list.length - won - drawn, n = list.length;
  const close = Math.abs(won - lost) <= 2 * Math.sqrt(won + lost);
  let h = `<div class="panel"><p class="big">${running ? `Game ${n} of ${GAMES}` : `${esc(a.name)} won ${won}, ${esc(b.name)} won ${lost}${drawn ? `, ${drawn} drawn` : ""}`}</p><div class="bar" aria-hidden="true"><i style="width:${won / GAMES * 100}%"></i><i style="width:${lost / GAMES * 100}%"></i></div>`;
  if (running) h += `<p>${esc(a.name)} ${won}, ${esc(b.name)} ${lost}</p><button class="btn alt" id="halt">Stop</button></div>`;
  else {
    h += match.error ? `<p class="bad-note">${esc(match.error)}</p>` : "";
    if (match.stopped) h += `<p class="bad-note">Stopped early, because a bot kept breaking the rules.</p>`;
    else if (n) h += `<p>${close ? "That's too close to call. The gap could be luck." : `${esc((won > lost ? a : b).name)} looks clearly stronger.`}</p>`;
    h += "</div>";
    const groups = {}; list.filter(g => g.winner && g.winner !== g.seat).forEach(g => (groups[why(g)] ||= []).push(g));
    if (lost) h += `<div class="panel"><h2>Why ${esc(a.name)} lost</h2><ul>${Object.entries(groups).sort((x, y) => y[1].length - x[1].length).map(([w, gs]) => `<li>${gs.length} ${gs.length > 1 ? "games" : "game"}: ${esc(w)}</li>`).join("")}</ul></div>`;
    if (n) h += `<h2>Play a game back</h2><p>You make ${esc(a.name)}'s moves and see its reasons. Losses come first, shortest at the top.</p><ol class="games">` + list.map((g, i) => [g, i]).sort(([x], [y]) => (x.winner === x.seat) - (y.winner === y.seat) || x.moves.length - y.moves.length)
      .map(([g, i]) => `<li><button data-i="${i + 1}"><span>Game ${i + 1}</span><span><b>${!g.winner ? "Drew" : g.winner === g.seat ? "Won" : "Lost"}.</b> ${esc(why(g))}</span><span>${g.moves.length} moves</span></button></li>`).join("") + "</ol>";
  }
  box.innerHTML = h;
}
$("outcome").addEventListener("click", e => {
  if (e.target.id === "halt") return Python.stop();
  const i = e.target.closest("[data-i]")?.dataset.i; if (i) location.hash = "replay-" + i;
});
$("run").addEventListener("click", async () => {
  if (running) return;
  const a = find($("bot-a").value), b = find($("bot-b").value);
  const twin = a === b ? [b.name + " (copy)", b.code] : pair(b);
  match = {a: {id: a.id, name: a.name}, b: {id: b.id, name: twin[0]}, list: []}; running = true; $("run").disabled = true; drawMatch();
  let drew = 0;
  try {
    const r = await Python.ask("match", {a: pair(a), b: twin, games: GAMES, seed: String(Math.random())}, g => { match.list.push(g); if (Date.now() - drew > 120) { drew = Date.now(); drawMatch(); } });
    match.stopped = r.stopped; if (a !== b && !r.stopped && !a.id.startsWith("stock")) { a.last = {name: b.name, won: r.won, lost: r.lost, drawn: r.drawn}; save(); }
  } catch (e) { match.error = e.message; }
  running = false; $("run").disabled = false; drawMatch();
});

// ---- The board, shared by games and replays --------------------------------------------------
const COL = {red: ["#d3202f","#9c1220","#f2616b"], blue: ["#2546a8","#162c74","#5f7fe0"]};
function piece(side, master) {
  const [c, d, l] = COL[side];
  return `<svg viewBox="0 0 60 60" aria-hidden="true"><ellipse cx="32" cy="53" rx="${master ? 21 : 16}" ry="4" fill="#0003"/>` + (master
  ? `<path d="M11 52Q15 28 30 24Q45 28 49 52Z" fill="${c}"/><path d="M30 24Q45 28 49 52H34Z" fill="${d}"/><path d="M22 31L30 42L38 31" fill="none" stroke="#fff" stroke-width="3"/><circle cx="30" cy="20" r="9" fill="#ffdfc4"/><path d="M8 19Q24 13 30 3Q36 13 52 19Q30 25 8 19Z" fill="#ffd34d" stroke="${d}" stroke-width="1.5"/><path d="M30 3Q36 13 52 19Q42 22 32 22Z" fill="#d99a1e"/>`
  : `<path d="M16 52Q18 34 30 31Q42 34 44 52Z" fill="${c}"/><path d="M30 31Q42 34 44 52H33Z" fill="${d}"/><circle cx="30" cy="25" r="8" fill="#ffdfc4"/><path d="M22 23a8 8 0 0 1 16 0Z" fill="${d}"/><path d="M21 22H39V26H21Z" fill="${l}"/>`) + "</svg>";
}
const gate = side => `<svg class="gate" viewBox="0 0 60 60" aria-hidden="true"><g fill="${COL[side][0]}"><path d="M4 8Q30 16 56 8V17Q30 23 4 17Z"/><path d="M12 27H48V33H12Z"/><path d="M14 19H21V56H13ZM39 19H46L47 56H39Z"/></g></svg>`;
function miniGrid(name, side, flip) {
  const on = new Set(facts.cards[name][1].map(([r, f]) => flip ? (2 + f) * 5 + 2 - r : (2 - f) * 5 + 2 + r));
  return `<i style="--c:${COL[side][0]}">${Array.from({length: 25}, (_, i) => `<s class="${i === 12 ? "o" : on.has(i) ? "m" : ""}"></s>`).join("")}</i>`;
}
const cardFace = (name, side, flip) => `<strong>${cap(name)}</strong>` + miniGrid(name, side, flip);
const cells = me => { const l = []; for (let r = 5; r >= 1; r--) for (const f of "abcde") l.push(f + r); return me === "red" ? l : l.reverse(); };
function setBoard(me) {
  $("sq").innerHTML = cells(me).map(q => `<button data-q="${q}">${q === "c1" ? gate("red") : q === "c5" ? gate("blue") : ""}</button>`).join("");
  $("pieces").innerHTML = ["red","blue"].flatMap(p => [0,1,2,3,4].map(i => `<div id="${p + i}">${piece(p, i === 0)}</div>`)).join("");
}
function moveText(s, m) {
  if (!m.from) return `can't move, so swaps ${cap(m.card)}`;
  const p = s.to_move, foe = s.pieces[other(p)], who = s.pieces[p].master === m.from ? "master" : "student";
  const hit = foe.master === m.to ? ", takes the master" : foe.students.includes(m.to) ? ", takes a student" : "";
  return `${cap(m.card)}: ${who} ${m.from} to ${m.to}${hit}`;
}
const firstLine = r => (r || "").split("\n")[0];
// states: the game so far. moves: those that led here. targets: [{move, bad}] to offer.
function drawBoard({states, moves, me, foe, you, targets = [], sel, picked, swap, danger}) {
  const s = states.at(-1), bot = other(me), order = cells(me), at = {red0: "c1", blue0: "c5"};
  // Follow each piece through the game, so that it slides rather than jumps.
  for (const p of ["red","blue"]) states[0].pieces[p].students.forEach((q, i) => at[p + (i + 1)] = q);
  for (const m of moves) if (m.from) { const who = Object.keys(at).find(k => at[k] === m.from), hit = Object.keys(at).find(k => at[k] === m.to); if (hit) at[hit] = null; at[who] = m.to; }
  for (const k in at) { const el = $(k); el.classList.toggle("gone", !at[k]); if (at[k]) { const i = order.indexOf(at[k]); el.style.left = i % 5 * 20 + "%"; el.style.top = Math.floor(i / 5) * 20 + "%"; } }
  const last = moves.at(-1), has = (p, q) => s.pieces[p].master === q ? "master" : s.pieces[p].students.includes(q) ? "student" : "";
  for (const b of $("sq").children) {
    const q = b.dataset.q;
    b.className = [last?.from && (last.from === q || last.to === q) && "was", sel === q && "sel"].filter(Boolean).join(" ");
    b.setAttribute("aria-label", q + (has(me, q) ? `, your ${has(me, q)}` : has(bot, q) ? `, ${foe}'s ${has(bot, q)}` : ""));
  }
  $("go").innerHTML = [...new Set(targets.map(t => t.move.to))].map(q => {
    const ts = targets.filter(t => t.move.to === q), i = order.indexOf(q), hit = has(bot, q);
    return `<div class="${ts.length > 1 ? "two " : ""}${hit ? "hit" : ""}" style="left:${i % 5 * 20}%;top:${Math.floor(i / 5) * 20}%">` + ts.map(({move: m, bad}) =>
      `<button data-card="${m.card}" data-to="${q}" class="${danger && bad ? "bad" : ""}" aria-label="${cap(m.card)} to ${q}${hit ? ", takes a piece" : ""}"><span>${cap(m.card)}</span>${miniGrid(m.card, me)}</button>`).join("") + "</div>";
  }).join("");
  $("theirs").innerHTML = s.cards[bot].map(c => `<div class="card">${cardFace(c, bot, true)}<small>${esc(foe)}'s</small></div>`).join("") + `<div class="who">${piece(bot, true)}<span style="overflow-wrap:anywhere;max-width:100%">${esc(foe)}</span><small>plays ${bot}</small></div>`;
  const myTurn = s.to_move === me;
  $("mine").innerHTML = s.cards[me].map(c => `<button class="card${c === picked ? " on" : ""}${swap ? " ask" : ""}" data-c="${c}">${cardFace(c, me)}<small>${esc(you === "You" ? "Yours" : you + "'s")}</small></button>`).join("") + `<div class="card side">${cardFace(s.cards.side, s.to_move, !myTurn)}<small>${myTurn ? (you === "You" ? "You get this next" : "Next for " + esc(you)) : "Next for " + esc(foe)}</small></div>`;
}
function drawReasons(name, s, m, reason) {
  $("why-title").textContent = `What ${name} was thinking`;
  if (!m) { $("whyhead").textContent = `${name} hasn't moved yet. Its reason for each move shows up here.`; $("why").innerHTML = ""; return; }
  const [first, ...rest] = (reason || "It gave no reason for this move.").split("\n").filter(l => l.trim());
  $("whyhead").textContent = `${moveText(s, m)}. ${first}`;
  $("why").innerHTML = rest.map(l => `<li class="${l.startsWith("* ") ? "hit" : ""}">${esc(l.replace(/^\* /, ""))}</li>`).join("");
}
const drawLog = (states, moves, me, you, foe) => $("log").innerHTML = moves.map((m, i) => `<li><b>${esc(states[i].to_move === me ? you : foe)}</b>: ${esc(moveText(states[i], m))}</li>`).join("");
const say = html => $("say").innerHTML = `<span>${html}</span>`;

// ---- Playing against a bot ---------------------------------------------------------------------
let G = null, bot = null, now = null, sel = null, picked = null, note = "", trouble = "", timer = 0, replay = null;
// G: {me, deal, moves, reasons}. now: what Python says about the position, or null while it works.
async function openPlay(b) {
  bot = b; replay = null; G = store.games[b.id] || null; sel = picked = null; note = trouble = "";
  $("back").href = "#bots"; $("back").textContent = "Back to bots"; $("play-options").hidden = false; $("danger").checked = store.danger;
  $("acts").innerHTML = `<button class="btn alt" id="undo">Undo</button><button class="btn alt" id="hint">Hint</button><button class="btn" id="fresh">New game</button>`;
  say("Setting up the board."); 
  if (G) { setBoard(G.me); await refresh(); } else await begin("red", null, "red");
}
async function begin(me, deal, starter) {
  clearTimeout(timer); const at = ++token;
  deal ||= await Python.ask("deal", {starter: starter || null}); facts ||= await Python.ask("facts");
  if (at !== token) return;
  G = {me, deal, moves: [], reasons: []}; sel = picked = null; note = trouble = ""; setBoard(me); await refresh();
}
const over = () => now?.result || (G.moves.length >= MAX_MOVES ? [null, "no winner after 300 moves"] : null);
async function refresh() {
  clearTimeout(timer); const at = ++token; now = null;
  store.games[bot.id] = G; save();
  try { facts ||= await Python.ask("facts"); const n = await Python.ask("follow", {deal: G.deal, moves: G.moves}); if (at !== token) return; now = n; }
  catch (e) { if (at !== token) return; if (/saved game/.test(e.message)) { delete store.games[bot.id]; return begin("red"); } return say(`<b>Something went wrong.</b> ${esc(e.message)}`); }
  drawPlay();
  if (!over() && now.states.at(-1).to_move !== G.me) timer = setTimeout(botMove, 900);
}
async function botMove() {
  const at = token;
  try {
    const r = await Python.ask("choose", {name: bot.name, source: bot.code, state: now.states.at(-1)});
    if (at !== token) return;
    G.moves.push(r.move); G.reasons.push(r.reason); await refresh();
  } catch (e) { if (at === token) { trouble = e.message; drawPlay(); } }
}
function drawPlay() {
  const {states, legal, danger, threat} = now, s = states.at(-1), end = over(), me = G.me, them = other(me), myTurn = !end && s.to_move === me;
  const swap = myTurn && !legal[0].from, name = esc(bot.name);
  const targets = myTurn && sel ? legal.map((move, i) => ({move, bad: danger[i]})).filter(t => t.move.from === sel && (!picked || t.move.card === picked)) : [];
  drawBoard({states, moves: G.moves, me, foe: bot.name, you: "You", targets, sel, picked, swap, danger: store.danger});
  $("undo").disabled = !states.slice(0, -1).some(x => x.to_move === me); $("hint").disabled = !myTurn;
  $("red").classList.toggle("on", me === "red"); $("blue").classList.toggle("on", me === "blue");
  let k = G.moves.length - 1; while (k >= 0 && states[k].to_move !== them) k--;
  drawReasons(bot.name, states[k], G.moves[k], G.reasons[k]); drawLog(states, G.moves, me, "You", bot.name);
  if (trouble) say(`<b>${name} lost by breaking the rules.</b> ${esc(trouble)}`);
  else if (end) say(!end[0] ? "<b>It's a draw.</b> 300 moves passed with no winner."
    : end[0] === me ? `<b>You win!</b> ${end[1] === "captured the master" ? `You took ${name}'s master.` : `Your master reached ${name}'s temple.`}`
    : `<b>${name} wins.</b> ${end[1] === "captured the master" ? "It took your master" : "Its master walked into your temple"} with ${cap(G.moves.at(-1).card)}. Undo lets you try a different move.`);
  else if (!myTurn) say(`${name} is thinking.`);
  else if (note) say(esc(note));
  else if (swap) say("<b>None of your pieces can move.</b> Tap the card you want to give away.");
  else if (sel) say(targets.length ? "<b>Tap a card on the board</b> to move there with that card, or tap another piece." : `<b>That piece can't move</b> with ${picked ? cap(picked) : "either card"}. Try another.`);
  else {
    const warn = !threat ? "" : threat.to === s.pieces[me].master ? ` <b>Watch out: ${cap(threat.card)} can take your master.</b>` : " <b>Watch out: its master can reach your temple.</b>";
    const told = firstLine(G.reasons[k]);
    say(k < 0 ? `<b>Your turn.</b> You're ${me}, at the bottom. Tap one of your pieces to see where it can go.${warn}`
      : `<b>${name} played ${cap(G.moves[k].card)}${told ? ":" : "."}</b> ${told ? `“${esc(told)}”` : ""}${warn}`);
  }
}
const canAct = () => !replay && now && !trouble && !over() && now.states.at(-1).to_move === G.me;
async function play(m) { sel = picked = null; note = ""; G.moves.push(m); G.reasons.push(""); await refresh(); }
$("sq").addEventListener("click", e => {
  const q = e.target.closest("button")?.dataset.q; if (!q || !canAct()) return;
  const own = now.states.at(-1).pieces[G.me]; note = "";
  if (own.master === q || own.students.includes(q)) sel = sel === q ? null : q;
  else if (sel) sel = null; else note = `Tap one of your own pieces first. They're the ${G.me} ones.`;
  drawPlay();
});
$("go").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (replay) return step(1);
  if (!canAct()) return;
  const m = now.legal.find(m => m.from === sel && m.to === b.dataset.to && m.card === b.dataset.card); if (m) play(m);
});
$("mine").addEventListener("click", e => {
  const c = e.target.closest("[data-c]")?.dataset.c; if (!c) return;
  if (replay) { const g = replay.g, m = g.moves[replay.i]; if (m && !m.from && replay.states[replay.i].to_move === g.seat && m.card === c) step(1); return; }
  if (!canAct()) return;
  if (!now.legal[0].from) return play(now.legal.find(m => m.card === c));
  picked = picked === c ? null : c; note = picked && !sel ? `Only ${cap(c)} moves will show. Now tap a piece.` : ""; drawPlay();
});
async function hint() {
  if (!canAct()) return;
  const at = token, s = now.states.at(-1); $("hint").disabled = true;
  try { const r = await Python.ask("choose", {name: bot.name, source: bot.code, state: s}); if (at !== token) return;
    sel = r.move.from; picked = sel ? r.move.card : null; note = `In your place, ${bot.name} would play ${moveText(s, r.move)}.` + (r.reason ? ` It would tell you: “${firstLine(r.reason)}”` : ""); }
  catch (e) { if (at !== token) return; note = `${bot.name} couldn't give a hint. ${e.message}`; }
  drawPlay();
}
function undo() {
  if (!now) return; const turns = now.states.map(s => s.to_move); let n = G.moves.length;
  do n--; while (n > 0 && turns[n] !== G.me);
  G.moves.length = n; G.reasons.length = n; sel = picked = null; note = trouble = ""; refresh();
}
$("acts").addEventListener("click", e => ({undo, hint, fresh: () => begin(G.me), prev: () => step(-1), next: () => step(1), first: () => step(-1e6)})[e.target.id]?.());
$("again").addEventListener("click", () => { begin(G.me, G.deal); scrollTo(0, 0); });
for (const c of ["red","blue"]) $(c).addEventListener("click", () => { begin(c); scrollTo(0, 0); });
$("danger").addEventListener("change", e => { store.danger = e.target.checked; save(); if (now) drawPlay(); });

// ---- Playing back a test game: you make your bot's moves for it -----------------------------------
async function openReplay(i) {
  const at = token, g = match.list[i], a = match.a.name, b = match.b.name;
  replay = {g, i: 0, number: i + 1, a, b}; $("play-options").hidden = true;
  $("back").href = "#test"; $("back").textContent = "Back to the match";
  $("acts").innerHTML = `<button class="btn alt" id="first">Start again</button><button class="btn alt" id="prev">Back a move</button><button class="btn" id="next">Next move</button>`;
  say("Setting up the board."); facts ||= await Python.ask("facts");
  const {states} = await Python.ask("follow", {deal: g.deal, moves: g.moves}); if (at !== token) return;
  replay.states = states; setBoard(g.seat); drawReplay();
  if (states[0].to_move !== g.seat) timer = setTimeout(() => step(1), 1800);
}
function step(by) {
  if (!replay?.states) return; clearTimeout(timer);
  replay.i = Math.max(0, Math.min(replay.g.moves.length, replay.i + by)); drawReplay();
  // The opponent answers by itself, but only when moving forward.
  const {g, i, states} = replay; if (by > 0 && i < g.moves.length && states[i].to_move !== g.seat) timer = setTimeout(() => step(1), 1800);
}
function drawReplay() {
  const {g, i, states, a, b, number} = replay, s = states[i], m = g.moves[i], ours = m && s.to_move === g.seat, me = g.seat, moves = g.moves.slice(0, i);
  drawBoard({states: states.slice(0, i + 1), moves, me, foe: b, you: a, targets: ours && m.from ? [{move: m}] : [], sel: ours ? m.from : null, picked: ours ? m.card : null, swap: ours && !m.from});
  $("prev").disabled = $("first").disabled = i === 0; $("next").disabled = i >= g.moves.length;
  drawLog(states, moves, me, a, b);
  const k = ours ? i : i - 1; // our own move is explained while it is being made
  drawReasons(k >= 0 && states[k].to_move !== me ? b : a, states[k], g.moves[k], g.reasons[k]);
  if (ours) { const told = firstLine(g.reasons[i]);
    say(`<b>${esc(a)} plays ${cap(m.card)} here.</b> ${told ? `“${esc(told)}”` : ""} Tap the lit card to make the move.`); }
  else if (m) say(i ? `<b>${esc(b)} is about to reply.</b>` : `<b>Game ${number}.</b> ${esc(b)} goes first.`);
  else say(`<b>${!g.winner ? "It's a draw." : esc(g.winner === me ? a : b) + " wins."}</b> ${esc(why(g))}.`);
}
addEventListener("keydown", e => { if (replay && !$("v-board").hidden && !e.target.matches("input,textarea,select")) { if (e.key === "ArrowRight") step(1); if (e.key === "ArrowLeft") step(-1); } });

route();
}
