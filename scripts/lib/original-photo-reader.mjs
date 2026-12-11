import { InvalidPhotoError } from "./image-processing.mjs";

export function createOriginalPhotoReader({ client, r2AccessFactory }) {
  let r2Access;

  return async function readOriginalBytes(photo) {
    if (photo.storage_provider === "r2") {
      try {
        r2Access ??= await r2AccessFactory();
        return await r2Access.readVerifiedOriginal(photo);
      } catch (error) {
        if (error.message === "R2_ORIGINAL_CHANGED" || error.message === "UPLOAD_MISMATCH") {
          throw new InvalidPhotoError("Original diferente da foto confirmada.");
        }
        throw error;
      }
    }
    if (photo.storage_provider !== undefined && photo.storage_provider !== "supabase") {
      throw new Error("Provedor do original não disponível.");
    }
    const downloaded = await client.storage.from("gallery-originals").download(photo.object_path);
    if (downloaded.error || !downloaded.data) throw new Error("Original indisponível.");
    return Buffer.from(await downloaded.data.arrayBuffer());
  };
}
