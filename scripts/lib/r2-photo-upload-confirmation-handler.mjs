import { confirmR2PhotoUpload } from "./confirm-r2-photo-upload.mjs";

const errors = new Map([
  ["UPLOAD_CONFIRMATION_DENIED", 403], ["UPLOAD_NOT_FOUND", 404],
  ["UPLOAD_PROVIDER_UNSUPPORTED", 409], ["UPLOAD_CLOSED", 409], ["UPLOAD_MISMATCH", 409],
  ["GALLERY_ARCHIVED", 409], ["UPLOAD_MISSING", 409],
]);

export async function handleR2PhotoUploadConfirmation(scope, dependencies) {
  try {
    const photoId = await confirmR2PhotoUpload(scope, dependencies);
    return Response.json({ photoId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const code = errors.has(error?.message) ? error.message : "UPLOAD_CONFIRMATION_UNAVAILABLE";
    return Response.json({ error: code }, { status: errors.get(code) ?? 503, headers: { "Cache-Control": "no-store" } });
  }
}
