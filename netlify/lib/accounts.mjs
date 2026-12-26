// Accounts and saved bots, kept in Netlify's file storage (Blobs).
//
//   people/<player>              name, scrambled password and email address
//   sessions/<scrambled token>   who is signed in on one browser
//   bots/<player>/<bot>          a bot as it is now, deleted ones included
//   old/<player>/<bot>/<time>    every earlier version of its code, never removed
//   settings                     the owner
//   invites/..., opened/...      see invites.mjs
//   emails/...                   see reset.mjs
//   ladder/...                   see ladder.mjs

import {createHash, randomBytes, scrypt, timingSafeEqual} from "node:crypto";
import {promisify} from "node:util";
import {getStore} from "@netlify/blobs";
import {cancelInvite, invitesBy, openInvite, sendInvite} from "./invites.mjs";
import {canPlay, ladderFor} from "./ladder.mjs";
import {forgot, reset, setEmail} from "./reset.mjs";

const DAY = 864e5, SESSION_DAYS = 90, MAX_CODE = 100_000, MAX_BODY = 400_000, MAX_BOTS = 200;
const COOKIE = "onitama";
const stretch = promisify(scrypt);

class Refusal extends Error { constructor(status, message) { super(message); this.status = status; } }
export const refuse = (status, message) => { throw new Refusal(status, message); };
export const answer = (body, headers = {}) => Response.json(body, {headers: {"cache-control": "no-store", ...headers}});

export const files = () => getStore({name: "arena", consistency: "strong"});
export const read = path => files().get(path, {type: "json"});
export const scramble = text => createHash("sha256").update(text).digest("hex");
export const keyOf = name => name.toLowerCase();

export async function under(prefix) {
  const {blobs} = await files().list({prefix});
  return (await Promise.all(blobs.map(b => read(b.key)))).filter(Boolean);
}

