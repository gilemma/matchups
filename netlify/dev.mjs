// Runs the built site and its accounts on this computer, for trying out and for tests.
//     node netlify/dev.mjs            keeps nothing once it stops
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

// `openLadder` lets tests play the part of the ladder job without GitHub's signature.
export async function start(port = 0, page = fileURLToPath(new URL("../web/onitama.html", import.meta.url)), openLadder = false) {
  const blobs = new BlobsServer({directory: await mkdtemp(join(tmpdir(), "onitama-")), token: "local"});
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
  return {url: `http://127.0.0.1:${web.address().port}`, stop: async () => { web.closeAllConnections(); web.close(); await blobs.stop(); }};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log("Open", (await start(8888)).url);
