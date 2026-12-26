// Checks accounts and saved bots. Run with: npm test
import assert from "node:assert/strict";
import {after, before, test} from "node:test";
import {start} from "../netlify/dev.mjs";

let site;
const mail = {}, open = async () => { site = await start(0, undefined, false, (email, code) => { mail[email] = code; }); };
before(open);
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
const join = (who, name, invite) => who("enter", {create: true, name, password: "battery staple", invite});
let bot;

test("the first account owns the site and later ones need an invitation", async () => {
  assert.equal((await owner("me")).empty, true);
  assert.equal((await owner("enter", {create: true, name: "Ada", password: "short"})).status, 400);
  assert.equal((await owner("enter", {create: true, name: "Ada", password: "correct horse"})).player, "Ada");
  for (const guess of [undefined, "", "0123456789", {}, "../../people/ada"]) assert.equal((await join(stranger, "Eve", guess)).status, 403);
  assert.equal((await stranger("invite", {email: "eve@example.com"})).status, 401);
  assert.equal((await owner("invite", {email: "not an address"})).status, 400);
  const {invites} = await owner("invite", {email: " Bo@Example.com "});
  assert.equal(invites[0].email, "bo@example.com"); assert.equal(invites[0].id, undefined);
  const code = mail["bo@example.com"];
  assert.equal((await join(friend, "ada", code)).status, 409); // the link still works after this
  const joined = await join(friend, "Bo", code);
  assert.equal(joined.player, "Bo"); assert.deepEqual(joined.invites, []);
  assert.equal((await join(stranger, "Eve", code)).status, 403); // but only once
  assert.equal((await stranger("enter", {name: "Eve", password: "battery staple"})).status, 403);
  assert.equal((await owner("me")).invites[0].player, "Bo");
  assert.equal((await owner("invite", {email: "bo@example.com"})).status, 409);
});

test("any player can invite, within limits, and cancel", async () => {
  await friend("invite", {email: "cy@example.com"});
  assert.equal((await owner("invite", {email: "cy@example.com"})).status, 409); // once a day to one address
  assert.equal((await owner("invite/cancel", {email: "cy@example.com"})).status, 404); // not theirs
  assert.equal((await friend("invite/cancel", {email: "cy@example.com"})).invites[0].cancelled, true);
  assert.equal((await join(stranger, "Cy", mail["cy@example.com"])).status, 403);
  for (let i = 0; i < 4; i++) assert.equal((await friend("invite", {email: `f${i}@example.com`})).status, 200);
  assert.equal((await friend("invite", {email: "f5@example.com"})).status, 400);
  const twice = await Promise.all(["Fay", "Fox"].map(name => join(browser(), name, mail["f0@example.com"])));
  assert.equal(twice.filter(t => t.status === 200).length, 1);
});

test("a day later the same address can be sent a new link", async () => {
  const now = Date.now, late = now() + 25 * 36e5, old = mail["f1@example.com"];
  Date.now = () => late;
  try { assert.equal((await owner("invite", {email: "f1@example.com"})).status, 200); } finally { Date.now = now; }
  assert.notEqual(mail["f1@example.com"], old);
  assert.equal((await join(browser(), "Gil", old)).status, 403);
  assert.equal((await join(browser(), "Gil", mail["f1@example.com"])).player, "Gil");
});

test("a failed email leaves nothing behind", async () => {
  const at = globalThis.netlifyIdentityContext; globalThis.netlifyIdentityContext = undefined;
  try { assert.equal((await owner("invite", {email: "hal@example.com"})).status, 503); } finally { globalThis.netlifyIdentityContext = at; }
  assert.equal((await owner("invite", {email: "hal@example.com"})).status, 200);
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
  assert.deepEqual(seen.others, [{name: "Rook", by: "Ada", edited: bot.edited, ready: true}]); assert.deepEqual(seen.bots, []);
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

test("a forgotten password can be reset by email", async () => {
  const pass = "battery staple", bo = browser(), other = browser();
  const link = async email => { mail[email] = ""; assert.deepEqual(await other("forgot", {email}), {status: 200}); return mail[email]; };
  await other("enter", {name: "Bo", password: pass}); assert.equal((await other("me")).email, "bo@example.com");
  assert.equal(await link("nobody@example.com"), ""); // same answer, no email
  assert.equal(await link("f2@example.com"), ""); // invited, but hasn't joined
  const code = await link("BO@example.com".toLowerCase());
  assert.equal((await bo("reset", {code, password: "short"})).status, 400); // the link still works after this
  assert.equal((await bo("enter", {create: true, name: "Zed", password: pass, invite: code})).status, 403); // it isn't an invitation
  assert.equal((await bo("reset", {code, password: "a whole new one"})).player, "Bo");
  assert.equal((await bo("reset", {code, password: "and another one"})).status, 403);
  assert.equal((await bo("me")).player, "Bo"); assert.equal((await other("me")).player, null); // signed out elsewhere
  assert.equal((await other("enter", {name: "Bo", password: pass})).status, 403);
  assert.equal((await other("enter", {name: "Bo", password: "a whole new one"})).player, "Bo");
});

test("the first account can add an address, and change it", async () => {
  const password = "correct horse", ada = browser(); await ada("enter", {name: "Ada", password});
  assert.equal((await stranger("email", {email: "ada@example.com", password})).status, 401);
  assert.equal((await ada("email", {email: "ada@example.com", password: "a wrong guess"})).status, 403);
  assert.equal((await ada("email", {email: "bo@example.com", password})).status, 409); // someone's
  assert.equal((await ada("email", {email: "f2@example.com", password})).status, 409); // invited
  assert.equal((await ada("email", {email: "ada@example.com", password})).email, "ada@example.com");
  assert.equal((await ada("invite", {email: "ada@example.com"})).status, 409);
  await stranger("forgot", {email: "ada@example.com"}); const old = mail["ada@example.com"]; assert.ok(old);
  assert.equal((await ada("email", {email: "new@example.com", password})).status, 200);
  assert.equal((await stranger("reset", {code: old, password: "let me in please"})).status, 403); // the old address no longer counts
  await stranger("forgot", {email: "new@example.com"});
  assert.equal((await stranger("reset", {code: mail["new@example.com"], password})).player, "Ada");
});

// Last, because it moves the storage to a new, empty site.
test("two first accounts at once make only one owner", async () => {
  await site.stop(); await open();
  const got = await Promise.all(["Ann", "Ben", "Cat"].map(name => browser()("enter", {create: true, name, password: "all at the same time"})));
  assert.equal(got.filter(g => g.status === 200).length, 1);
});
