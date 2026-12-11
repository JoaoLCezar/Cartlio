import assert from "node:assert/strict";
import test from "node:test";
import { reconcileR2MultipartUploads } from "../scripts/lib/reconcile-r2-multipart-uploads.mjs";

const tenantId = "10000000-0000-4000-8000-000000000001";
const now = Date.parse("2026-12-09T12:00:00Z");
const session = {
  id: "10000000-0000-4000-8000-000000000003",
  tenant_id: tenantId,
  gallery_id: "10000000-0000-4000-8000-000000000002",
  created_by: "10000000-0000-4000-8000-000000000004",
  storage_provider: "r2",
  object_path: `${tenantId}/10000000-0000-4000-8000-000000000002/10000000-0000-4000-8000-000000000003.png`,
  content_type: "image/png", byte_size: 1024,
  state: "canceling", r2_multipart_state: "canceling", r2_multipart_upload_id: "multipart-1",
};
const directSession = {
  ...session,
  id: "10000000-0000-4000-8000-000000000005",
  object_path: `${tenantId}/10000000-0000-4000-8000-000000000002/10000000-0000-4000-8000-000000000005.png`,
  r2_multipart_state: null, r2_multipart_upload_id: null,
  r2_put_authorized_at: "2026-12-09T10:00:00Z",
  expires_at: "2026-12-09T11:00:00Z", // one hour before `now`, well past the settle window
};

function setup({
  sessions = [session], direct = [], abortClosed = true, object = null, finish = true,
  readObject, originalAccess,
} = {}) {
  const calls = [];
  function queryFor() {
    let kind = "multipart";
    const query = {
      select() { return this; },
      eq(column, value) { if (column === "r2_multipart_state") kind = "multipart"; calls.push(["eq", column, value]); return this; },
      is(column, value) { if (column === "r2_multipart_state" && value === null) kind = "direct"; return this; },
      not() { return this; },
      order() { return this; },
      limit() { return this; },
      then(resolve) { return Promise.resolve({ data: kind === "direct" ? direct : sessions, error: null }).then(resolve); },
    };
    return query;
  }
  const client = {
    from() { return queryFor(); },
    async rpc(name, args) {
      calls.push(["rpc", name, args]);
      if (name === "reconcile_r2_upload_reservations") return { data: { examined: 1, cleaned: 0, held: 1 }, error: null };
      if (finish instanceof Error) return { data: null, error: { message: "denied" } };
      return { data: finish, error: null };
    },
  };
  const multipart = { async abortAndCheckClosed(row) { calls.push(["abort", row.id]); return abortClosed; } };
  return {
    calls,
    async run() {
      return reconcileR2MultipartUploads(client, {
        tenantId, multipart, now, originalAccess,
        readObject: readObject ?? (async row => { calls.push(["head", row.id]); return object; }),
      });
    },
  };
}

const rpcNames = calls => calls.filter(call => call[0] === "rpc").map(call => call[1]);

test("reconciliation releases a reservation only after closing multipart and verifying object absence", async () => {
  const { run, calls } = setup();
  const result = await run();
  assert.deepEqual(result.multipart, { examined: 1, cleaned: 1, held: 0, failed: 0 });
  const ordered = calls.filter(call => ["rpc", "abort", "head"].includes(call[0]));
  assert.deepEqual(ordered.map(call => call[0] === "rpc" ? call[1] : call[0]), [
    "reconcile_r2_upload_reservations", "abort", "head", "finish_r2_multipart_cancellation_worker",
  ]);
  const finish = calls.find(call => call[0] === "rpc" && call[1] === "finish_r2_multipart_cancellation_worker");
  assert.deepEqual(finish[2], {
    p_tenant_id: tenantId,
    p_gallery_id: session.gallery_id,
    p_upload_id: session.id,
    p_upload_closed: true,
    p_object_absent: true,
  });
});

test("reconciliation closes a canceled upload even when its uploader is no longer a tenant member", async () => {
  const { run, calls } = setup({ sessions: [{ ...session, created_by: null }] });
  const result = await run();
  assert.deepEqual(result.multipart, { examined: 1, cleaned: 1, held: 0, failed: 0 });
  assert.equal(rpcNames(calls).includes("finish_r2_multipart_cancellation"), false, "must not borrow the uploader as an actor");
  const finish = calls.find(call => call[0] === "rpc" && call[1] === "finish_r2_multipart_cancellation_worker");
  assert.equal("p_actor_id" in finish[2], false);
});

test("reconciliation holds reservations if abort is ambiguous, an object exists, or finalization is refused", async () => {
  for (const options of [{ abortClosed: false }, { object: { etag: '"present"' } }, { finish: false }]) {
    const { run, calls } = setup(options);
    const result = await run();
    assert.equal(result.multipart.held, 1);
    assert.equal(calls.some(call => call[0] === "rpc" && call[1] === "finish_r2_multipart_cancellation_worker"),
      options.abortClosed !== false && !options.object);
  }
});

test("reconciliation counts a failing finish as failed and keeps the reservation", async () => {
  const { run } = setup({ finish: new Error("denied") });
  const result = await run();
  assert.deepEqual(result.multipart, { examined: 1, cleaned: 0, held: 0, failed: 1 });
});

