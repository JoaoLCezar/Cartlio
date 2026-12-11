import { confirmR2PhotoUpload } from "./confirm-r2-photo-upload.mjs";
import { createR2ObjectMetadataReader } from "./r2-object-metadata.mjs";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const safeErrors = new Set([
  "UPLOAD_CONFIRMATION_DENIED", "UPLOAD_NOT_FOUND", "UPLOAD_PROVIDER_UNSUPPORTED",
  "UPLOAD_CLOSED", "UPLOAD_COMPLETED", "UPLOAD_MISMATCH", "GALLERY_ARCHIVED",
  "R2_MULTIPART_ALREADY_STARTED", "R2_MULTIPART_ID_REQUIRED", "R2_MULTIPART_NOT_READY",
  "R2_MULTIPART_OPERATION_IN_PROGRESS", "R2_MULTIPART_PARTS_MISMATCH", "R2_MULTIPART_UNAVAILABLE",
]);
let defaultReader;

function scopeArgs(scope) {
  if (![scope?.tenantId, scope?.galleryId, scope?.uploadId].every(value => typeof value === "string" && uuid.test(value))) {
    throw new Error("UPLOAD_NOT_FOUND");
  }
  return { p_tenant_id: scope.tenantId, p_gallery_id: scope.galleryId, p_upload_id: scope.uploadId };
}

function operationError(error, fallback = "R2_MULTIPART_UNAVAILABLE") {
  return new Error(safeErrors.has(error?.message) ? error.message : fallback);
}

export function createR2MultipartUploadWorkflow({ userClient, serviceClient, multipart, readObject, confirm } = {}) {
  const objectReader = readObject ?? (reservation => (defaultReader ??= createR2ObjectMetadataReader())(reservation));

  async function actorId() {
    let result;
    try { result = await userClient.auth.getUser(); }
    catch { throw new Error("UPLOAD_CONFIRMATION_DENIED"); }
    if (result.error || !result.data?.user?.id) throw new Error("UPLOAD_CONFIRMATION_DENIED");
    return result.data.user.id;
  }

  async function loadSession(scope) {
    const args = scopeArgs(scope);
    let result;
    try {
      result = await userClient.from("upload_sessions")
        .select("id, tenant_id, gallery_id, object_path, storage_provider, content_type, byte_size, state, expires_at, r2_put_authorized_at, r2_multipart_state, r2_multipart_upload_id, r2_multipart_started_at")
        .eq("id", args.p_upload_id).eq("tenant_id", args.p_tenant_id).eq("gallery_id", args.p_gallery_id).maybeSingle();
    } catch { throw new Error("R2_MULTIPART_UNAVAILABLE"); }
    if (result.error) throw new Error("R2_MULTIPART_UNAVAILABLE");
    if (!result.data) throw new Error("UPLOAD_NOT_FOUND");
    if (result.data.storage_provider !== "r2") throw new Error("UPLOAD_PROVIDER_UNSUPPORTED");
    return result.data;
  }

  async function callService(name, args, fallback) {
    let result;
    try { result = await serviceClient.rpc(name, args); }
    catch { throw new Error(fallback); }
    if (result.error || result.data == null) throw operationError(result.error, fallback);
    return result.data;
  }

  function requireActiveMultipart(session) {
    if (session.state !== "reserved" || session.r2_multipart_state !== "started") throw new Error("UPLOAD_CLOSED");
    return session;
  }

  return {
    async start(scope) {
      const actor = await actorId();
      const args = { p_actor_id: actor, ...scopeArgs(scope) };
      const reservation = await callService("begin_r2_multipart_upload", args);
      const multipartUploadId = await multipart.start(reservation);
      try {
        await callService("record_r2_multipart_upload_id", { ...args, p_multipart_upload_id: multipartUploadId });
      } catch (error) {
        // No part URLs have been issued yet, so an aborted unrecorded upload
        // cannot have produced an original object. Keep the row held if cleanup
        // cannot be proven all the way through the database transition.
        try {
          const closed = await multipart.abortAndCheckClosed({
            ...reservation, state: "canceling", r2_multipart_upload_id: multipartUploadId,
          });
          if (closed) {
            const canceling = await callService("begin_r2_multipart_cancellation", args);
            await callService("finish_r2_multipart_cancellation", {
              ...args, p_upload_closed: true, p_object_absent: true,
            });
            if (canceling.state !== "canceling" && canceling.state !== "canceled") {
              throw new Error("R2_MULTIPART_UNAVAILABLE");
            }
          }
        } catch { /* The durable reservation remains for later reconciliation. */ }
        throw error;
      }
      return { uploadId: scope.uploadId };
    },

    async listParts(scope) {
      await actorId();
      const reservation = requireActiveMultipart(await loadSession(scope));
      return multipart.listParts(reservation);
    },

    async signPart({ tenantId, galleryId, uploadId, partNumber }) {
      await actorId();
      if (!Number.isInteger(partNumber)) throw new Error("R2_MULTIPART_PARTS_MISMATCH");
      const reservation = requireActiveMultipart(await loadSession({ tenantId, galleryId, uploadId }));
      return multipart.signPart(reservation, partNumber);
    },

    async complete(scope) {
      const actor = await actorId();
      const args = { p_actor_id: actor, ...scopeArgs(scope) };
      const reservation = await callService("claim_r2_multipart_completion", args);
      try {
        await multipart.complete(reservation);
      } catch (error) {
        if (!["R2_MULTIPART_CLOSED", "R2_MULTIPART_DESTINATION_EXISTS"].includes(error?.message)) throw error;
      }
      const confirmUpload = confirm ?? (value => confirmR2PhotoUpload(value, {
        userClient, serviceClient, readObject: objectReader,
      }));
      return confirmUpload(scope);
    },

    async cancel(scope) {
      const actor = await actorId();
      const args = { p_actor_id: actor, ...scopeArgs(scope) };
      const current = await loadSession(scope);
      if (current.r2_multipart_state == null && current.r2_multipart_upload_id == null) {
        const direct = await callService("begin_r2_direct_upload_cancellation", args);
        return direct.state === "canceled";
      }
      const cancellation = await callService("begin_r2_multipart_cancellation", args);
      if (cancellation.state === "canceled") return true;
      if (cancellation.storage_provider !== "r2" || cancellation.state !== "canceling"
        || cancellation.r2_multipart_state !== "canceling" || !cancellation.r2_multipart_upload_id) return false;
      const closed = await multipart.abortAndCheckClosed(cancellation);
      if (!closed) return false;
      const object = await objectReader(cancellation);
      if (object) return false;
      const finished = await callService("finish_r2_multipart_cancellation", {
        ...args, p_upload_closed: true, p_object_absent: true,
      });
      return finished === true;
    },
  };
}
