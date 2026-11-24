import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { readLimitedJson } from "@/lib/request-json";
import { trustedAppOrigin } from "@/lib/app-origin";
import { handleR2UploadAuthorization } from "../../../../../scripts/lib/r2-upload-authorization-handler.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const trustedOrigin = trustedAppOrigin(request.headers);
  if (!origin || !trustedOrigin || origin !== trustedOrigin) {
    return Response.json({ error: "UPLOAD_REQUEST_DENIED" }, { status: 403, headers: noStore });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "UPLOAD_INVALID" }, { status: 415, headers: noStore });
  }
  const parsed = await readLimitedJson(request, 1024);
  if (!parsed.ok) {
    return Response.json({ error: "UPLOAD_INVALID" }, { status: parsed.reason === "too-large" ? 413 : 400, headers: noStore });
  }
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return Response.json({ error: "UPLOAD_INVALID" }, { status: 400, headers: noStore });
  }
  const body = parsed.value as Record<string, unknown>;
  const { tenantId, galleryId, uploadId } = body;
  if (![tenantId, galleryId, uploadId].every(value => typeof value === "string" && uuid.test(value))) {
    return Response.json({ error: "UPLOAD_INVALID" }, { status: 400, headers: noStore });
  }

  try {
    const userClient = await createClient();
    const serviceClient = createServiceClient();
    return handleR2UploadAuthorization({
      tenantId: tenantId as string,
      galleryId: galleryId as string,
      uploadId: uploadId as string,
    }, { userClient, serviceClient });
  } catch {
    return Response.json({ error: "UPLOAD_AUTHORIZATION_UNAVAILABLE" }, { status: 503, headers: noStore });
  }
}
