// Runs the built site and its accounts on this computer, for trying out and for tests.
//     node netlify/dev.mjs            keeps nothing once it stops
// Invitations are printed here instead of being emailed.
import {randomBytes, randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {mkdtemp, readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {setEnvironmentContext} from "@netlify/blobs";
import {BlobsServer} from "@netlify/blobs/server";
import * as api from "./functions/api.mjs";
import * as enter from "./functions/enter.mjs";
import * as ladder from "./functions/ladder.mjs";
import {respond} from "./lib/accounts.mjs";
import {job} from "./lib/ladder.mjs";

// Stands in for the parts of Netlify Identity that invitations use.
async function fakeIdentity(post) {
  const users = [], token = "local";
  const web = createServer(async (q, r) => {
    const parts = []; for await (const p of q) parts.push(p);
    const body = parts.length ? JSON.parse(Buffer.concat(parts)) : {}, say = (status, body) => r.writeHead(status, {"content-type": "application/json"}).end(JSON.stringify(body));
    if (q.url === "/verify") {
      const user = users.find(u => u.code && u.code === body.token); if (!user || !body.password) return say(404, {msg: "Confirmation token not found"});
      user.code = ""; return say(200, {access_token: `x.${Buffer.from(JSON.stringify({email: user.email})).toString("base64url")}.x`});
    }
    if (q.headers.authorization !== "Bearer " + token) return say(401, {});
    if (q.method === "DELETE") { const i = users.findIndex(u => q.url === "/admin/users/" + u.id); if (i >= 0) users.splice(i, 1); return say(i < 0 ? 404 : 200, {}); }
    if (users.some(u => u.email === body.email)) return say(422, {msg: "Email address already registered by another user"});
    const user = {id: randomUUID(), email: body.email, code: randomBytes(16).toString("base64url")}; users.push(user); post(user.email, user.code); say(200, {id: user.id, email: user.email});
  });
  await new Promise(done => web.listen(0, "127.0.0.1", done));
  globalThis.netlifyIdentityContext = {url: `http://127.0.0.1:${web.address().port}`, token};
  return web;
}

// `openLadder` lets tests play the part of the ladder job without GitHub's signature.
export async function start(port = 0, page = fileURLToPath(new URL("../web/onitama.html", import.meta.url)), openLadder = false, post = () => {}) {
  const mail = await fakeIdentity(post);
  const blobs = new BlobsServer({directory: await mkdtemp(join(tmpdir(), "onitama-")), token: "local"});
  // This stand-in checks and then writes, so two saves at once could both count as the first.
  // Netlify's real storage doesn't allow that. Taking turns here gives the same result.
  const put = blobs.put.bind(blobs); let turn = Promise.resolve();
  blobs.put = request => turn = turn.catch(() => {}).then(() => put(request));
  const {port: blobPort} = await blobs.start(), url = `http://localhost:${blobPort}`;
  setEnvironmentContext({edgeURL: url, uncachedEdgeURL: url, siteID: "local", token: "local"});
  const web = createServer(async (q, r) => {
    const address = `http://${q.headers.host}${q.url}`, path = new URL(address).pathname;
    const sound = path.match(/^\/sounds\/(\w+\.mp3)$/);
    if (sound) return r.writeHead(200, {"content-type": "audio/mpeg"}).end(await readFile(new URL("../web/sounds/" + sound[1], import.meta.url)));
    if (!path.startsWith("/api/")) return r.writeHead(200, {"content-type": "text/html; charset=utf-8"}).end(await readFile(page));
    const parts = []; for await (const p of q) parts.push(p);
    const request = new Request(address, {method: q.method, headers: q.headers, ...(q.method === "GET" ? {} : {body: Buffer.concat(parts)})});
    const answer = await (openLadder && path.startsWith("/api/ladder/") ? {default: r => respond(r => job(r, () => {}), r, false)}
      : ladder.config.path.includes(path) ? ladder : path === enter.config.path && q.method === "POST" ? enter : api).default(request);
    r.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise(done => web.listen(port, "127.0.0.1", done));
  return {url: `http://127.0.0.1:${web.address().port}`, stop: async () => { for (const s of [web, mail]) { s.closeAllConnections(); s.close(); } await blobs.stop(); }};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {url} = await start(8888, undefined, false, (email, code) => console.log(`Invitation for ${email}: ${url}/#invite_token=${code}`));
  console.log("Open", url);
}
