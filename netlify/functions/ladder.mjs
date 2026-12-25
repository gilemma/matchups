// Only the nightly job on GitHub uses this. See ladder/run.py.
import {respond} from "../lib/accounts.mjs";
import {job} from "../lib/ladder.mjs";

export default request => respond(r => job(r), request, false);

export const config = {path: ["/api/ladder/work", "/api/ladder/save"]};
