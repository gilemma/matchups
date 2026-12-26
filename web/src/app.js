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
  // A bot could break out of Python and send the page a made-up answer. The page writes most
  // answers into itself, so only plain words get through. FREE holds text that is always escaped.
  const FREE = new Set(["reason", "reasons", "problems", "error", "broken", "failed", "beat"]);
  const plain = (v, key) => typeof v === "string" ? FREE.has(key) || /^[\w .'-]*$/.test(v)
    : Array.isArray(v) ? v.every(x => plain(x, key))
    : !v || typeof v !== "object" || Object.entries(v).every(([k, x]) => /^\w*$/.test(k) && plain(x, k));
  function fail(message) { for (const w of waiting.values()) w.no(new Error(message)); waiting.clear(); }
  function start() {
    isReady = false;
    worker = new Worker(url, {type: "module"});
    worker.onmessage = ({data: d}) => {
      heard = Date.now();
      if (!plain(d)) return restart("A bot tried to interfere with this page, so it was stopped.");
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
// Someone signed in uses the bots in their account. Everyone else uses the ones in this browser.
let account = null; // {player, bots, others, invites}, once signed in
let server = null;  // what the site said about accounts, or null for a page opened as a file
const shelf = () => account ? account.bots : store.bots, local = () => store.bots.filter(b => !b.deleted);
async function call(path, body) {
  let r, d = {};
  try { r = await fetch("/api/" + path, body ? {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body)} : {}); d = await r.json(); }
  catch { if (!r || r.ok) throw new Error("Couldn't reach the site. Check your internet connection and try again."); }
  if (r.status === 429) throw new Error("Too many tries. Wait a minute, then try again.");
  if (r.status === 401 && account) { account = null; server = {player: null}; drawLinks(); }
  if (!r.ok) throw new Error(d.error || "The site had a problem. Try again in a minute.");
  return d;
}
function welcome(d) { server = d; account = d.player ? d : null; drawLinks(); }
function drawLinks() { for (const a of document.querySelectorAll(".who-link")) { a.hidden = !server; a.textContent = account ? account.player : "Sign in"; }
  for (const a of document.querySelectorAll(".ladder-link")) a.hidden = !account; $("ask").hidden = !account; }
// Sends one bot to the account, and keeps the copy that comes back.
async function push(b, parts) {
  const {bot} = await call("bot", {id: b.id, edited: b.edited, ...parts});
  const i = account.bots.findIndex(x => x.id === b.id); if (i < 0) account.bots.push(bot); else account.bots[i] = bot;
  return bot;
}
const newId = () => "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const mine = () => shelf().filter(b => !b.deleted), all = () => [...mine(), ...STOCK];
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
const views = ["bots", "edit", "ladder", "account", "invite", "tutorial", "test", "board"];
function show(name) {
  const tab = {bots: "#bots", edit: "#bots", ladder: "#ladder", test: "#test", account: "#account", invite: "#bots", tutorial: "#tutorial"}[name];
  for (const a of document.querySelectorAll("nav a")) a.classList.toggle("here", a.getAttribute("href") === tab);
  for (const v of views) $("v-" + v).hidden = v !== name; document.body.classList.toggle("board", name === "board"); if (name === "board") Sound.start(); else Sound.stop(); drawTour(name); }
function route() {
  const h = location.hash.slice(1);
  if (h === "rules") return;
  token++; clearTimeout(timer);
  const [page, ...rest] = h.split("-"), id = rest.join("-");
  if (page === "new" || (page === "edit" && find(id))) { openEditor(page === "new" ? null : find(id)); show("edit"); }
  else if (page === "ladder" && account) { drawLadder(); show("ladder"); freshLadder(); }
  else if (page === "account" && server) { forgetting = false; drawAccount(); show("account"); }
  else if (page === "invite" && account) { $("invite-said").innerHTML = ""; drawInvites(); show("invite"); }
  else if (page === "tutorial") { drawTutorial(+id); show("tutorial"); }
  else if (page === "test") { openTest(id); show("test"); }
  else if (page === "play" && find(id)) { show("board"); openPlay(find(id)); }
  else if (page === "replay" && !running && match?.list[+id - 1]) { show("board"); openReplay(+id - 1); }
  else { drawBots(); show("bots"); }
  scrollTo(0, 0);
}
addEventListener("hashchange", () => { if (server) takeTicket(); route(); });

// ---- Background sound, on the board only --------------------------------------------------------
const Sound = (() => {
  const audio = new Audio(), prefs = store.sound ||= {on: true, volume: 0.7}, list = FILES.sounds;
  let order = [], now = null, wanted = false, level = 0, ramp = 0, misses = 0;
  audio.preload = "none";
  function next() {
    if (!order.length) order = list.filter(s => s !== now).map(s => [Math.random(), s]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    now = order.pop(); audio.src = `sounds/${now.file}.mp3`; draw();
  }
  function fade(to, then) {
    clearInterval(ramp);
    ramp = setInterval(() => { level += Math.sign(to - level) * Math.min(0.05, Math.abs(to - level)); audio.volume = level; if (level === to) { clearInterval(ramp); then?.(); } }, 50);
  }
  function play() {
    if (!wanted || !prefs.on || document.hidden) return;
    if (!now) next();
    // Browsers stay silent until the first tap on a page, so wait for one if need be.
    audio.play().then(() => { misses = 0; fade(prefs.volume); }, e => { if (e.name === "NotAllowedError") addEventListener("pointerup", play, {once: true}); });
  }
  const quiet = () => fade(0, () => audio.pause());
  function draw() {
    $("mute").textContent = prefs.on ? "Sound on" : "Sound off"; $("mute").setAttribute("aria-label", prefs.on ? "Turn the sound off" : "Turn the sound on");
    $("sound-on").textContent = prefs.on ? "Turn off" : "Turn on"; $("sound-next").disabled = !prefs.on; $("volume").value = prefs.volume;
    $("sound-now").innerHTML = prefs.on && now ? `<b>${esc(now.place)}</b><br>${esc(now.where)}` : "Off";
  }
  function flip() { prefs.on = !prefs.on; save(); draw(); if (prefs.on) play(); else quiet(); }
  audio.addEventListener("ended", () => { next(); play(); });
  audio.addEventListener("error", () => { if (++misses < list.length) { next(); play(); } else { $("sound").hidden = $("mute").hidden = true; } });
  document.addEventListener("visibilitychange", () => document.hidden ? audio.pause() : play());
  $("mute").addEventListener("click", flip); $("sound-on").addEventListener("click", flip);
  $("sound-next").addEventListener("click", () => { next(); play(); });
  $("volume").addEventListener("input", e => { prefs.volume = +e.target.value; save(); if (!audio.paused) fade(prefs.volume); });
  const line = s => `<li>${esc(s.place)}, by ${esc(s.by)}. <a href="${s.link}" target="_blank" rel="noopener">${esc(s.licence)}</a></li>`;
  $("credits").innerHTML = `<p>These five places are on the Ministry of the Environment's 100 Soundscapes of Japan:</p><ul>${list.filter(s => s.listed).map(line).join("")}</ul><p>These are in the same spirit, recorded at places that aren't on the list:</p><ul>${list.filter(s => !s.listed).map(line).join("")}</ul><p>All come from radio aporee. They were shortened and evened out in loudness, and some had low rumble removed. The changed versions keep the same licences.</p>`;
  draw();
  return {start() { if (!wanted) { wanted = true; play(); } }, stop() { if (wanted) { wanted = false; quiet(); } }};
})();

// ---- Bot list ----------------------------------------------------------------------------
function drawBots() {
  const line = b => !b.check ? `<p>Edited ${when(b.edited)}</p>`
    : b.check.problems.length ? `<p class="bad-note">Needs fixing before it can play. Edited ${when(b.edited)}</p>`
    : `<p class="good-note">Ready. Edited ${when(b.edited)}${b.last ? `. Last test: won ${b.last.won} of ${b.last.won + b.last.lost + b.last.drawn} against ${esc(b.last.name)}` : ""}</p>`;
  const go = (b, ok) => ok ? `<a class="btn" href="#play-${b.id}">Play against it</a><a class="btn alt" href="#test-${b.id}">Test match</a>` : "";
  $("mybots").innerHTML = mine().map(b => `<div class="bot"><h3>${esc(b.name)}</h3>${line(b)}<div class="opts">${go(b, usable(b))}<a class="btn alt" href="#edit-${b.id}">Edit</a><button class="btn alt" data-del="${b.id}">Delete</button></div></div>`).join("") || `<div class="bot"><h3>No bots yet</h3><p style="margin:0">Choose New bot to add your first one.</p></div>`;
  $("stock").innerHTML = STOCK.map(b => `<div class="bot"><h3>${b.name}</h3><p>${b.about}</p><div class="opts"><a class="btn" href="#play-${b.id}">Play against it</a><button class="btn alt" data-copy="${b.id}">Start a bot from its code</button></div></div>`).join("");
  $("welcome").hidden = !!mine().length;
  const others = account?.others || [];
  $("others").innerHTML = others.length ? `<h2 style="margin-top:32px">Other players' bots</h2>` + others.map(b => `<div class="bot"><h3>${esc(b.name)}</h3><p style="margin:0">By ${esc(b.by)}. Edited ${when(b.edited)}${b.ready ? "" : ". Hasn't passed the checks yet, so it can't join the ladder"}</p></div>`).join("") : "";
  $("where-saved").innerHTML = account ? "Your bots are saved in your account. Other players see their names and when you last edited them, but not their code."
    : "Bots are saved in this browser, on this computer only." + (server ? ` <a href="#account">Sign in</a> to use them anywhere.` : "");
  const n = account ? local().length : 0;
  $("move").hidden = !n;
  $("move").innerHTML = n ? `<div class="panel"><p>${n === 1 ? `${esc(local()[0].name)} is saved in this browser but not` : `${n} bots are saved in this browser but not`} in your account.</p><button class="btn" id="move-them">Add ${n === 1 ? "it" : "them"} to your account</button></div>` : "";
}
$("move").addEventListener("click", async e => {
  if (e.target.id !== "move-them") return;
  e.target.disabled = true; e.target.textContent = "Adding";
  try {
    for (const b of local()) {
      const taken = name => all().some(x => x.name.toLowerCase() === name.toLowerCase());
      let name = b.name.slice(0, 24); for (let i = 2; taken(name); i++) name = b.name.slice(0, 21) + " " + i;
      await push({id: newId()}, {name, code: b.code, check: b.check});
      store.bots = store.bots.filter(x => x !== b); delete store.games[b.id]; save();
    }
    drawBots();
  } catch (err) { drawBots(); $("move").insertAdjacentHTML("beforeend", `<p class="bad-note">${esc(err.message)}</p>`); }
});
let sure = null, seedCode = null;
$("mybots").addEventListener("click", e => {
  const id = e.target.dataset.del; if (!id) return;
  if (sure !== id) { sure = id; e.target.textContent = "Tap again to delete"; setTimeout(() => { if (sure === id) { sure = null; e.target.textContent = "Delete"; } }, 4000); return; }
  sure = null; const b = find(id);
  if (!account) { b.deleted = Date.now(); delete store.games[id]; save(); return drawBots(); }
  e.target.disabled = true; e.target.textContent = "Deleting";
  push(b, {deleted: true}).then(() => { delete store.games[id]; save(); drawBots(); }, err => { drawBots(); $("mybots").insertAdjacentHTML("afterbegin", `<p class="bad-note">${esc(err.message)}</p>`); });
});
$("stock").addEventListener("click", e => { const b = find(e.target.dataset.copy); if (b) { seedCode = b.code; location.hash = "new"; } });

// ---- Editor ------------------------------------------------------------------------------
let editing = null;
function openEditor(b) {
  editing = b;
  $("edit-title").textContent = b ? "Edit " + b.name : "New bot"; drawImprove(b);
  $("bot-name").value = b?.name || ""; $("bot-code").value = b?.code ?? seedCode ?? ""; seedCode = null;
  $("prompt").textContent = FILES.prompt; $("verdict").innerHTML = b?.check?.problems.length ? verdict(b) : "";
  drawVersions(b);
}
let versions = [];
async function drawVersions(b) {
  const at = token; $("versions").innerHTML = ""; versions = [];
  if (!b) return;
  try { versions = account ? (await call("versions?id=" + b.id)).versions : [...b.versions].reverse(); } catch { return; }
  if (at !== token || editing !== b || !versions.length) return;
  $("versions").innerHTML = `<h2 style="margin-top:32px">Earlier versions</h2><p>Loading one puts its script in the box above. Nothing changes until you save.</p>` + versions.map((v, i) => `<p><button class="btn alt" data-v="${i}">Load the version from ${when(v.edited)}</button></p>`).join("");
}
$("versions").addEventListener("click", e => { const v = versions[e.target.dataset.v]; if (v) { $("bot-code").value = v.code; $("bot-code").scrollIntoView({block: "center"}); } });
async function copy(button, text) {
  const was = button.dataset.was ||= button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; }
  catch { button.textContent = "Couldn't copy. Select the text instead"; }
  setTimeout(() => button.textContent = was, 2500);
}
$("copy-prompt").addEventListener("click", e => copy(e.target, FILES.prompt));
const improveText = b => `Here is my Python bot for the board game Onitama. Improve it, and give me the whole script again, not just the changed part.

WHAT I WANT CHANGED
[Describe what you noticed and what it should do instead. For example: "It left its master where I could take it. Before each move, check what the enemy could do next."]
${b.last ? `
HOW IT'S DOING
In its last test it won ${b.last.won}, lost ${b.last.lost} and drew ${b.last.drawn} against ${b.last.name}.
` : ""}
${FILES.prompt.slice(FILES.prompt.indexOf("THE SCRIPT\n")).trim()}

MY BOT AS IT IS NOW
${b.code}`;
function drawImprove(b) {
  const fine = !!b && usable(b);
  $("prompt-box").hidden = !!b; $("improve-box").hidden = !fine; $("improve").textContent = fine ? improveText(b) : "";
}
$("copy-improve").addEventListener("click", e => copy(e.target, improveText(editing)));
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
  if (account) return saveToAccount(name, code, say);
  if (!editing) { editing = {id: newId(), versions: []}; store.bots.push(editing); }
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
  $("edit-title").textContent = "Edit " + name; drawImprove(b);
  $("verdict").innerHTML = verdict(b) + (kept ? "" : `<p class="bad-note">This browser wouldn't save the bot, so it will be lost when you close the page.</p>`);
  drawVersions(b);
});
async function saveToAccount(name, code, say) {
  const at = token, was = editing; let check, b;
  $("save").disabled = true; say("Checking the script in odd positions and a few games.");
  try { check = await Python.ask("check", {name, source: code, rivals: STOCK.map(pair)}); }
  catch (e) { check = {problems: [e.message]}; }
  try { b = await push(was || {id: newId()}, {name, code, check}); }
  catch (e) { $("save").disabled = false; if (at === token) say(`It isn't saved. ${e.message}`); return; }
  $("save").disabled = false;
  if (at !== token) return;
  editing = b; $("edit-title").textContent = "Edit " + b.name; drawImprove(b);
  $("verdict").innerHTML = verdict(b); drawVersions(b);
}

