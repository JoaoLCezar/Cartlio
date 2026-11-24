import assert from "node:assert/strict";
import test from "node:test";
import { handleR2MultipartOperation } from "../scripts/lib/r2-multipart-operation-handler.mjs";

const ids = {
  tenantId: "10000000-0000-4000-8000-000000000001",
  galleryId: "10000000-0000-4000-8000-000000000002",
  uploadId: "10000000-0000-4000-8000-000000000003",
};

function fixture(overrides = {}) {
  const calls = [];
  const workflow = Object.fromEntries(["start", "listParts", "signPart", "complete", "cancel"].map(name => [name, async value => {
    calls.push([name, value]);
    return ({ start: { uploadId: ids.uploadId }, listParts: [{ partNumber: 1 }], signPart: { url: "https://signed.test" }, complete: ids.uploadId, cancel: true })[name];
  }]));
  return { calls, workflow: { ...workflow, ...overrides } };
}

async function body(response) { return { status: response.status, body: await response.json() }; }

test("multipart operation handler dispatches bounded action inputs and returns no-store responses", async () => {
  for (const [operation, expected, payload] of [
    ["start", { uploadId: ids.uploadId }, {}],
    ["listParts", { parts: [{ partNumber: 1 }] }, {}],
    ["signPart", { url: "https://signed.test" }, { partNumber: 1 }],
    ["complete", { photoId: ids.uploadId }, {}],
    ["cancel", { canceled: true }, {}],
  ]) {
    const { calls, workflow } = fixture();
    const response = await handleR2MultipartOperation({ ...ids, operation, ...payload }, { workflow });
    assert.deepEqual(await body(response), { status: 200, body: expected });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(calls[0][0], operation);
    assert.deepEqual(calls[0][1], operation === "signPart" ? { ...ids, partNumber: 1 } : ids);
  }
});

test("multipart operation handler rejects malformed identifiers and part numbers before dispatch", async () => {
  const { calls, workflow } = fixture();
  for (const input of [
    { ...ids, operation: "start", tenantId: "bad" },
    { ...ids, operation: "signPart", partNumber: 0 },
    { ...ids, operation: "unsupported" },
  ]) {
    assert.deepEqual(await body(await handleR2MultipartOperation(input, { workflow })), {
      status: 400, body: { error: "UPLOAD_INVALID" },
    });
  }
  assert.equal(calls.length, 0);
});

test("multipart operation handler maps closed sessions and hides storage errors", async () => {
  for (const [message, status, code] of [
    ["UPLOAD_CLOSED", 409, "UPLOAD_CLOSED"],
    ["storage credential detail", 503, "R2_MULTIPART_UNAVAILABLE"],
  ]) {
    const { workflow } = fixture({ listParts: async () => { throw new Error(message); } });
    assert.deepEqual(await body(await handleR2MultipartOperation({ ...ids, operation: "listParts" }, { workflow })), {
      status, body: { error: code },
    });
  }
});
