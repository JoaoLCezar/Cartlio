const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const knownErrors = new Set([
  "UPLOAD_CONFIRMATION_DENIED", "UPLOAD_NOT_FOUND", "UPLOAD_PROVIDER_UNSUPPORTED", "UPLOAD_CLOSED",
  "UPLOAD_COMPLETED", "UPLOAD_MISMATCH", "GALLERY_ARCHIVED", "R2_MULTIPART_ALREADY_STARTED",
  "R2_MULTIPART_ID_REQUIRED", "R2_MULTIPART_NOT_READY", "R2_MULTIPART_OPERATION_IN_PROGRESS",
  "R2_MULTIPART_PARTS_MISMATCH", "R2_MULTIPART_UNAVAILABLE",
]);
const conflictErrors = new Set([
  "UPLOAD_CLOSED", "UPLOAD_COMPLETED", "UPLOAD_PROVIDER_UNSUPPORTED", "UPLOAD_MISMATCH",
  "GALLERY_ARCHIVED", "R2_MULTIPART_ALREADY_STARTED", "R2_MULTIPART_NOT_READY",
  "R2_MULTIPART_OPERATION_IN_PROGRESS", "R2_MULTIPART_PARTS_MISMATCH",
]);

function response(status, body) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handleR2MultipartOperation(input, { workflow } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || ![input.tenantId, input.galleryId, input.uploadId].every(value => typeof value === "string" && uuid.test(value))
    || !["start", "listParts", "signPart", "complete", "cancel"].includes(input.operation)
    || (input.operation === "signPart" && (!Number.isSafeInteger(input.partNumber) || input.partNumber < 1))) {
    return response(400, { error: "UPLOAD_INVALID" });
  }

  const scope = { tenantId: input.tenantId, galleryId: input.galleryId, uploadId: input.uploadId };
  try {
    if (input.operation === "start") return response(200, await workflow.start(scope));
    if (input.operation === "listParts") return response(200, { parts: await workflow.listParts(scope) });
    if (input.operation === "signPart") return response(200, await workflow.signPart({ ...scope, partNumber: input.partNumber }));
    if (input.operation === "complete") return response(200, { photoId: await workflow.complete(scope) });
    return response(200, { canceled: await workflow.cancel(scope) });
  } catch (error) {
    const code = knownErrors.has(error?.message) ? error.message : "R2_MULTIPART_UNAVAILABLE";
    const status = code === "UPLOAD_CONFIRMATION_DENIED" ? 403
      : code === "UPLOAD_NOT_FOUND" ? 404
        : code === "R2_MULTIPART_ID_REQUIRED" ? 409
          : conflictErrors.has(code) ? 409 : 503;
    return response(status, { error: code });
  }
}