// ---- Ladder -------------------------------------------------------------------------------
async function freshLadder() {
  const at = token;
  try { const d = await call("me"); if (at === token && d.player) { account.ladder = d.ladder; account.others = d.others; drawLadder(); } } catch {}
}
function drawLadder() {
  const l = account.ladder;
  const how = `<details><summary>How the ladder works</summary><p>Bots play 1,000 games against every other player's bots. The champion is the bot whose closest match went best. Everyone else is placed by their result against the champion.</p><p>Bots by the same player don't count against each other. Each player can have up to three places, one for each style of play.</p><p>The ladder updates overnight, Sydney time, if a bot has changed.</p></details>`;
  if (!l) { $("ladder").innerHTML = "<p>The first ladder hasn't been played yet. Any bot you save as ready will join it.</p>" + how; return; }
  const score = r => `${r.won} to ${r.lost}${r.drawn ? `, ${r.drawn} drawn` : ""}`;
  $("ladder").innerHTML = `<p>Updated ${when(l.at)}.${l.checked - l.at > 6e4 ? ` Last checked ${when(l.checked)}, and no bots had changed.` : ""}</p><ol class="ranks">` + l.rows.map((r, i) => `<li class="bot${r.mine ? " mine" : ""}"><span class="place">${i + 1}</span><div><h3>${esc(r.name)}</h3>
    <p>${r.house ? "House bot" : `By ${esc(r.by)}. Edited ${when(r.edited)}`}</p><p>${r.champion ? `<b>Champion.</b> Its closest match was ${score(r)} against ${esc(r.against)}.` : `${score(r)} against ${esc(r.against)}`}</p>${r.changed ? `<p class="bad-note">Its script has changed since. The new one plays in the next update.</p>` : ""}</div></li>`).join("") + "</ol>"
    + (l.rows.length ? "" : "<p>Nobody is on the ladder yet.</p>")
    + (l.notes.length ? `<div class="panel"><h2>Your bots that aren't on it</h2>${l.notes.map(n => `<p><b>${esc(n.name)}.</b> ${esc(n.text)}</p>`).join("")}<p style="margin:0;font-size:15px">Only you can see this.</p></div>` : "") + how;
}

