// Invitations. Any player can send one, and it is the only way to get an account after the first.
//
//   invites/<scrambled address>   who was invited, by whom, and the player they became
//   opened/<scrambled link code>  an invitation whose link has been used, so that a
//                                 name that turns out to be taken doesn't waste the link

import {addressFrom, addressIn, identity} from "./identity.mjs";
import {emailTaken, keepEmail} from "./reset.mjs";
import {bodyOf, answer, files, keyOf, read, refuse, scramble, signedIn, under} from "./accounts.mjs";

const DAY = 864e5, EACH = 5, EVERYONE = 20; // invitations a day
const SPENT = "This invitation has expired, been cancelled or already been used. Ask for a new one.";

const shown = i => ({email: i.email, sent: i.sent, player: i.player, cancelled: !!i.cancelled});
export const invitesBy = async me => (await under("invites/")).filter(i => i.by === me).sort((a, b) => b.sent - a.sent).map(shown);

export async function sendInvite(request) {
  const me = keyOf((await signedIn(request)).name), email = addressIn((await bodyOf(request)).email), path = "invites/" + scramble(email);
  const found = await files().getWithMetadata(path, {type: "json"}), old = found?.data, now = Date.now();
  if (old?.player || await emailTaken(email)) refuse(409, "That person already has an account.");
  // One a day to an address also means that each saved invitation counts once towards today's limits.
  if (old && old.sent > now - DAY) refuse(409, "That address was already sent an invitation in the last day. Ask them to check their spam folder.");
  const today = (await under("invites/")).filter(i => i.sent > now - DAY);
  if (today.filter(i => i.by === me).length >= EACH) refuse(400, `You can send ${EACH} invitations a day. Try again tomorrow.`);
  if (today.length >= EVERYONE) refuse(400, "The site has sent all the invitations it can for today. Try again tomorrow.");

  const invite = {email, by: me, sent: now};
  const {modified, etag} = await files().setJSON(path, invite, found ? {onlyIfMatch: found.etag} : {onlyIfNew: true});
  if (!modified) refuse(409, "Someone else is inviting that person right now.");
  try {
    if (old?.id) await identity("DELETE", "/admin/users/" + old.id); // or it won't send a second email
    const sent = await identity("POST", "/invite", {email});
    if (!sent.ok) { console.error("Invitation refused:", sent.status); refuse(502, "The email couldn't be sent. Check the address, or try again later."); }
    await files().setJSON(path, {...invite, id: sent.body.id}, {onlyIfMatch: etag});
  } catch (e) {
    if (old) await files().setJSON(path, old); else await files().delete(path);
    throw e;
  }
  return answer({invites: await invitesBy(me)});
}

export async function cancelInvite(request) {
  const me = keyOf((await signedIn(request)).name), path = "invites/" + scramble(addressIn((await bodyOf(request)).email));
  const found = await files().getWithMetadata(path, {type: "json"}), invite = found?.data;
  if (invite?.by !== me) refuse(404, "You haven't invited that address.");
  if (invite.player) refuse(409, `They've already joined, as ${invite.player}.`);
  // The cancelled one is kept, so that cancelling isn't a way round the daily limits.
  const {modified} = await files().setJSON(path, {...invite, cancelled: true}, {onlyIfMatch: found.etag});
  if (!modified) refuse(409, "That invitation just changed. Reload the page.");
  return answer({invites: await invitesBy(me)});
}

// Finds the invitation behind a link. Netlify accepts each link once, and proves which address
// it went to. An address nobody here invited is refused, even if Netlify knows it.
export async function openInvite(code) {
  if (typeof code !== "string" || !/^[\w-]{10,200}$/.test(code)) refuse(403, "You need an invitation to create an account. Any player can send you one.");
  const mark = "opened/" + scramble(code);
  let email = (await read(mark))?.email;
  if (!email) {
    email = await addressFrom("signup", code, SPENT);
    await files().setJSON(mark, {email});
  }
  const path = "invites/" + scramble(email), found = await files().getWithMetadata(path, {type: "json"});
  if (!found || found.data.cancelled || found.data.player) refuse(403, SPENT);
  return {by: found.data.by, email, use: async player => {
    if (!(await files().setJSON(path, {...found.data, player}, {onlyIfMatch: found.etag})).modified) refuse(403, SPENT);
    await keepEmail(email, player, found.data.id);
  }};
}
