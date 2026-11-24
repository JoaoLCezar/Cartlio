import assert from "node:assert/strict";
import test from "node:test";
import { reconcileR2MultipartUploads } from "../scripts/lib/reconcile-r2-multipart-uploads.mjs";

const tenantId = "10000000-0000-4000-8000-000000000001";
const session = {
  id: "10000000-0000-4000-8000-000000000003",
  tenant_id: tenantId,
  gallery_id: "10000000-0000-4000-8000-000000000002",
  created_by: "10000000-0000-4000-8000-000000000004",
  storage_provider: "r2",
  object_path: `${tenantId}/10000000-0000-4000-8000-000000000003.png`,
  content_type: "image/png", byte_size: 1024,
  state: "canceling", r2_multipart_state: "canceling", r2_multipart_upload_id: "multipart-1",
};

function setup({ sessions = [session], abortClosed = true, object = null, finish = true } = {}) {
  const calls = [];
  const query = {
    select(columns) { calls.push(["select", columns]); return this; },
    eq(column, value) { calls.push(["eq", column, value]); return this; },
    not(column, operator, value) { calls.push(["not", column, operator, value]); return this; },
    order() { return this; },
    limit(value) { calls.push(["limit", value]); return this; },
    then(resolve) { return Promise.resolve({ data: sessions, error: null }).then(resolve); },
  };
  const client = {
    from(table) { calls.push(["from", table]); return query; },
    async rpc(name, args) {
      calls.push(["rpc", name, args]);
      if (name === "reconcile_r2_upload_reservations") return { data: { examined: 1, cleaned: 0, held: 1 }, error: null };
      return { data: finish, error: null };
    },
  };
  const multipart = { async abortAndCheckClosed(row) { calls.push(["abort", row.id]); return abortClosed; } };
  return {
    calls,
    async run() {
      return reconcileR2MultipartUploads(client, {
        tenantId, multipart,
        async readObject(row) { calls.push(["head", row.id]); return object; },
      });
    },
  };
}

test("reconciliation releases a reservation only after closing multipart and verifying object absence", async () => {
  const { run, calls } = setup();
  const result = await run();
  assert.deepEqual(result.multipart, { examined: 1, cleaned: 1, held: 0, failed: 0 });
  const ordered = calls.filter(call => ["rpc", "abort", "head"].includes(call[0]));
  assert.deepEqual(ordered.map(call => call[0] === "rpc" ? call[1] : call[0]), [
    "reconcile_r2_upload_reservations", "abort", "head", "finish_r2_multipart_cancellation",
  ]);
  const finish = calls.find(call => call[0] === "rpc" && call[1] === "finish_r2_multipart_cancellation");
  assert.deepEqual(finish[2], {
    p_actor_id: session.created_by,
    p_tenant_id: tenantId,
    p_gallery_id: session.gallery_id,
    p_upload_id: session.id,
    p_upload_closed: true,
    p_object_absent: true,
  });
});

test("reconciliation holds reservations if abort is ambiguous, an object exists, or finalization fails", async () => {
  for (const options of [{ abortClosed: false }, { object: { etag: '"present"' } }, { finish: false }]) {
    const { run, calls } = setup(options);
    const result = await run();
    assert.equal(result.multipart.held, 1);
    assert.equal(calls.some(call => call[0] === "rpc" && call[1] === "finish_r2_multipart_cancellation"),
      options.abortClosed !== false && !options.object);
  }
});

test("reconciliation reports multipart starts with no recorded provider ID as held", async () => {
  const { run, calls } = setup({ sessions: [{ ...session, r2_multipart_upload_id: null }] });
  const result = await run();
  assert.deepEqual(result.multipart, { examined: 1, cleaned: 0, held: 1, failed: 0 });
  assert.equal(calls.some(call => call[0] === "abort" || call[0] === "head"), false);
});

test("reconciliation does not initialize R2 storage when there are no multipart cancellations", async () => {
  const query = {
    select() { return this; }, eq() { return this; }, not() { return this; }, order() { return this; }, limit() { return this; },
    then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
  };
  const calls = [];
  const result = await reconcileR2MultipartUploads({
    async rpc(name) { calls.push(["rpc", name]); return { data: { examined: 0, cleaned: 0, held: 0 }, error: null }; },
    from() { return query; },
  }, { createMultipart() { throw new Error("must not configure R2 with no pending work"); } });
  assert.deepEqual(result.multipart, { examined: 0, cleaned: 0, held: 0, failed: 0 });
  assert.deepEqual(calls.filter(call => call[0] === "rpc").map(call => call[1]), ["reconcile_r2_upload_reservations"]);
});
