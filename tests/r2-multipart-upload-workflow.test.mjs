import assert from "node:assert/strict";
import test from "node:test";
import { createR2MultipartUploadWorkflow } from "../scripts/lib/r2-multipart-upload-workflow.mjs";

const scope = {
  tenantId: "10000000-0000-4000-8000-000000000001",
  galleryId: "10000000-0000-4000-8000-000000000002",
  uploadId: "10000000-0000-4000-8000-000000000003",
};
const actorId = "10000000-0000-4000-8000-000000000004";
const session = {
  id: scope.uploadId, tenant_id: scope.tenantId, gallery_id: scope.galleryId,
  object_path: `${scope.tenantId}/${scope.galleryId}/${scope.uploadId}.png`,
  storage_provider: "r2", content_type: "image/png", byte_size: 1024,
  state: "reserved", expires_at: new Date(Date.now() + 600_000).toISOString(),
  r2_multipart_state: "started", r2_multipart_upload_id: "multipart-1",
  r2_multipart_started_at: new Date().toISOString(), r2_put_authorized_at: null,
};

function setup({ user = { id: actorId }, rpcErrors = {}, object = null, session: sessionOverride = session,
  directCancellationState = "canceled" } = {}) {
  const calls = [];
  const query = {
    select() { return this; },
    eq() { return this; },
    async maybeSingle() { calls.push("load-session"); return { data: sessionOverride, error: null }; },
  };
  const userClient = {
    auth: { async getUser() { calls.push("auth"); return { data: { user }, error: null }; } },
    from(table) { assert.equal(table, "upload_sessions"); return query; },
  };
  const serviceClient = {
    async rpc(name, args) {
      calls.push([name, args]);
      if (rpcErrors[name]) return { data: null, error: rpcErrors[name] };
      const data = {
        begin_r2_multipart_upload: { ...session, r2_multipart_state: "starting", r2_multipart_upload_id: null },
        record_r2_multipart_upload_id: session,
        claim_r2_multipart_completion: { ...session, r2_multipart_state: "completing" },
        begin_r2_multipart_cancellation: { ...session, state: "canceling", r2_multipart_state: "canceling" },
        begin_r2_direct_upload_cancellation: { ...sessionOverride, state: directCancellationState },
        finish_r2_multipart_cancellation: true,
      }[name];
      return { data, error: null };
    },
  };
  const multipart = {
    async start() { calls.push("start-storage"); return "multipart-1"; },
    async listParts() { calls.push("list-parts"); return [{ partNumber: 1, byteSize: 1024, etag: '"p1"' }]; },
    async signPart(_session, partNumber) { calls.push(["sign-part", partNumber]); return { url: "https://part.example.test", method: "PUT" }; },
    async complete() { calls.push("complete-storage"); return '"object"'; },
    async abortAndCheckClosed() { calls.push("abort-storage"); return true; },
  };
  const workflow = createR2MultipartUploadWorkflow({
    userClient, serviceClient, multipart,
    async readObject() { calls.push("head-object"); return object; },
    async confirm() { calls.push("confirm"); return scope.uploadId; },
  });
  return { calls, workflow };
}

test("multipart start records the storage upload ID before returning", async () => {
  const { workflow, calls } = setup();
  assert.deepEqual(await workflow.start(scope), { uploadId: scope.uploadId });
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[0] : call), [
    "auth", "begin_r2_multipart_upload", "start-storage", "record_r2_multipart_upload_id",
  ]);
  for (const rpc of calls.filter(Array.isArray)) assert.equal(rpc[1].p_actor_id, actorId);
});

test("multipart start aborts an unrecorded storage upload after the database refuses its ID", async () => {
  const { workflow, calls } = setup({ rpcErrors: { record_r2_multipart_upload_id: { message: "private database detail" } } });
  await assert.rejects(workflow.start(scope), { message: "R2_MULTIPART_UNAVAILABLE" });
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[0] : call), [
    "auth", "begin_r2_multipart_upload", "start-storage", "record_r2_multipart_upload_id",
    "abort-storage", "begin_r2_multipart_cancellation", "finish_r2_multipart_cancellation",
  ]);
});

test("multipart part listing and signing require an authenticated, active R2 session", async () => {
  const { workflow, calls } = setup();
  assert.deepEqual(await workflow.listParts(scope), [{ partNumber: 1, byteSize: 1024, etag: '"p1"' }]);
  assert.deepEqual(await workflow.signPart({ ...scope, partNumber: 1 }), { url: "https://part.example.test", method: "PUT" });
  assert.equal(calls.filter(call => call === "load-session").length, 2);
  const anonymous = setup({ user: null });
  await assert.rejects(anonymous.workflow.listParts(scope), { message: "UPLOAD_CONFIRMATION_DENIED" });
  assert.equal(anonymous.calls.includes("list-parts"), false);
});

test("multipart completion claims the session before completing and confirming the object", async () => {
  const { workflow, calls } = setup();
  assert.equal(await workflow.complete(scope), scope.uploadId);
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[0] : call), [
    "auth", "claim_r2_multipart_completion", "complete-storage", "confirm",
  ]);
});

test("multipart cancellation only finishes after the upload is closed and the object is absent", async () => {
  const { workflow, calls } = setup();
  assert.equal(await workflow.cancel(scope), true);
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[0] : call), [
    "auth", "load-session", "begin_r2_multipart_cancellation", "abort-storage", "head-object", "finish_r2_multipart_cancellation",
  ]);
  const present = setup({ object: { etag: '"object"' } });
  assert.equal(await present.workflow.cancel(scope), false);
  assert.equal(present.calls.some(call => Array.isArray(call) && call[0] === "finish_r2_multipart_cancellation"), false);
});

test("direct cancellation frees only a reservation whose PUT URL was never issued", async () => {
  const unissued = setup({ session: {
    ...session, r2_multipart_state: null, r2_multipart_upload_id: null, r2_multipart_started_at: null,
    r2_put_authorized_at: null,
  } });
  assert.equal(await unissued.workflow.cancel(scope), true);
  assert.deepEqual(unissued.calls.map(call => Array.isArray(call) ? call[0] : call), [
    "auth", "load-session", "begin_r2_direct_upload_cancellation",
  ]);

  const issued = setup({ session: {
    ...session, r2_multipart_state: null, r2_multipart_upload_id: null, r2_multipart_started_at: null,
    r2_put_authorized_at: new Date().toISOString(),
  }, directCancellationState: "canceling" });
  assert.equal(await issued.workflow.cancel(scope), false);
  assert.deepEqual(issued.calls.map(call => Array.isArray(call) ? call[0] : call), [
    "auth", "load-session", "begin_r2_direct_upload_cancellation",
  ]);
});
