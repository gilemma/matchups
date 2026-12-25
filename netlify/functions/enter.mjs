// Signing in and signing up. This is separate so that password guessing gets a tighter limit.
import {enter, respond} from "../lib/accounts.mjs";

export default request => respond(enter, request);

export const config = {
  path: "/api/enter",
  method: "POST",
  rateLimit: {windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"]},
};