// ---- Signing in -------------------------------------------------------------------------
function cookie(token, seconds) {
  return {"set-cookie": `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`};
}
const tokenIn = request => request.headers.get("cookie")?.match(new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]{64})`))?.[1];

async function playerFrom(request) {
  const token = tokenIn(request), session = token && await read("sessions/" + scramble(token));
  const person = session && session.until > Date.now() ? await read("people/" + session.player) : null;
  // A reset password signs out every browser that was signed in before it.
  return person && session.until - SESSION_DAYS * DAY >= (person.since || 0) ? person : null;
}
export const signedIn = async request => await playerFrom(request) || refuse(401, "Sign in first.");

export async function startSession(person) {
  const token = randomBytes(32).toString("hex");
  await files().setJSON("sessions/" + scramble(token), {player: keyOf(person.name), until: Date.now() + SESSION_DAYS * DAY});
  return cookie(token, SESSION_DAYS * 86400);
}

export const goodPassword = password => {
  if (typeof password !== "string" || password.length < 8) refuse(400, "Use at least 8 characters for the password.");
  if (password.length > 200) refuse(400, "Use at most 200 characters for the password.");
};
export async function scramblePassword(password) {
  const salt = randomBytes(16).toString("hex");
  return {salt, hash: (await stretch(password, salt, 64)).toString("hex")};
}
export async function checkPassword(person, password) {
  // Do the slow step either way, so the time taken doesn't show which names exist.
  const given = await stretch(password, person?.salt || "nobody", 64);
  return !!person && timingSafeEqual(given, Buffer.from(person.hash, "hex"));
}

async function signUp(name, password, invite) {
  if (!/^[a-z0-9][a-z0-9 _-]{0,18}[a-z0-9]$/i.test(name)) refuse(400, "Use 2 to 20 letters and numbers for your name.");
  goodPassword(password);
  const settings = await read("settings");
  const invited = settings && await openInvite(invite);
  const person = {name, ...await scramblePassword(password), joined: Date.now(), ...(invited ? {invitedBy: invited.by, email: invited.email} : {})};
  const {modified} = await files().setJSON("people/" + keyOf(name), person, {onlyIfNew: true});
  if (!modified) refuse(409, "Someone already has that name. If it's you, sign in instead.");
  try {
    // The first account owns the site. If two arrive together, only one can.
    if (invited) await invited.use(name);
    else if (!(await files().setJSON("settings", {owner: keyOf(name)}, {onlyIfNew: true})).modified) refuse(403, "You need an invitation to create an account.");
  } catch (e) { await files().delete("people/" + keyOf(name)); throw e; }
  return person;
}

async function signIn(name, password) {
  const person = await read("people/" + keyOf(name));
  if (!await checkPassword(person, password)) refuse(403, "That name and password don't match.");
  return person;
}

export async function enter(request) {
  const {create, name, password, invite} = await bodyOf(request);
  if (typeof name !== "string" || typeof password !== "string" || password.length > 200 || name.length > 60) refuse(400, "Fill in your name and password.");
  const person = create ? await signUp(name.trim(), password, invite) : await signIn(name.trim(), password);
  return answer(await overview(person), await startSession(person));
}

async function leave(request) {
  const token = tokenIn(request);
  if (token) await files().delete("sessions/" + scramble(token));
  return answer({}, cookie("", 0));
}

// ---- What a browser sees when it opens the site ---------------------------------------------
// Other players' bots are named, never shown: their code and reasons are their author's secret.
export async function overview(person) {
  const settings = await read("settings");
  if (!person) return {player: null, empty: !settings};
  const me = keyOf(person.name), everyone = await under("bots/");
  return {
    player: person.name, email: person.email, bots: everyone.filter(b => b.player === me).sort((a, b) => a.made - b.made),
    others: everyone.filter(b => b.player !== me && !b.deleted).map(b => ({name: b.name, by: b.by, edited: b.edited, ready: !!canPlay(b)})).sort((a, b) => b.edited - a.edited),
    ladder: await ladderFor(me, everyone),
    invites: await invitesBy(me),
  };
}

// ---- Bots ---------------------------------------------------------------------------------
const goodId = id => typeof id === "string" && /^[a-z0-9]{4,40}$/.test(id) ? id : refuse(400, "That isn't a bot.");

async function saveBot(request) {
  const person = await signedIn(request), me = keyOf(person.name), given = await bodyOf(request);
  const id = goodId(given.id), path = `bots/${me}/${id}`;
  const found = await files().getWithMetadata(path, {type: "json"}), old = found?.data, now = Date.now();
  if (!old && (await files().list({prefix: `bots/${me}/`})).blobs.length >= MAX_BOTS) refuse(400, `You can keep up to ${MAX_BOTS} bots.`);
  if (old && given.edited !== old.edited) refuse(409, "This bot was changed somewhere else since you opened it. Copy your script, reload this page, then paste it in again.");
  const bot = old ? {...old} : {id, player: me, by: person.name, made: now};

  if ("code" in given) {
    const name = typeof given.name === "string" ? given.name.trim() : "", code = given.code;
    if (!name || name.length > 24) refuse(400, "Give the bot a name of up to 24 characters.");
    if (typeof code !== "string" || !code.trim() || code.length > MAX_CODE) refuse(400, "The script is empty or too long.");
    if (old && old.code !== code) {
      await files().setJSON(`old/${me}/${id}/${old.edited}`, {name: old.name, code: old.code, edited: old.edited});
      delete bot.last;
    }
    if (!old || old.code !== code || old.name !== name) bot.edited = now;
    bot.name = name; bot.code = code;
  }
  for (const part of ["check", "last"]) if (part in given) bot[part] = given[part];
  if ("deleted" in given) { if (given.deleted) bot.deleted = now; else delete bot.deleted; }
  if (!bot.code) refuse(400, "The script is empty or too long.");
  const twin = b => b.id !== id && !b.deleted && b.name.toLowerCase() === bot.name.toLowerCase();
  if (!bot.deleted && (await under(`bots/${me}/`)).some(twin)) refuse(409, `You already have a bot called ${bot.name}. Choose another name.`);

  const {modified} = await files().setJSON(path, bot, found ? {onlyIfMatch: found.etag} : {onlyIfNew: true});
  if (!modified) refuse(409, "This bot was being saved somewhere else at the same moment. Try again.");
  return answer({bot});
}

async function oldVersions(request) {
  const me = keyOf((await signedIn(request)).name), id = goodId(new URL(request.url).searchParams.get("id"));
  return answer({versions: (await under(`old/${me}/${id}/`)).sort((a, b) => b.edited - a.edited)});
}

// ---- Requests ----------------------------------------------------------------------------
export async function bodyOf(request, limit = MAX_BODY) {
  const text = await request.text();
  if (text.length > limit) refuse(413, "That's too big to save.");
  try { const body = JSON.parse(text); if (body && typeof body === "object") return body; } catch {}
  return refuse(400, "The site sent something it shouldn't have. Reload the page.");
}

// Runs one action, and turns a refusal into a message that the page can show.
export async function respond(action, request, fromPage = true) {
  try {
    if (fromPage && request.method !== "GET" && request.headers.get("origin") !== new URL(request.url).origin) refuse(403, "That didn't come from this site.");
    return await action(request);
  } catch (e) {
    if (e instanceof Refusal) return Response.json({error: e.message}, {status: e.status, headers: {"cache-control": "no-store"}});
    console.error(e);
    return Response.json({error: "The site had a problem. Try again in a minute."}, {status: 500});
  }
}

const ACTIONS = {
  "GET /api/me": async request => answer(await overview(await playerFrom(request))),
  "POST /api/enter": enter,
  "POST /api/forgot": forgot,
  "POST /api/reset": reset,
  "POST /api/email": setEmail,
  "POST /api/leave": leave,
  "POST /api/invite": sendInvite,
  "POST /api/invite/cancel": cancelInvite,
  "POST /api/bot": saveBot,
  "GET /api/versions": oldVersions,
};
export const route = request => {
  const action = ACTIONS[`${request.method} ${new URL(request.url).pathname}`];
  return action ? action(request) : refuse(404, "There's nothing here.");
};