// ---- Account ------------------------------------------------------------------------------
// Emailed links open the site with a code after the #. It goes straight out of the address bar,
// so that nobody passes it on by copying the address.
let ticket = null; // {kind: "invite" or "recovery", code}
let forgetting = false;
function takeTicket() {
  const [, kind, code] = location.hash.match(/^#(invite|recovery)_token=([\w-]+)/) || []; if (!code) return;
  ticket = {kind, code}; forgetting = false; history.replaceState(null, "", "#account");
}
const invited = () => ticket?.kind === "invite";
function drawAccount(problem = "") {
  const box = $("account"), bad = problem && `<p class="bad-note" style="margin-top:12px">${esc(problem)}</p>`;
  const secret = (label, fresh) => `<label class="lab" for="secret">${label}</label><input class="field" id="secret" name="password" type="password" autocomplete="${fresh ? "new-password" : "current-password"}" ${fresh ? 'minlength="8"' : ""} maxlength="200" required>`;
  const address = (label, value = "") => `<label class="lab" for="mail">${label}</label><input class="field" id="mail" name="email" type="email" autocomplete="email" maxlength="254" value="${esc(value)}" required>`;
  const form = (id, fields, button, back = "") => `<form id="${id}">${fields}<p style="margin-top:16px"><button class="btn">${button}</button></p></form><div role="status">${bad}</div>` + (back && `<p style="margin-top:20px"><button class="btn alt" id="switch">${back}</button></p>`);
  if (ticket?.kind === "recovery") {
    $("account-title").textContent = "Choose a new password";
    box.innerHTML = form("reset", secret("New password", true) + `<p style="font-size:15px;margin-top:6px">At least 8 characters. This signs you out everywhere else.</p>`, "Save the password", "Cancel");
    return;
  }
  if (account) {
    const gone = account.bots.filter(b => b.deleted);
    $("account-title").textContent = account.player;
    box.innerHTML = bad + (invited() ? `<p class="bad-note">You're already signed in on this browser. If the invitation is for someone else, sign out first and they can use it here.</p>` : "")
      + `<p class="opts"><button class="btn" id="leave">Sign out</button><a class="btn alt" href="#invite">Invite a friend</a></p>`
      + `<div class="panel"><h2>If you forget your password</h2><p style="overflow-wrap:anywhere">${account.email ? `A link to reset it can be sent to <b>${esc(account.email)}</b>. Other players can't see this address.` : "Add your email address, so that you can be sent a link to reset it. Other players won't see it."}</p>`
      + (account.email ? `<details><summary>Change the address</summary>` : "") + `<form id="email">${address(account.email ? "New email address" : "Your email address")}${secret("Your password")}<p style="margin-top:16px"><button class="btn">Save the address</button></p></form>` + (account.email ? "</details>" : "") + `<div role="status"></div></div>`
      + (gone.length ? `<h2 style="margin-top:32px">Deleted bots</h2><p>Only you can see these.</p>` + gone.map(b => `<div class="bot"><h3>${esc(b.name)}</h3><p>Deleted ${when(b.deleted)}</p><button class="btn alt" data-back="${b.id}">Bring it back</button></div>`).join("") : "");
    return;
  }
  if (forgetting) {
    $("account-title").textContent = "Reset your password";
    box.innerHTML = form("forgot", `<p>Enter the email address on your account. If you were invited by email, it's that one.</p>` + address("Your email address"), "Send me a link", "Back to signing in");
    return;
  }
  const make = !!(invited() || server.empty);
  $("account-title").textContent = make ? "Create an account" : "Sign in";
  box.innerHTML = (server.empty ? "<p>Nobody has an account yet. The first one owns the site and can invite others.</p>" : "")
    + form("enter", `<label class="lab" for="who">Your name</label><input class="field" id="who" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20" required>` + secret("Password", make)
      + (make ? `<p style="font-size:15px;margin-top:6px">At least 8 characters. Other players will see your name.</p>` : ""), make ? "Create the account" : "Sign in")
    + (server.empty ? "" : make ? `<p style="margin-top:20px"><button class="btn alt" id="switch">I already have an account</button></p>`
      : `<p style="margin-top:20px"><button class="btn alt" id="forget">Forgot your password?</button></p><p style="margin-top:20px">New here? Accounts are by invitation. Ask someone who plays here to invite you, then open the link in the email.</p>`);
}
$("account").addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.target, button = form.querySelector("button"), said = $("account").querySelector("[role=status]"), make = !!(invited() || server.empty);
  const password = $("secret")?.value, email = $("mail")?.value.trim();
  button.disabled = true; said.innerHTML = "";
  try {
    if (form.id === "enter") { welcome(await call("enter", {create: make, name: $("who").value, password, invite: ticket?.code})); ticket = null; location.hash = make ? "tutorial" : "bots"; }
    if (form.id === "reset") { welcome(await call("reset", {code: ticket.code, password})); ticket = null; location.hash = "bots"; }
    if (form.id === "email") { account.email = (await call("email", {email, password})).email; drawAccount(); }
    if (form.id === "forgot") {
      await call("forgot", {email}); button.disabled = false;
      said.innerHTML = `<div class="panel"><p style="overflow-wrap:anywhere">If an account uses ${esc(email)}, a link is on its way. Look for “Reset password” from no-reply@netlify.com, and check your spam folder.</p><p style="margin:0">The link works once, for a day. You can ask for another after 15 minutes.</p></div>`;
    }
  } catch (err) { button.disabled = false; said.innerHTML = `<p class="bad-note">${esc(err.message)}</p>`; }
});
$("account").addEventListener("click", async e => {
  const b = e.target; if (b.type !== "submit" || b.form) return;
  if (b.id === "switch") { ticket = null; forgetting = false; return drawAccount(); }
  if (b.id === "forget") { forgetting = true; return drawAccount(); }
  b.disabled = true;
  try {
    if (b.id === "leave") { await call("leave", {}); welcome({player: null}); match = null; location.hash = "bots"; }
    if (b.dataset.back) { await push(account.bots.find(x => x.id === b.dataset.back), {deleted: false}); drawAccount(); }
  } catch (err) { drawAccount(err.message); }
});

