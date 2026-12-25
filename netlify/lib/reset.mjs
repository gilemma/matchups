// Forgotten passwords. A link goes to the address on the account, and whoever opens it can
// choose a new password.
//
//   emails/<scrambled address>   whose address it is, and Netlify Identity's number for it

import {addressFrom, addressIn, identity, unguessable} from "./identity.mjs";
import {answer, bodyOf, checkPassword, files, goodPassword, keyOf, overview, read, refuse, scramble, scramblePassword, signedIn, startSession} from "./accounts.mjs";

const spot = email => "emails/" + scramble(email);

// Someone who joined by invitation has already shown that the address is theirs.
export const keepEmail = (email, player, id) => files().setJSON(spot(email), {player: keyOf(player), id});
export const emailTaken = async email => !!await read(spot(email));

// Adds or changes the address. It asks for the password, because the address can replace it.
export async function setEmail(request) {
  const person = await signedIn(request), given = await bodyOf(request), email = addressIn(given.email), me = keyOf(person.name);
  if (typeof given.password !== "string" || given.password.length > 200 || !await checkPassword(person, given.password)) refuse(403, "That password isn't right.");
  if (email === person.email) return answer({email});
  const taken = "That address already belongs to an account, or has an invitation waiting.";
  if (!(await files().setJSON(spot(email), {player: me}, {onlyIfNew: true})).modified) refuse(409, taken);
  try {
    const made = await identity("POST", "/admin/users", {email, password: unguessable(), confirm: true});
    if (made.status === 422) refuse(409, taken);
    if (!made.ok) { console.error("Address refused:", made.status); refuse(502, "The address couldn't be saved. Try again later."); }
    await keepEmail(email, me, made.body.id);
    await files().setJSON("people/" + me, {...await read("people/" + me), email});
  } catch (e) { await files().delete(spot(email)); throw e; }
  if (person.email) { // The old address must stop working
    const old = await read(spot(person.email)); await files().delete(spot(person.email));
    if (old?.id) await identity("DELETE", "/admin/users/" + old.id);
  }
  return answer({email});
}

// Says the same thing whether or not anyone has the address, so it can't be used to find out.
export async function forgot(request) {
  const email = addressIn((await bodyOf(request)).email);
  if (await emailTaken(email)) {
    const r = await identity("POST", "/recover", {email});
    if (!r.ok) console.error("Reset email refused:", r.status); // 429: one went out in the last 15 minutes
  }
  return answer({});
}

export async function reset(request) {
  const {code, password} = await bodyOf(request), spent = "This link has expired or already been used. Ask for a new one.";
  if (typeof code !== "string" || !/^[\w-]{10,200}$/.test(code)) refuse(403, spent);
  goodPassword(password); // first, because the link works only once
  const email = await addressFrom("recovery", code, spent), owner = await read(spot(email)), person = owner && await read("people/" + owner.player);
  if (person?.email !== email) refuse(403, spent);
  const changed = {...person, ...await scramblePassword(password), since: Date.now()}; // signs out every other browser
  await files().setJSON("people/" + owner.player, changed);
  return answer(await overview(changed), await startSession(changed));
}
