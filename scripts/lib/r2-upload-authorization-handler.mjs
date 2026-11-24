import { issueR2Upload } from "./issue-r2-upload.mjs";

const publicErrors = new Set([
  "UPLOAD_CONFIRMATION_DENIED", "UPLOAD_NOT_FOUND", "UPLOAD_PROVIDER_UNSUPPORTED",
  "UPLOAD_CLOSED", "GALLERY_ARCHIVED",
]);

function statusFor(code) {
  if (code === "UPLOAD_CONFIRMATION_DENIED") return 403;
  if (code === "UPLOAD_NOT_FOUND") return 404;
  if (["UPLOAD_PROVIDER_UNSUPPORTED", "UPLOAD_CLOSED", "GALLERY_ARCHIVED"].includes(code)) return 409;
  return 503;
}

function response(status, body) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handleR2UploadAuthorization(scope, dependencies) {
  try {
    const authorization = await issueR2Upload(scope, dependencies);
    return response(200, authorization);
  } catch (error) {
    const code = publicErrors.has(error?.message) ? error.message : "UPLOAD_AUTHORIZATION_UNAVAILABLE";
    return response(statusFor(code), { error: code });
  }
}