// ---- Invitations ----------------------------------------------------------------------------
const WEEK = 7 * 864e5; // how long Netlify's link works
function drawInvites() {
  const state = i => i.player ? `Joined as ${esc(i.player)}` : i.cancelled ? "Cancelled" : Date.now() - i.sent > WEEK ? `Expired. Sent ${when(i.sent)}` : `Waiting for them to join. Sent ${when(i.sent)}`;
  $("invited").innerHTML = account.invites.length ? `<h2 style="margin-top:32px">People you've invited</h2><p>Other players can't see these addresses.</p>` + account.invites.map(i => `<div class="bot"><h3 style="overflow-wrap:anywhere">${esc(i.email)}</h3><p>${state(i)}</p>${i.player || i.cancelled ? "" : `<button class="btn alt" data-cancel="${esc(i.email)}">Cancel the invitation</button>`}</div>`).join("") : "";
}
async function changeInvites(button, path, email, done) {
  button.disabled = true; $("invite-said").innerHTML = "";
  try { account.invites = (await call(path, {email})).invites; drawInvites(); $("invite-said").innerHTML = done; return true; }
  catch (err) { $("invite-said").innerHTML = `<p class="bad-note">${esc(err.message)}</p>`; }
  finally { button.disabled = false; }
}
$("invite").addEventListener("submit", async e => {
  e.preventDefault(); const email = $("invite-email").value.trim();
  if (await changeInvites(e.target.querySelector("button"), "invite", email, `<div class="panel"><h2>Invitation sent</h2><p style="overflow-wrap:anywhere">It's on its way to ${esc(email)}. The link in it works for 7 days.</p><p style="margin:0">Tell them to look for “You have been invited” from no-reply@netlify.com, and to check their spam folder. The email doesn't say who it's from.</p></div>`)) $("invite-email").value = "";
});
$("invited").addEventListener("click", e => { const email = e.target.dataset.cancel; if (email) changeInvites(e.target, "invite/cancel", email, "<p>Cancelled. The link in that email no longer works.</p>"); });

