import { validPhotoSignature } from "./photo-validation";
import { normalizedPhotoFilename, uploadError, type UploadSession } from "./upload-lifecycle";
import type { createClient } from "./supabase/client";
import { createPhotoUploadTransport } from "./supabase/photo-upload-transport";
import { createR2PhotoUploadClient } from "../../scripts/lib/r2-photo-upload-client.mjs";

function matchesReservation(session: UploadSession, file: File) {
  return file.size === session.byte_size && file.type === session.content_type &&
    normalizedPhotoFilename(file.name) === session.original_filename;
}

async function hasPhotoSignature(file: File) {
  return validPhotoSignature(file.type, new Uint8Array(await file.slice(0, 8).arrayBuffer()));
}

export function createPhotoUploadFlow(supabase: ReturnType<typeof createClient>) {
  const transport = createPhotoUploadTransport(supabase);
  const r2Transport = createR2PhotoUploadClient();

  return (tenantId: string, galleryId: string) => {
    const scope = (uploadId: string) => ({ p_tenant_id: tenantId, p_gallery_id: galleryId, p_upload_id: uploadId });

    function requireSupportedProvider(session: UploadSession) {
      if (session.storage_provider !== "supabase" && session.storage_provider !== "r2") {
        throw new Error(uploadError("UPLOAD_PROVIDER_UNSUPPORTED"));
      }
    }

    async function runR2(operation: () => Promise<void>) {
      try { await operation(); }
      catch (cause) {
        throw new Error(uploadError(cause instanceof Error ? cause.message : ""));
      }
    }

    async function complete(session: UploadSession) {
      if (session.storage_provider === "r2") {
        await runR2(() => r2Transport.resume({ ...session, tenant_id: tenantId, gallery_id: galleryId }));
        return;
      }
      const result = await supabase.rpc("complete_photo_upload", scope(session.id));
      if (result.error || result.data !== session.id) throw new Error(uploadError(result.error?.message ?? ""));
    }

    return {
      async requireUser() {
        const { data: { user }, error } = await supabase.auth.getUser();
        if (error || !user) throw new Error("Sua sessão expirou. Entre novamente e tente enviar as imagens.");
      },

      async send(file: File, onProgress?: (sent: number) => void) {
        if (!await hasPhotoSignature(file)) {
          throw new Error(`O conteúdo de “${file.name}” não corresponde a uma imagem JPEG ou PNG.`);
        }
        const response = await fetch("/api/photo-uploads/reservations", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId,
            galleryId,
            uploadId: crypto.randomUUID(),
            filename: normalizedPhotoFilename(file.name),
            contentType: file.type,
            byteSize: file.size,
          }),
        });
        const reserved = await response.json().catch(() => null) as UploadSession | { error?: string } | null;
        if (!response.ok || !reserved || !("id" in reserved)) {
          const code = reserved && "error" in reserved ? reserved.error : "";
          throw new Error(uploadError(code ?? ""));
        }
        const session = reserved as UploadSession;
        requireSupportedProvider(session);
        if (!matchesReservation(session, file)) throw new Error("O arquivo não corresponde à reserva deste envio.");
        if (session.storage_provider === "r2") {
          await runR2(() => r2Transport.send({ ...session, tenant_id: tenantId, gallery_id: galleryId }, file, onProgress));
          return;
        }
        await transport.send(session, file, onProgress);
        await complete(session);
      },

      async resume(session: UploadSession, file?: File, onProgress?: (sent: number, size: number) => void) {
        requireSupportedProvider(session);
        if (session.storage_provider === "r2") {
          if (file && !matchesReservation(session, file)) {
            throw new Error("Selecione um arquivo com o mesmo nome, tamanho e tipo do envio pendente.");
          }
          if (file && !await hasPhotoSignature(file)) {
            throw new Error("O conteúdo do arquivo não corresponde a uma imagem JPEG ou PNG.");
          }
          await runR2(() => r2Transport.resume({ ...session, tenant_id: tenantId, gallery_id: galleryId }, file, onProgress));
          return;
        }
        if (file) {
          if (!matchesReservation(session, file)) {
            throw new Error("Selecione um arquivo com o mesmo nome, tamanho e tipo do envio pendente.");
          }
          if (!await hasPhotoSignature(file)) {
            throw new Error("O conteúdo do arquivo não corresponde a uma imagem JPEG ou PNG.");
          }
          await transport.send(session, file, onProgress);
        }
        // A transfer may already have succeeded despite a lost browser response.
        await complete(session);
      },

      async cancel(session: UploadSession) {
        requireSupportedProvider(session);
        if (session.storage_provider === "r2") {
          await runR2(() => r2Transport.cancel({ ...session, tenant_id: tenantId, gallery_id: galleryId }));
          return;
        }
        const started = await supabase.rpc("begin_upload_cancellation", scope(session.id));
        if (started.error) throw new Error("Não foi possível descartar o envio. Tente novamente.");
        if (started.data === null) return;
        await transport.discard(session, started.data);
        const finished = await supabase.rpc("finish_upload_cancellation", scope(session.id));
        if (finished.error || finished.data !== true) {
          throw new Error("A limpeza ficou pendente. Tente descartar o envio novamente.");
        }
      },
    };
  };
}
