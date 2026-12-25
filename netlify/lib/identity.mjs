// Netlify Identity sends the site's emails and makes the links in them. It does nothing else here:
// accounts, passwords and signing in are in accounts.mjs, and nobody ever signs in to Identity.

import {randomBytes} from "node:crypto";
import {refuse} from "./accounts.mjs";

export async function identity(method, path, body) {
  const at = globalThis.netlifyIdentityContext; // Netlify gives this to functions once Identity is on
  if (!at?.url || !at.token) { console.error("Netlify Identity isn't turned on."); refuse(503, "The site can't send emails yet. Its owner can switch that on in Netlify."); }
  const open = path === "/verify" || path === "/recover"; // these two don't take the owner's token
  const r = await fetch(at.url + path, {method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000),
    headers: {"content-type": "application/json", ...(open ? {} : {authorization: "Bearer " + at.token})}});
  return {status: r.status, ok: r.ok, body: await r.json().catch(() => ({}))};
}

export const unguessable = () => randomBytes(24).toString("hex");

// Uses up the code from an emailed link, and returns the address it was sent to.
export async function addressFrom(type, code, spent) {
  const r = await identity("POST", "/verify", {type, token: code, ...(type === "signup" ? {password: unguessable()} : {})});
  if (r.status >= 500 || r.status === 429) refuse(503, "The link can't be checked right now. Try again in a minute.");
  if (!r.ok) refuse(403, spent);
  return JSON.parse(Buffer.from(r.body.access_token.split(".")[1], "base64url")).email.toLowerCase();
}

export function addressIn(given) {
  const email = typeof given === "string" ? given.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@<>"',;:]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email) ? email : refuse(400, "That doesn't look like an email address.");
}