// ---- Tutorial -----------------------------------------------------------------------------
// The words are in index.html. While someone does a step, a strip at the top of the page says
// which one it is and leads back. {on, at} is remembered, so that the tutorial can wait.
const STEPS = [...document.querySelectorAll("[data-step]")], tour = store.tour ||= {on: false, at: 1};
const latest = () => mine().filter(usable).sort((x, y) => y.edited - x.edited)[0];
const withBot = (label, page) => () => { const b = latest(); return b ? [label.replace("%", b.name), page + b.id] : ["Save a bot first", "tutorial-3"]; };
const DO = [
  [() => ["Start a new bot", "new"], "Give your bot a name."],
  [() => ["Go to the prompt", "new"], "Copy the prompt, add your strategy, and send it to a chatbot."],
  [() => latest() ? [`Edit ${latest().name}`, "edit-" + latest().id] : ["Paste in the script", "new"], "Paste the script, then choose Save and check."],
  [withBot("Play against %", "play-"), "Read its reason after each move, and note anything you'd change."],
  [withBot("Improve %", "edit-"), "Copy the prompt, say what to change, and save the new script."],
  [withBot("Test %", "test-"), "Pick an opponent and play 100 games."],
  [() => match?.list.length && !running ? ["Choose a game", "test"] : ["Run a test match first", "tutorial-6"], "Open one of the games worth watching."],
  [() => account ? ["See the ladder", "ladder"] : server ? ["Sign in to join the ladder", "account"] : ["Back to your bots", "bots"], "Your bot joins at the next update, overnight, Sydney time."],
];
function drawTutorial(n) {
  n = STEPS[n - 1] ? n : tour.at; tour.at = n; tour.on = false; save();
  $("step-count").textContent = `Tutorial, step ${n} of ${STEPS.length}`; $("step-title").textContent = STEPS[n - 1].dataset.step;
  STEPS.forEach((s, i) => s.hidden = i !== n - 1);
  const [label, page] = DO[n - 1][0]();
  $("step-go").innerHTML = `<a class="btn" ${page.startsWith("tutorial") ? "" : "data-go"} href="#${page}">${esc(label)}</a>` + (n < STEPS.length ? `<a class="btn alt" href="#tutorial-${n + 1}">Next step</a>` : "") + (n > 1 ? `<a class="btn alt" href="#tutorial-${n - 1}">Back a step</a>` : "");
  $("step-list").innerHTML = STEPS.map((s, i) => `<li>${i === n - 1 ? `<b>${s.dataset.step}</b>` : `<a href="#tutorial-${i + 1}">${s.dataset.step}</a>`}</li>`).join("");
}
$("step-go").addEventListener("click", e => { if ("go" in e.target.dataset) { tour.on = true; save(); } });
function drawTour(page) {
  const n = tour.at; $("tour").hidden = !tour.on || page === "tutorial"; if ($("tour").hidden) return;
  $("tour").innerHTML = `<p><b>Step ${n} of ${STEPS.length}.</b> ${DO[n - 1][1]}</p><div>${n < STEPS.length ? `<a href="#tutorial-${n + 1}">Next step</a>` : ""}<a href="#tutorial-${n}">Read it again</a><button id="tour-close">${n < STEPS.length ? "Close" : "Finish"}</button></div>`;
}
$("tour").addEventListener("click", e => { if (e.target.id === "tour-close") { if (tour.at === STEPS.length) tour.at = 1; tour.on = false; save(); $("tour").hidden = true; } });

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
const ARROW = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
// How a game ended, and how many students ahead or behind the first bot was at its best and worst.
function story(g) {
  const left = {}; for (const side of ["red", "blue"]) left[side] = new Set([g.deal.pieces[side].master, ...g.deal.pieces[side].students]);
  let side = g.deal.to_move, best = 0, worst = 0, taken = false; const foe = g.seat === "red" ? "blue" : "red", master = {red: g.deal.pieces.red.master, blue: g.deal.pieces.blue.master};
  for (const m of g.moves) {
    const them = side === "red" ? "blue" : "red";
    if (m.from) {
      left[side].delete(m.from); left[side].add(m.to); if (master[side] === m.from) master[side] = m.to;
      if (m.to === master[them]) { taken = true; break; } // the game is over, so this isn't a student
      left[them].delete(m.to);
    }
    const lead = left[g.seat].size - left[foe].size; best = Math.max(best, lead); worst = Math.min(worst, lead); side = them;
  }
  return {end: g.failed.length ? "rule" : !g.winner ? "draw" : taken ? "capture" : "temple", best, worst};
}
// Picks a few games that stand out, each with a note saying how.
function highlights(list) {
  const all = list.map((g, i) => ({i, long: g.moves.length, won: g.winner === g.seat, lost: !!g.winner && g.winner !== g.seat, ...story(g)})), picked = [];
  // The game with the highest score gets the note. If several share it, the note says so.
  const add = (group, score, note, only = note) => {
    if (!group.length) return;
    const top = Math.max(...group.map(score)), tied = group.filter(x => score(x) === top), x = tied.find(x => !picked.some(p => p.i === x.i)); if (!x) return;
    const text = group.length === 1 ? only : note; picked.push({i: x.i, note: tied.length > 1 && text === note ? "Joint " + text[0].toLowerCase() + text.slice(1) : text});
  };
  const lost = all.filter(x => x.lost), won = all.filter(x => x.won), by = (group, end) => group.filter(x => x.end === end), short = x => -x.long;
  const students = n => `${n} students`, lead = Math.max(0, ...lost.map(x => x.best)), hole = Math.max(0, ...won.map(x => -x.worst));
  add(by(lost, "capture"), short, "Fastest loss by master capture", "Only loss by master capture");
  add(by(lost, "temple"), short, "Fastest loss at the temple", "Only loss at the temple");
  add(by(lost, "rule"), short, "Fastest loss by breaking a rule", "Only loss by breaking a rule");
  if (lead > 1) add(lost, x => x.best, `Biggest lead thrown away: ${students(lead)}`);
  if (lost.length > 2) add(lost, x => x.long, "Longest fight before losing");
  if (lost.length > 4) { // The middle game among losses that ended the usual way
    const usual = ["capture", "temple", "rule"].map(end => by(lost, end)).sort((x, y) => y.length - x.length)[0].filter(x => !picked.some(p => p.i === x.i)).sort((x, y) => x.long - y.long);
    if (usual.length > 2) picked.push({i: usual[usual.length >> 1].i, note: "Typical loss"});
  }
  if (hole > 1) add(won, x => -x.worst, `Biggest comeback: from ${students(hole)} behind`);
  add([...by(won, "capture"), ...by(won, "temple")], short, "Fastest win", "Only win");
  if (won.length > 2) add(won, x => x.long, "Longest fight before winning");
  add(by(all, "draw"), () => 1, "A draw", "Only draw");
  return picked.map(p => p.note === "Joint a draw" ? {...p, note: "A draw, after 300 moves"} : p);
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
    const best = highlights(list), row = (i, left, text, right) => `<li><button data-i="${i + 1}" aria-label="Replay game ${i + 1}"><span>${left}</span><span>${text}</span><span>${right}</span>${ARROW}</button></li>`;
    const ended = g => !g.winner ? "Drew" : g.winner === g.seat ? "Won" : "Lost";
    if (best.length) h += `<div class="panel"><h2>Games worth watching</h2><p>You make ${esc(a.name)}'s moves and see its reasons.</p><ol class="games">${best.map(({i, note}) => row(i, `Game ${i + 1}`, `<b>${esc(note)}</b>`, `${ended(list[i])}, ${list[i].moves.length} moves`)).join("")}</ol></div>`;
    if (n) h += `<h2 style="margin-top:32px">Every game</h2><p>Losses come first, shortest at the top.</p><ol class="games">` + list.map((g, i) => [g, i]).sort(([x], [y]) => (x.winner === x.seat) - (y.winner === y.seat) || x.moves.length - y.moves.length)
      .map(([g, i]) => row(i, `Game ${i + 1}`, `<b>${ended(g)}.</b> ${esc(why(g))}`, `${g.moves.length} moves`)).join("") + "</ol>";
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
    match.stopped = r.stopped; if (a !== b && !r.stopped && !a.id.startsWith("stock")) { a.last = {name: b.name, won: r.won, lost: r.lost, drawn: r.drawn}; if (account) push(a, {last: a.last}).catch(() => {}); else save(); }
  } catch (e) { match.error = e.message; }
  running = false; $("run").disabled = false; drawMatch();
});

