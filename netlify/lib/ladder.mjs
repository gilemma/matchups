// The ladder: what the nightly job on GitHub may read and write, and what players see.
//
//   ladder/saved   match results by script version, so that only new matches are played
//   ladder/table   the finished ladder
//   ladder/checked when the job last looked, even if no bot had changed

import {createHash, createPublicKey, verify} from "node:crypto";
import {answer, bodyOf, files, read, refuse, under} from "./accounts.mjs";

const GITHUB = "https://token.actions.githubusercontent.com";
const JOB = {repository: "gilemma/matchups", repository_id: "1511326532", ref: "refs/heads/main",
  workflow_ref: "gilemma/matchups/.github/workflows/ladder.yml@refs/heads/main"};
const HOUSE = {"house/greedy": "Greedy"};

export const version = code => createHash("sha256").update(code).digest("hex").slice(0, 32);
const idOf = b => `${b.player}/${b.id}`;
export const canPlay = b => !b.deleted && b.check && !b.check.problems?.length;

let keys = null; // GitHub's public keys, fetched once for as long as this function stays awake
const githubKeys = async fresh => keys = !fresh && keys || (await (await fetch(GITHUB + "/.well-known/jwks")).json()).keys;

// GitHub signs a short note for each job. Only this repository's own ladder job, on main, gets in.
export async function checkJob(request, find = githubKeys, now = Date.now() / 1000) {
  const no = () => refuse(401, "Only the ladder job can do that.");
  const parts = (request.headers.get("authorization") || "").replace(/^Bearer /, "").split(".");
  if (parts.length !== 3) no();
  let head, note;
  try { [head, note] = parts.slice(0, 2).map(p => JSON.parse(Buffer.from(p, "base64url"))); } catch { no(); }
  if (head?.alg !== "RS256") no();
  const match = list => list.find(k => k.kid === head.kid && k.kty === "RSA");
  const key = match(await find(false)) || match(await find(true));
  if (!key || !verify("sha256", Buffer.from(parts[0] + "." + parts[1]), createPublicKey({key, format: "jwk"}), Buffer.from(parts[2], "base64url"))) no();
  if (note.iss !== GITHUB || note.aud !== new URL(request.url).origin || !(note.exp > now) || !(note.nbf <= now + 60)) no();
  for (const k in JOB) if (String(note[k]) !== JOB[k]) no();
}

// Everything the job needs, scripts included. Nobody else may see this.
async function work() {
  const bots = (await under("bots/")).filter(canPlay);
  return answer({bots: bots.map(b => ({id: idOf(b), by: b.player, ver: version(b.code), code: b.code})), saved: await read("ladder/saved") || {}});
}
async function save(request) {
  const {saved, ladder} = await bodyOf(request, 5_000_000);
  if (saved) await files().setJSON("ladder/saved", saved);
  if (ladder) await files().setJSON("ladder/table", {...ladder, at: Date.now()});
  await files().setJSON("ladder/checked", {at: Date.now()});
  return answer({});
}
export async function job(request, check = checkJob) {
  await check(request);
  const path = new URL(request.url).pathname;
  if (path === "/api/ladder/work" && request.method === "GET") return work();
  if (path === "/api/ladder/save" && request.method === "POST") return save(request);
  return refuse(404, "There's nothing here.");
}

// What a signed-in player sees: names, scores and edit times, and notes on their own bots only.
export async function ladderFor(player, everyone) {
  const table = await read("ladder/table");
  if (!table) return null;
  const known = new Map(everyone.map(b => [idOf(b), b]));
  const name = id => HOUSE[id] || known.get(id)?.name || "a deleted bot";
  const rows = table.rows.filter(r => HOUSE[r.id] || known.get(r.id) && !known.get(r.id).deleted).map(r => {
    const b = known.get(r.id);
    return {name: name(r.id), against: name(r.against), won: r.won, lost: r.lost, drawn: r.drawn, champion: r === table.rows[0],
      ...(b ? {by: b.by, edited: b.edited, changed: version(b.code) !== r.ver, mine: b.player === player} : {house: true})};
  });
  const notes = everyone.filter(b => b.player === player && !b.deleted).flatMap(b => {
    const n = table.notes[idOf(b)], ranked = table.rows.some(r => r.id === idOf(b));
    const text = !canPlay(b) ? "It can't join until it passes the checks. Edit it on your Bots page to see what's wrong."
      : n?.problem ? n.problem : n?.same ? `It plays too much like ${name(n.same)}, which did better. A player gets one place for each style.`
      : n?.full ? "Three of your bots did better, and a player gets three places."
      : ranked ? "" : "It's new. It joins at the next update.";
    return text ? [{name: b.name, text}] : [];
  });
  return {at: table.at, checked: (await read("ladder/checked"))?.at, rows, notes};
}
