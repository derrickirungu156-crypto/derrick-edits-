import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../scripts/serve.mjs";

function withServer(fn) {
  return new Promise((resolve, reject) => {
    const server = createServer().listen(0, "127.0.0.1", async () => {
      try { await fn(`http://127.0.0.1:${server.address().port}`); resolve(); }
      catch (error) { reject(error); }
      finally { server.close(); }
    });
  });
}

test("serves index.html at /", () => withServer(async (base) => {
  const response = await fetch(`${base}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
}));

test("supports byte ranges", () => withServer(async (base) => {
  const full = await (await fetch(`${base}/timeline.js`)).text();
  const response = await fetch(`${base}/timeline.js`, { headers: { Range: "bytes=0-9" } });
  assert.equal(response.status, 206);
  assert.equal(await response.text(), full.slice(0, 10));
  assert.match(response.headers.get("content-range"), /^bytes 0-9\//);
}));

test("rejects path traversal and unknown files", () => withServer(async (base) => {
  assert.equal((await fetch(`${base}/nope.txt`)).status, 404);
  const traversal = await fetch(`${base}/%2e%2e/%2e%2e/etc/passwd`);
  assert.ok([403, 404].includes(traversal.status));
}));
