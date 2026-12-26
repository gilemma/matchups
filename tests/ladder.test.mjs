// Checks who may act as the ladder job, and what players see. Run with: npm test
import assert from "node:assert/strict";
import {generateKeyPairSync, sign} from "node:crypto";
import {after, before, test} from "node:test";
import {start} from "../netlify/dev.mjs";
import {checkJob, version} from "../netlify/lib/ladder.mjs";

const {privateKey, publicKey} = generateKeyPairSync("rsa", {modulusLength: 2048}), stranger = generateKeyPairSync("rsa", {modulusLength: 2048});
const keys = async () => [{...publicKey.export({format: "jwk"}), kid: "k"}];
const good = {iss: "https://token.actions.githubusercontent.com", aud: "https://site.example", nbf: 100, exp: 400, repository: "gilemma/matchups", repository_id: "1511326532",
  ref: "refs/heads/main", workflow_ref: "gilemma/matchups/.github/workflows/ladder.yml@refs/heads/main"};
const pack = x => Buffer.from(JSON.stringify(x)).toString("base64url");
function check(note, {key = privateKey, alg = "RS256", cut} = {}) {
  const text = pack({alg, kid: "k"}) + "." + pack({...good, ...note}), token = text + "." + (cut ? "" : sign("sha256", Buffer.from(text), key).toString("base64url"));
  return checkJob(new Request("https://site.example/api/ladder/work", {headers: {authorization: "Bearer " + token}}), keys, 200);
}

test("only this repository's ladder job gets in", async () => {
  await check({});
  for (const wrong of [{repository: "someone/matchups"}, {repository_id: "1"}, {ref: "refs/pull/1/merge"}, {aud: "https://github.com/gilemma"}, {exp: 150}, {iss: "https://elsewhere.example"},
    {workflow_ref: "gilemma/matchups/.github/workflows/other.yml@refs/heads/main"}]) await assert.rejects(check(wrong), {status: 401}, JSON.stringify(wrong));
  await assert.rejects(check({}, {key: stranger.privateKey}), {status: 401});
  await assert.rejects(check({}, {alg: "none", cut: true}), {status: 401});
  await assert.rejects(checkJob(new Request("https://site.example/api/ladder/work"), keys, 200), {status: 401});
});

let site, invite;
before(async () => { site = await start(0, undefined, true, (email, code) => { invite = code; }); });
after(() => site.stop());
function browser() {
  let cookie = "";
  return async (path, body) => {
    const r = await fetch(site.url + "/api/" + path, {method: body ? "POST" : "GET", headers: {cookie, origin: site.url}, body: body && JSON.stringify(body)});
    cookie = r.headers.get("set-cookie")?.split(";")[0] || cookie; return r.json();
  };
}

test("players see the ladder, and notes on their own bots only", async () => {
  const ada = browser(), bo = browser(), job = browser(), ready = {problems: []};
  await ada("enter", {create: true, name: "Ada", password: "correct horse"});
  await ada("invite", {email: "bo@example.com"});
  await bo("enter", {create: true, name: "Bo", password: "battery staple", invite});
  assert.equal((await ada("me")).ladder, null);
  const {bot} = await ada("bot", {id: "rook", name: "Rook", code: "r1", check: ready});
  await ada("bot", {id: "twin", name: "Twin", code: "t1", check: ready});
  await ada("bot", {id: "broken", name: "Broken", code: "b1", check: {problems: ["No."]}});
  const crow = (await bo("bot", {id: "crow", name: "Crow", code: "c1", check: ready})).bot;
  const work = await job("ladder/work");
  assert.deepEqual(work.bots.map(b => b.id).sort(), ["ada/rook", "ada/twin", "bo/crow"]);
  const row = (id, code, against, won) => ({id, ver: version(code), against, won, lost: 1000 - won, drawn: 0});
  await job("ladder/save", {saved: {results: {}}, ladder: {notes: {"ada/twin": {same: "ada/rook"}},
    rows: [row("ada/rook", "r1", "bo/crow", 700), row("bo/crow", "c1", "ada/rook", 300), row("house/greedy", "g", "ada/rook", 100)]}});
  const {ladder} = await ada("me");
  assert.deepEqual(ladder.rows.map(r => [r.name, r.by, r.won, r.against, r.champion, r.changed]), [["Rook", "Ada", 700, "Crow", true, false], ["Crow", "Bo", 300, "Rook", false, false], ["Greedy", undefined, 100, "Rook", false, undefined]]);
  const note = name => ladder.notes.find(n => n.name === name)?.text;
  assert.match(note("Twin"), /too much like Rook/); assert.match(note("Broken"), /passes the checks/); assert.equal(ladder.notes.length, 2);
  assert.deepEqual((await bo("me")).others.map(b => [b.name, b.ready]).sort(), [["Broken", false], ["Rook", true], ["Twin", true]]);
  await job("ladder/save", {checked: true}); const quiet = (await ada("me")).ladder; // a night with no changes
  assert.equal(quiet.at, ladder.at); assert.ok(quiet.checked >= ladder.checked); assert.deepEqual(quiet.rows, ladder.rows);
  await ada("bot", {id: "rook", edited: bot.edited, name: "Rook", code: "r2", check: ready});
  await bo("bot", {id: "crow", edited: crow.edited, deleted: true});
  const later = await bo("me");
  assert.deepEqual(later.ladder.rows.map(r => [r.name, r.changed]), [["Rook", true], ["Greedy", undefined]]);
  assert.deepEqual(later.ladder.notes, []); assert.ok(!JSON.stringify(later).includes("r2"));
});

test("without GitHub's signature, nobody reads the scripts", async () => {
  const shut = await start();
  try { for (const [method, path] of [["GET", "work"], ["POST", "save"]]) assert.equal((await fetch(shut.url + "/api/ladder/" + path, {method, headers: {authorization: "Bearer a.b.c"}})).status, 401); }
  finally { await shut.stop(); }
});
