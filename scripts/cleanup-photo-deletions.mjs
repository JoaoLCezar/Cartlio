import { maintenanceClient } from "./lib/maintenance-client.mjs";
import { cleanupPendingPhotoDeletions } from "./lib/photo-deletion-cleanup.mjs";

const args = process.argv.slice(2);
if (![1, 3].includes(args.length) || !["--local", "--remote"].includes(args[0]) || (args.length === 3 && args[1] !== "--tenant")) {
  throw new Error("Uso: node scripts/cleanup-photo-deletions.mjs --local|--remote [--tenant UUID]");
}
const mode = args[0];
const tenantId = args[2];
if (tenantId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
  throw new Error("Workspace inválido.");
}

try {
  const client = maintenanceClient(mode);
  // Query each provider on its own: R2 rows can stay deferred for hours behind
  // their upload-capability window and must not fill the batch that Supabase
  // deletions are taken from.
  const pendingPhotos = async provider => {
    let query = client.from("photos").select("id, tenant_id, gallery_id, object_path, storage_provider, storage_etag, content_type, byte_size, created_at, storage_delete_absent_at")
      .not("deletion_requested_at", "is", null)
      .eq("storage_provider", provider)
      .order("deletion_requested_at").order("id").limit(100);
    if (tenantId) query = query.eq("tenant_id", tenantId);
    const { data, error } = await query;
    if (error) throw new Error("Não foi possível consultar exclusões pendentes.");
    return data;
  };
  const photos = [...await pendingPhotos("supabase"), ...await pendingPhotos("r2")];

  const r2Photos = photos.filter(photo => photo.storage_provider === "r2");
  let uploadSessions = [];
  if (r2Photos.length) {
    const { data, error: sessionsError } = await client.from("upload_sessions")
      .select("id, tenant_id, expires_at").eq("storage_provider", "r2")
      .in("id", r2Photos.map(photo => photo.id));
    if (sessionsError || !data) throw new Error("Não foi possível consultar a validade dos envios R2.");
    uploadSessions = data;
  }

  const counts = await cleanupPendingPhotoDeletions(client, photos, { uploadSessions });
  console.log(JSON.stringify(counts));
  if (counts.failed) process.exitCode = 1;
} catch {
  console.error("Limpeza de exclusões não concluída. Confira credenciais, migrações e disponibilidade do Supabase.");
  process.exitCode = 1;
}
