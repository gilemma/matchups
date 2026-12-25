import {respond, route} from "../lib/accounts.mjs";

export default request => respond(route, request);

export const config = {
  path: ["/api/me", "/api/leave", "/api/invite", "/api/invite/cancel", "/api/bot", "/api/versions"],
  rateLimit: {windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"]},
};
