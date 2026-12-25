// Everything that takes a password or a link from an email. This is separate so that password guessing gets a tighter limit.
import {respond, route} from "../lib/accounts.mjs";

export default request => respond(route, request);

export const config = {
  path: ["/api/enter", "/api/forgot", "/api/reset", "/api/email"],
  method: "POST",
  rateLimit: {windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"]},
};
