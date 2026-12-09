const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const batchSize = 100;
const directSettleMs = 10 * 60 * 1000;
const sessionColumns = "id, tenant_id, gallery_id, created_by, object_path, storage_provider, content_type, byte_size, state, expires_at, r2_put_authorized_at, r2_multipart_state, r2_multipart_upload_id, r2_multipart_started_at";

function validTenant(value) {
  if (value == null) return null;
  if (typeof value !== "string" || !uuid.test(value)) throw new Error("UPLOAD_RECONCILIATION_SCOPE_INVALID");
  return value;
}

function emptySummary(examined = 0) {
  return { examined, cleaned: 0, held: 0, failed: 0 };
}

function scope(session) {
  return { p_tenant_id: session.tenant_id, p_gallery_id: session.gallery_id, p_upload_id: session.id };
}

// Maintenance closes reservations itself: it does not borrow the uploader as an
// actor, so uploads of removed members are released like any other. The database
// still enforces the settle windows and the proof flags.
async function closeMultipart(client, session, multipart, readObject, summary) {
  // No provider ID was ever recorded: no part URL could have been issued, so
  // there is nothing to abort. Only absence of the destination is checked, and
  // the database holds the row until its settle window has passed.
  if (session.r2_multipart_upload_id != null) {
    const closed = await multipart.abortAndCheckClosed(session);
    if (!closed) { summary.held += 1; return; }
  }
  const object = await readObject(session);
  if (object) { summary.held += 1; return; }
  const result = await client.rpc("finish_r2_multipart_cancellation_worker", {
    ...scope(session), p_upload_closed: true, p_object_absent: true,
  });
  if (result.error) { summary.failed += 1; return; }
  if (result.data === true) summary.cleaned += 1;
  else summary.held += 1;
}

// A direct PUT URL cannot be revoked. After the reservation expired and the URL
// can no longer be used, the object is either absent (release) or an orphan that
// is deleted only if it matches the reservation exactly; anything else is held.
async function closeDirect(client, session, readObject, getOriginalAccess, summary, now) {
  const expiresAt = Date.parse(session.expires_at);
  if (!Number.isFinite(expiresAt)) { summary.failed += 1; return; }
  if (now < expiresAt + directSettleMs) { summary.held += 1; return; }

  let object = await readObject(session); // throws UPLOAD_MISMATCH if present but not as reserved
  if (object) {
    const deletion = await (await getOriginalAccess()).deleteVerifiedOriginal({
      ...session, storage_etag: object.etag,
    });
    if (!deletion.absent) { summary.held += 1; return; }
    object = null;
  }
  const result = await client.rpc("finish_r2_direct_upload_cancellation_worker", {
    ...scope(session), p_object_absent: object === null,
  });
  if (result.error) { summary.failed += 1; return; }
  if (result.data === true) summary.cleaned += 1;
  else summary.held += 1;
}

export async function reconcileR2MultipartUploads(client, {
  tenantId: requestedTenantId = null,
  multipart: suppliedMultipart,
  readObject: suppliedReader,
  createMultipart,
  originalAccess: suppliedOriginalAccess,
  now = Date.now(),
} = {}) {
  const tenantId = validTenant(requestedTenantId);
  const reconciled = await client.rpc("reconcile_r2_upload_reservations", {
    p_tenant_id: tenantId,
    p_limit: batchSize,
  });
  if (reconciled.error || !reconciled.data) throw new Error("UPLOAD_RECONCILIATION_UNAVAILABLE");

  let multipartQuery = client.from("upload_sessions").select(sessionColumns)
    .eq("storage_provider", "r2")
    .eq("state", "canceling")
    .eq("r2_multipart_state", "canceling")
    .order("created_at").order("id").limit(batchSize);
  if (tenantId) multipartQuery = multipartQuery.eq("tenant_id", tenantId);
  let directQuery = client.from("upload_sessions").select(sessionColumns)
    .eq("storage_provider", "r2")
    .eq("state", "canceling")
    .is("r2_multipart_state", null)
    .not("r2_put_authorized_at", "is", null)
    .order("created_at").order("id").limit(batchSize);
  if (tenantId) directQuery = directQuery.eq("tenant_id", tenantId);
  const [pendingMultipart, pendingDirect] = await Promise.all([multipartQuery, directQuery]);
  for (const pending of [pendingMultipart, pendingDirect]) {
    if (pending.error || !Array.isArray(pending.data)) throw new Error("UPLOAD_RECONCILIATION_UNAVAILABLE");
  }

  const summary = emptySummary(pendingMultipart.data.length);
  const directSummary = emptySummary(pendingDirect.data.length);
  const result = () => ({ ...reconciled.data, multipart: summary, direct: directSummary });

  const actionableMultipart = [];
  for (const session of pendingMultipart.data) {
    if (session.storage_provider !== "r2" || session.state !== "canceling"
      || session.r2_multipart_state !== "canceling") {
      summary.failed += 1;
    } else if (session.r2_multipart_upload_id != null
      && (typeof session.r2_multipart_upload_id !== "string" || !/^[!-~]{1,1024}$/.test(session.r2_multipart_upload_id))) {
      summary.failed += 1;
    } else {
      actionableMultipart.push(session);
    }
  }
  const actionableDirect = [];
  for (const session of pendingDirect.data) {
    if (session.storage_provider !== "r2" || session.state !== "canceling" || session.r2_multipart_state != null
      || session.r2_multipart_upload_id != null || session.r2_put_authorized_at == null) {
      directSummary.failed += 1;
    } else {
      actionableDirect.push(session);
    }
  }
  if (actionableMultipart.length === 0 && actionableDirect.length === 0) return result();

  const needsMultipart = actionableMultipart.some(session => session.r2_multipart_upload_id != null);
  let multipart = suppliedMultipart;
  let readObject = suppliedReader;
  let originalAccess = suppliedOriginalAccess;
  try {
    if (needsMultipart && !multipart) {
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
    summary.failed += actionableMultipart.length;
    directSummary.failed += actionableDirect.length;
    return result();
  }
  const getOriginalAccess = async () => {
    if (!originalAccess) {
      const { createR2OriginalAccess } = await import("./r2-originals.mjs");
      originalAccess = createR2OriginalAccess();
    }
    return originalAccess;
  };

  for (const session of actionableMultipart) {
    try { await closeMultipart(client, session, multipart, readObject, summary); }
    catch { summary.failed += 1; }
  }
  for (const session of actionableDirect) {
    try { await closeDirect(client, session, readObject, getOriginalAccess, directSummary, now); }
    catch { directSummary.failed += 1; }
  }
  return result();
}