// ---- The board, shared by games and replays --------------------------------------------------
const COL = {red: ["#b84f43","#8b352d","#dd9a8d"], blue: ["#46668e","#2c4666","#94b0cd"]};
function piece(side, master) {
  const [c, d, l] = COL[side];
  return `<svg viewBox="0 0 60 60" aria-hidden="true"><ellipse cx="32" cy="53" rx="${master ? 21 : 16}" ry="4" fill="#0003"/>` + (master
  ? `<path d="M11 52Q15 28 30 24Q45 28 49 52Z" fill="${c}"/><path d="M30 24Q45 28 49 52H34Z" fill="${d}"/><path d="M22 31L30 42L38 31" fill="none" stroke="#fff" stroke-width="3"/><circle cx="30" cy="20" r="9" fill="#efd8c0"/><path d="M8 19Q24 13 30 3Q36 13 52 19Q30 25 8 19Z" fill="#dcc489" stroke="${d}" stroke-width="1.5"/><path d="M30 3Q36 13 52 19Q42 22 32 22Z" fill="#b99a57"/>`
  : `<path d="M16 52Q18 34 30 31Q42 34 44 52Z" fill="${c}"/><path d="M30 31Q42 34 44 52H33Z" fill="${d}"/><circle cx="30" cy="25" r="8" fill="#efd8c0"/><path d="M22 23a8 8 0 0 1 16 0Z" fill="${d}"/><path d="M21 22H39V26H21Z" fill="${l}"/>`) + "</svg>";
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
  $("back").href = "#bots"; $("back").textContent = "Back to bots"; $("play-options").hidden = false; $("which").hidden = true; $("danger").checked = store.danger;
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
  const special = highlights(match.list).find(h => h.i === i); $("which").hidden = !special; if (special) $("which").innerHTML = `<h2>${esc(special.note)}</h2><p style="margin:0">Game ${i + 1} of ${match.list.length}</p>`;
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

// A page opened as a file has no accounts. Everything else on it still works.
(async () => {
  if (location.protocol !== "file:") try { welcome(await call("me")); } catch {}
  if (server) takeTicket();
  route();
})();
}