test("reconciliation closes a multipart start with no recorded provider ID once the destination is absent", async () => {
  const unrecorded = { ...session, r2_multipart_upload_id: null };
  const { run, calls } = setup({ sessions: [unrecorded] });
  const result = await run();
  assert.deepEqual(result.multipart, { examined: 1, cleaned: 1, held: 0, failed: 0 });
  assert.equal(calls.some(call => call[0] === "abort"), false, "there is no provider ID to abort");
  assert.equal(calls.some(call => call[0] === "head"), true);

  const present = setup({ sessions: [unrecorded], object: { etag: '"present"' } });
  assert.deepEqual((await present.run()).multipart, { examined: 1, cleaned: 0, held: 1, failed: 0 });
  assert.equal(rpcNames(present.calls).includes("finish_r2_multipart_cancellation_worker"), false);

  const inWindow = setup({ sessions: [unrecorded], finish: false }); // the database holds it inside its settle window
  assert.deepEqual((await inWindow.run()).multipart, { examined: 1, cleaned: 0, held: 1, failed: 0 });
});

test("reconciliation releases an expired direct upload only after the object is verified absent", async () => {
  const { run, calls } = setup({ sessions: [], direct: [directSession] });
  const result = await run();
  assert.deepEqual(result.direct, { examined: 1, cleaned: 1, held: 0, failed: 0 });
  const ordered = calls.filter(call => ["rpc", "head"].includes(call[0]));
  assert.deepEqual(ordered.map(call => call[0] === "rpc" ? call[1] : call[0]), [
    "reconcile_r2_upload_reservations", "head", "finish_r2_direct_upload_cancellation_worker",
  ]);
  const finish = calls.find(call => call[1] === "finish_r2_direct_upload_cancellation_worker");
  assert.deepEqual(finish[2], {
    p_tenant_id: tenantId, p_gallery_id: session.gallery_id, p_upload_id: directSession.id, p_object_absent: true,
  });
});

test("reconciliation does not touch a direct upload whose signed URL may still be in use", async () => {
  for (const expires_at of ["2026-12-09T12:30:00Z", "2026-12-09T11:55:00Z"]) { // future, and inside the 10 minute window
    const { run, calls } = setup({ sessions: [], direct: [{ ...directSession, expires_at }] });
    const result = await run();
    assert.deepEqual(result.direct, { examined: 1, cleaned: 0, held: 1, failed: 0 });
    assert.equal(calls.some(call => call[0] === "head"), false);
    assert.equal(rpcNames(calls).includes("finish_r2_direct_upload_cancellation_worker"), false);
  }
});

test("reconciliation deletes an orphan direct object only when it matches the reservation, then releases it", async () => {
  const deleted = [];
  const originalAccess = {
    async deleteVerifiedOriginal(row) { deleted.push(row); return { absent: true, wasPresent: true }; },
  };
  const { run, calls } = setup({
    sessions: [], direct: [directSession], originalAccess, object: { etag: '"abc123"', byteSize: 1024, contentType: "image/png" },
  });
  const result = await run();
  assert.deepEqual(result.direct, { examined: 1, cleaned: 1, held: 0, failed: 0 });
  assert.equal(deleted.length, 1);
  assert.equal(deleted[0].storage_etag, '"abc123"');
  assert.equal(deleted[0].id, directSession.id);
  assert.equal(deleted[0].storage_provider, "r2");
  assert.equal(rpcNames(calls).at(-1), "finish_r2_direct_upload_cancellation_worker");

  const stillPresent = setup({
    sessions: [], direct: [directSession], object: { etag: '"abc123"' },
    originalAccess: { async deleteVerifiedOriginal() { return { absent: false, wasPresent: true }; } },
  });
  assert.deepEqual((await stillPresent.run()).direct, { examined: 1, cleaned: 0, held: 1, failed: 0 });
  assert.equal(rpcNames(stillPresent.calls).includes("finish_r2_direct_upload_cancellation_worker"), false);
});

test("reconciliation leaves a mismatched direct object untouched and reports it as failed", async () => {
  let deletions = 0;
  const { run, calls } = setup({
    sessions: [], direct: [directSession],
    async readObject() { throw new Error("UPLOAD_MISMATCH"); },
    originalAccess: { async deleteVerifiedOriginal() { deletions += 1; return { absent: true }; } },
  });
  const result = await run();
  assert.deepEqual(result.direct, { examined: 1, cleaned: 0, held: 0, failed: 1 });
  assert.equal(deletions, 0);
  assert.equal(rpcNames(calls).includes("finish_r2_direct_upload_cancellation_worker"), false);
});

test("reconciliation does not initialize R2 storage when there is nothing to cancel", async () => {
  const query = {
    select() { return this; }, eq() { return this; }, is() { return this; }, not() { return this; }, order() { return this; }, limit() { return this; },
    then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
  };
  const calls = [];
  const result = await reconcileR2MultipartUploads({
    async rpc(name) { calls.push(["rpc", name]); return { data: { examined: 0, cleaned: 0, held: 0 }, error: null }; },
    from() { return query; },
  }, { createMultipart() { throw new Error("must not configure R2 with no pending work"); } });
  assert.deepEqual(result.multipart, { examined: 0, cleaned: 0, held: 0, failed: 0 });
  assert.deepEqual(result.direct, { examined: 0, cleaned: 0, held: 0, failed: 0 });
  assert.deepEqual(calls.filter(call => call[0] === "rpc").map(call => call[1]), ["reconcile_r2_upload_reservations"]);
});
