import assert from "node:assert/strict";
import test from "node:test";
import { createR2PhotoUploadClient } from "../scripts/lib/r2-photo-upload-client.mjs";
import { uploadError } from "../src/lib/upload-lifecycle.ts";

const session = {
  id: "10000000-0000-4000-8000-000000000003",
  tenant_id: "10000000-0000-4000-8000-000000000001",
  gallery_id: "10000000-0000-4000-8000-000000000002",
  storage_provider: "r2",
  state: "reserved",
  byte_size: 3,
  content_type: "image/png",
  r2_multipart_state: null,
};

function setup({ json = {}, failPut = false, authorizationUrl = "https://bucket.r2.cloudflarestorage.com/object" } = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ kind: "fetch", url, options });
    const body = JSON.parse(options.body);
    if (url.endsWith("/authorization")) return Response.json({
      url: authorizationUrl, method: "PUT", headers: { "Content-Type": "image/png" },
    });
    if (url.endsWith("/confirmation")) return Response.json({ photoId: session.id });
    if (url.endsWith("/multipart")) return Response.json(json[body.operation] ?? { uploadId: session.id, parts: [], photoId: session.id, canceled: true });
    throw new Error(`Unexpected URL ${url}`);
  };
  class FakeXHR {
    upload = {};
    headers = {};
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    send(body) {
      calls.push({ kind: "xhr", method: this.method, url: this.url, headers: this.headers, body });
      queueMicrotask(() => {
        this.upload.onprogress?.({ loaded: body.size, total: body.size, lengthComputable: true });
        if (failPut) { this.status = 412; this.onerror?.(); return; }
        this.status = 200;
        this.onload?.();
      });
    }
  }
  const client = createR2PhotoUploadClient({ fetcher, xhrFactory: () => new FakeXHR() });
  return { client, calls };
}

test("new small R2 uploads use an abortable single-part multipart session", async () => {
  const { client, calls } = setup({ json: {
    start: { uploadId: session.id },
    listParts: { parts: [] },
    signPart: { url: "https://bucket.r2.cloudflarestorage.com/part", method: "PUT", partNumber: 1, byteSize: 3 },
    complete: { photoId: session.id },
  } });
  await client.send(session, new Blob([new Uint8Array(3)], { type: "image/png" }));
  const operations = calls.filter(call => call.kind === "fetch")
    .map(call => call.url.endsWith("/multipart") ? JSON.parse(call.options.body).operation : call.url.split("/").at(-1));
  assert.deepEqual(operations, ["start", "listParts", "signPart", "complete"]);
  assert.equal(calls.some(call => call.url?.endsWith("/authorization")), false);
});

test("legacy direct resume obtains a scoped signature, sends bytes, and confirms", async () => {
  const { client, calls } = setup();
  const progress = [];
  await client.resume(session, new Blob([new Uint8Array(3)], { type: "image/png" }), value => progress.push(value));
  assert.deepEqual(calls.map(call => call.kind === "xhr" ? "put" : call.url.split("/").at(-1)), [
    "authorization", "put", "confirmation",
  ]);
  assert.equal(calls.find(call => call.kind === "xhr").headers["Content-Type"], "image/png");
  assert.deepEqual(progress, [3]);
});

test("multipart client uploads only missing parts and completes the reservation", async () => {
  const partBytes = 8 * 1024 * 1024;
  const { client, calls } = setup({ json: {
    start: { uploadId: session.id },
    listParts: { parts: [{ partNumber: 1, byteSize: partBytes, etag: '"part-1"' }] },
    signPart: { url: "https://bucket.r2.cloudflarestorage.com/part", method: "PUT", partNumber: 2, byteSize: 1 },
    complete: { photoId: session.id },
  } });
  const file = new Blob([new Uint8Array(partBytes + 1)], { type: "image/png" });
  await client.send({ ...session, byte_size: file.size }, file);
  const operations = calls.filter(call => call.kind === "fetch" && call.url.endsWith("/multipart"))
    .map(call => JSON.parse(call.options.body).operation);
  assert.deepEqual(operations, ["start", "listParts", "signPart", "complete"]);
  const put = calls.find(call => call.kind === "xhr");
  assert.equal(put.body.size, 1);
});

test("multipart resume does not start a second storage upload", async () => {
  const { client, calls } = setup({ json: {
    listParts: { parts: [{ partNumber: 1, byteSize: 3, etag: '"part-1"' }] },
    complete: { photoId: session.id },
  } });
  await client.resume({ ...session, r2_multipart_state: "started" }, new Blob([new Uint8Array(3)], { type: "image/png" }));
  const operations = calls.filter(call => call.kind === "fetch" && call.url.endsWith("/multipart"))
    .map(call => JSON.parse(call.options.body).operation);
  assert.deepEqual(operations, ["listParts", "complete"]);
});

test("direct resume without a file only attempts server confirmation", async () => {
  const { client, calls } = setup();
  await client.resume(session);
  assert.deepEqual(calls.map(call => call.kind === "xhr" ? "put" : call.url.split("/").at(-1)), ["confirmation"]);
});

test("direct resume confirms an object after a lost or rejected PUT response", async () => {
  const { client, calls } = setup({ failPut: true });
  await client.resume(session, new Blob([new Uint8Array(3)], { type: "image/png" }));
  assert.deepEqual(calls.map(call => call.kind === "xhr" ? "put" : call.url.split("/").at(-1)), [
    "authorization", "put", "confirmation",
  ]);
});

test("direct upload refuses a signed URL outside the Cloudflare R2 endpoint", async () => {
  const { client, calls } = setup({ authorizationUrl: "https://attacker.example.test/upload" });
  await assert.rejects(client.resume(session, new Blob([new Uint8Array(3)], { type: "image/png" })), {
    message: "R2_MULTIPART_UNAVAILABLE",
  });
  assert.equal(calls.some(call => call.kind === "xhr"), false);
});

test("direct cancellation reports a held reservation instead of claiming success", async () => {
  const { client } = setup({ json: { cancel: { canceled: false } } });
  await assert.rejects(client.cancel(session), { message: "UPLOAD_CANCELLATION_PENDING" });
});

test("a held direct cancellation has a clear user-facing explanation", () => {
  assert.match(uploadError("UPLOAD_CANCELLATION_PENDING"), /cota foi mantida/);
});
