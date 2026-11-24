import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { readLimitedJson } from "@/lib/request-json";
import { trustedAppOrigin } from "@/lib/app-origin";
import { createR2MultipartUploadWorkflow } from "../../../../../scripts/lib/r2-multipart-upload-workflow.mjs";
import { createR2MultipartAccess } from "../../../../../scripts/lib/r2-multipart-upload.mjs";
import { handleR2MultipartOperation } from "../../../../../scripts/lib/r2-multipart-operation-handler.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
  const parsed = await readLimitedJson(request, 2048);
  if (!parsed.ok) {
    return Response.json({ error: "UPLOAD_INVALID" }, { status: parsed.reason === "too-large" ? 413 : 400, headers: noStore });
  }

  try {
    const userClient = await createClient();
    const serviceClient = createServiceClient();
    const multipart = createR2MultipartAccess();
    const workflow = createR2MultipartUploadWorkflow({ userClient, serviceClient, multipart });
    return handleR2MultipartOperation(parsed.value, { workflow });
  } catch {
    return Response.json({ error: "R2_MULTIPART_UNAVAILABLE" }, { status: 503, headers: noStore });
  }
}
