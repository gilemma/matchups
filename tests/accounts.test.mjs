// Checks accounts and saved bots. Run with: npm test
import assert from "node:assert/strict";
import {after, before, test} from "node:test";
import {start} from "../netlify/dev.mjs";

let site;
before(async () => { site = await start(); });
after(() => site.stop());

function browser() {
  let cookie = "";
  return async (path, body, headers = {}) => {
    const r = await fetch(site.url + "/api/" + path, {method: body ? "POST" : "GET", headers: {cookie, origin: site.url, ...headers}, body: body && JSON.stringify(body)});
    const set = r.headers.get("set-cookie"); if (set) { cookie = set.split(";")[0]; assert.match(set, /HttpOnly; Secure; SameSite=Strict/); }
    return {status: r.status, ...await r.json()};
  };
}
const owner = browser(), friend = browser(), stranger = browser();
let invite, bot;

test("the first account owns the site and later ones need the code", async () => {
  assert.equal((await owner("me")).empty, true);
  assert.equal((await owner("enter", {create: true, name: "Ada", password: "short"})).status, 400);
  const made = await owner("enter", {create: true, name: "Ada", password: "correct horse"});
  assert.equal(made.player, "Ada"); invite = made.invite; assert.ok(invite);
  assert.equal((await stranger("enter", {create: true, name: "Eve", password: "let me in please"})).status, 403);
  assert.equal((await friend("enter", {create: true, name: "ada", password: "something else", invite})).status, 409);
  const joined = await friend("enter", {create: true, name: "Bo", password: "battery staple", invite: ` ${invite.toUpperCase()} `});
  assert.equal(joined.player, "Bo"); assert.equal(joined.invite, undefined);
  assert.equal((await friend("invite", {})).status, 403);
});

test("signing in", async () => {
  assert.equal((await stranger("enter", {name: "Ada", password: "wrong password"})).status, 403);
  assert.equal((await stranger("enter", {name: "Nobody", password: "wrong password"})).status, 403);
  assert.equal((await stranger("me")).player, null);
  assert.equal((await stranger("bot", {id: "babcd", name: "x", code: "x"})).status, 401);
  const phone = browser(); assert.equal((await phone("enter", {name: "ADA", password: "correct horse"})).player, "Ada");
  await phone("leave", {}); assert.equal((await phone("me")).player, null);
  assert.equal((await owner("me")).player, "Ada");
});

test("other sites can't act for someone", async () => {
  assert.equal((await owner("leave", {}, {origin: "https://elsewhere.example"})).status, 403);
  assert.equal((await owner("leave", {}, {origin: "null"})).status, 403); // where bots run
});

test("bots are saved, and earlier versions are kept", async () => {
  bot = (await owner("bot", {id: "bot1", name: "Rook", code: "one", check: {problems: []}})).bot;
  const again = await owner("bot", {id: "bot1", edited: bot.edited, last: {won: 1}});
  assert.equal(again.bot.edited, bot.edited); // a test result isn't an edit
  await new Promise(r => setTimeout(r, 5));
  const second = await owner("bot", {id: "bot1", edited: bot.edited, name: "Rook", code: "two"});
  assert.ok(second.bot.edited > bot.edited); assert.equal(second.bot.last, undefined);
  assert.equal((await owner("bot", {id: "bot1", edited: bot.edited, name: "Rook", code: "three"})).status, 409);
  assert.equal((await owner("bot", {id: "bot2", name: "rook", code: "x"})).status, 409);
  assert.equal((await owner("bot", {id: "../x", name: "y", code: "x"})).status, 400);
  assert.deepEqual((await owner("versions?id=bot1")).versions.map(v => v.code), ["one"]);
  bot = second.bot;
});

test("other players see a bot's name and edit time, and nothing else", async () => {
  const seen = await friend("me");
  assert.deepEqual(seen.others, [{name: "Rook", by: "Ada", edited: bot.edited}]); assert.deepEqual(seen.bots, []);
  assert.deepEqual((await friend("versions?id=bot1")).versions, []);
  await friend("bot", {id: "bot1", name: "Mine", code: "theirs"}); // same id, still a separate bot
  assert.equal((await owner("me")).bots[0].code, "two");
});

test("a deleted bot is hidden from others and can come back", async () => {
  await owner("bot", {id: "bot1", edited: bot.edited, deleted: true});
  assert.deepEqual((await friend("me")).others, []);
  assert.ok((await owner("me")).bots[0].deleted);
  await owner("bot", {id: "bot3", name: "Rook", code: "new"});
  assert.equal((await owner("bot", {id: "bot1", edited: bot.edited, deleted: false})).status, 409); // name now taken
});

// Last, because it moves the storage to a new, empty site.
test("two first accounts at once make only one owner", async () => {
  await site.stop(); site = await start();
  const got = await Promise.all(["Ann", "Ben", "Cat"].map(name => browser()("enter", {create: true, name, password: "all at the same time"})));
  assert.equal(got.filter(g => g.status === 200).length, 1);
});
