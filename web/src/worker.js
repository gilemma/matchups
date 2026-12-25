// Runs Python away from the page, so that a slow bot can't freeze it.
import {loadPyodide} from "{{PYODIDE}}pyodide.mjs";
const given = new Promise(done => self.addEventListener("message", e => done(e.data.files), {once: true}));
const ready = (async () => {
  const python = await loadPyodide({indexURL: "{{PYODIDE}}", stdout: () => {}, stderr: () => {}});
  const files = await given;
  python.FS.mkdirTree("/site/core");
  for (const [path, text] of Object.entries(files)) python.FS.writeFile("/site/" + path, text);
  python.runPython("import sys; sys.path.insert(0, '/site'); import arena");
  const arena = python.pyimport("arena");
  arena.beat = name => postMessage({beat: name});
  arena.progress = text => postMessage({progress: JSON.parse(text)});
  return arena;
})();
self.addEventListener("message", async e => {
  if (e.data.files) return;
  try {
    const arena = await ready;
    postMessage({id: e.data.id, ...JSON.parse(arena.handle(e.data.ask, JSON.stringify(e.data.with)))});
  } catch (error) { postMessage({id: e.data.id, broken: String(error)}); }
});
ready.then(() => postMessage({ready: true}), error => postMessage({failed: String(error)}));
