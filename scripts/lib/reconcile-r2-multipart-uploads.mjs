const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const batchSize = 100;

function validTenant(value) {
  if (value == null) return null;
  if (typeof value !== "string" || !uuid.test(value)) throw new Error("UPLOAD_RECONCILIATION_SCOPE_INVALID");
  return value;
}

export async function reconcileR2MultipartUploads(client, {
  tenantId: requestedTenantId = null,
  multipart: suppliedMultipart,
  readObject: suppliedReader,
  createMultipart,
} = {}) {
  const tenantId = validTenant(requestedTenantId);
  const reconciled = await client.rpc("reconcile_r2_upload_reservations", {
    p_tenant_id: tenantId,
    p_limit: batchSize,
  });
  if (reconciled.error || !reconciled.data) throw new Error("UPLOAD_RECONCILIATION_UNAVAILABLE");

  let query = client.from("upload_sessions")
    .select("id, tenant_id, gallery_id, created_by, object_path, storage_provider, content_type, byte_size, state, expires_at, r2_put_authorized_at, r2_multipart_state, r2_multipart_upload_id, r2_multipart_started_at")
    .eq("storage_provider", "r2")
    .eq("state", "canceling")
    .eq("r2_multipart_state", "canceling")
    .order("created_at").order("id").limit(batchSize);
  if (tenantId) query = query.eq("tenant_id", tenantId);
  const pending = await query;
  if (pending.error || !Array.isArray(pending.data)) throw new Error("UPLOAD_RECONCILIATION_UNAVAILABLE");

  const summary = { examined: pending.data.length, cleaned: 0, held: 0, failed: 0 };
  if (pending.data.length === 0) return { ...reconciled.data, multipart: summary };

  const actionable = [];
  for (const session of pending.data) {
    if (session.storage_provider !== "r2" || session.state !== "canceling"
      || session.r2_multipart_state !== "canceling" || !uuid.test(session.created_by ?? "")) {
      summary.failed += 1;
    } else if (session.r2_multipart_upload_id == null) {
      // A process may have died after R2 accepted CreateMultipartUpload but
      // before its provider-generated ID was persisted. Do not infer absence.
      summary.held += 1;
    } else if (typeof session.r2_multipart_upload_id !== "string"
      || !/^[!-~]{1,1024}$/.test(session.r2_multipart_upload_id)) {
      summary.failed += 1;
    } else {
      actionable.push(session);
    }
  }
  if (actionable.length === 0) return { ...reconciled.data, multipart: summary };

  let multipart = suppliedMultipart;
  let readObject = suppliedReader;
  try {
    if (!multipart) {
      if (createMultipart) multipart = createMultipart();
      else {
        const { createR2MultipartAccess } = await import("./r2-multipart-upload.mjs");
        multipart = createR2MultipartAccess();
      }
    }
    if (!readObject) {
      const { createR2ObjectMetadataReader } = await import("./r2-object-metadata.mjs");
      readObject = createR2ObjectMetadataReader();
    }
  } catch {
    return { ...reconciled.data, multipart: { ...summary, failed: summary.failed + actionable.length } };
  }

  for (const session of actionable) {
    try {
      const closed = await multipart.abortAndCheckClosed(session);
      if (!closed) { summary.held += 1; continue; }
      const object = await readObject(session);
      if (object) { summary.held += 1; continue; }
      const result = await client.rpc("finish_r2_multipart_cancellation", {
        p_actor_id: session.created_by,
        p_tenant_id: session.tenant_id,
        p_gallery_id: session.gallery_id,
        p_upload_id: session.id,
        p_upload_closed: true,
        p_object_absent: true,
      });
      if (result.error) { summary.failed += 1; continue; }
      if (result.data === true) summary.cleaned += 1;
      else summary.held += 1;
    } catch {
      summary.failed += 1;
    }
  }

  return { ...reconciled.data, multipart: summary };
}
