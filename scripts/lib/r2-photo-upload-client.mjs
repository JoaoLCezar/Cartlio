const partBytes = 8 * 1024 * 1024;

function scopeOf(session) {
  if (session.storage_provider !== "r2") throw new Error("UPLOAD_PROVIDER_UNSUPPORTED");
  return { tenantId: session.tenant_id, galleryId: session.gallery_id, uploadId: session.id };
}

function apiError(body) {
  return typeof body?.error === "string" ? body.error : "R2_MULTIPART_UNAVAILABLE";
}

function validatedUploadUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password
      || !parsed.hostname.endsWith(".r2.cloudflarestorage.com")) throw new Error();
    return parsed.href;
  } catch {
    throw new Error("R2_MULTIPART_UNAVAILABLE");
  }
}

function validParts(parts, fileSize) {
  if (!Array.isArray(parts) || parts.length > Math.ceil(fileSize / partBytes)) {
    throw new Error("R2_MULTIPART_PARTS_MISMATCH");
  }
  const sizes = new Map();
  for (let index = 0; index < Math.ceil(fileSize / partBytes); index += 1) {
    sizes.set(index + 1, Math.min(partBytes, fileSize - index * partBytes));
  }
  const seen = new Set();
  for (const part of parts) {
    if (!Number.isInteger(part?.partNumber) || !sizes.has(part.partNumber) || seen.has(part.partNumber)
      || part.byteSize !== sizes.get(part.partNumber) || typeof part.etag !== "string"
      || !/^"[\x21\x23-\x7e]+"$/.test(part.etag)) {
      throw new Error("R2_MULTIPART_PARTS_MISMATCH");
    }
    seen.add(part.partNumber);
  }
  return { sizes, seen };
}

export function createR2PhotoUploadClient({
  fetcher = (...args) => fetch(...args),
  xhrFactory = () => new XMLHttpRequest(),
} = {}) {
  async function post(path, body) {
    let response;
    try {
      response = await fetcher(path, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
    } catch {
      throw new Error("R2_MULTIPART_UNAVAILABLE");
    }
    let value;
    try { value = await response.json(); } catch { throw new Error("R2_MULTIPART_UNAVAILABLE"); }
    if (!response.ok) throw new Error(apiError(value));
    return value;
  }

  function put(url, headers, body, onProgress, completed, total) {
    return new Promise((resolve, reject) => {
      let request;
      try {
        const target = validatedUploadUrl(url);
        request = xhrFactory();
        request.open("PUT", target);
        for (const [name, value] of Object.entries(headers ?? {})) request.setRequestHeader(name, value);
      } catch {
        reject(new Error("R2_MULTIPART_UNAVAILABLE"));
        return;
      }
      request.upload.onprogress = event => {
        if (event.lengthComputable) onProgress?.(Math.min(total, completed + event.loaded), total);
      };
      request.onload = () => {
        if (request.status >= 200 && request.status < 300) resolve();
        else reject(new Error("R2_MULTIPART_UNAVAILABLE"));
      };
      request.onerror = () => reject(new Error("R2_MULTIPART_UNAVAILABLE"));
      request.onabort = () => reject(new Error("UPLOAD_CLOSED"));
      try { request.send(body); } catch { reject(new Error("R2_MULTIPART_UNAVAILABLE")); }
    });
  }

  async function confirm(session) {
    const result = await post("/api/photo-uploads/confirmation", scopeOf(session));
    if (result.photoId !== session.id) throw new Error("R2_MULTIPART_UNAVAILABLE");
  }

  async function sendDirect(session, file, onProgress) {
    const authorization = await post("/api/photo-uploads/authorization", scopeOf(session));
    const url = validatedUploadUrl(authorization.url);
    try {
      await put(url, authorization.headers, file, onProgress, 0, file.size);
    } catch {
      // A lost PUT response may still mean the object was committed.
      await confirm(session);
      return;
    }
    await confirm(session);
  }

  async function sendMultipart(session, file, onProgress, resume = false) {
    if (file.size !== session.byte_size || file.type !== session.content_type) throw new Error("UPLOAD_MISMATCH");
    const scope = scopeOf(session);
    if (!resume && session.r2_multipart_state == null && session.r2_multipart_upload_id == null) {
      await post("/api/photo-uploads/multipart", { ...scope, operation: "start" });
    } else if (session.r2_multipart_state !== "started") {
      throw new Error("R2_MULTIPART_NOT_READY");
    }

    const listed = await post("/api/photo-uploads/multipart", { ...scope, operation: "listParts" });
    const { sizes, seen } = validParts(listed.parts, file.size);
    let completed = [...seen].reduce((sum, number) => sum + sizes.get(number), 0);
    onProgress?.(completed, file.size);
    for (const [partNumber, byteSize] of sizes) {
      if (seen.has(partNumber)) continue;
      const signed = await post("/api/photo-uploads/multipart", { ...scope, operation: "signPart", partNumber });
      if (signed.partNumber !== partNumber || signed.byteSize !== byteSize || signed.method !== "PUT") {
        throw new Error("R2_MULTIPART_PARTS_MISMATCH");
      }
      const start = (partNumber - 1) * partBytes;
      const part = file.slice(start, start + byteSize);
      await put(signed.url, {}, part, onProgress, completed, file.size);
      completed += byteSize;
      onProgress?.(completed, file.size);
    }
    const result = await post("/api/photo-uploads/multipart", { ...scope, operation: "complete" });
    if (result.photoId !== session.id) throw new Error("R2_MULTIPART_UNAVAILABLE");
  }

  return {
    async send(session, file, onProgress) {
      if (file.size !== session.byte_size || file.type !== session.content_type) throw new Error("UPLOAD_MISMATCH");
      return sendMultipart(session, file, onProgress);
    },

    async resume(session, file, onProgress) {
      if (file) {
        if (file.size !== session.byte_size || file.type !== session.content_type) throw new Error("UPLOAD_MISMATCH");
        if (session.r2_multipart_state === "started") return sendMultipart(session, file, onProgress, true);
        if (session.r2_multipart_state != null || session.r2_multipart_upload_id != null) {
          throw new Error("R2_MULTIPART_NOT_READY");
        }
        return sendDirect(session, file, onProgress);
      }
      if (session.r2_multipart_state === "started") {
        const listed = await post("/api/photo-uploads/multipart", { ...scopeOf(session), operation: "listParts" });
        const { sizes, seen } = validParts(listed.parts, session.byte_size);
        if (seen.size !== sizes.size) throw new Error("UPLOAD_MISSING");
        const result = await post("/api/photo-uploads/multipart", { ...scopeOf(session), operation: "complete" });
        if (result.photoId !== session.id) throw new Error("R2_MULTIPART_UNAVAILABLE");
        return;
      }
      if (session.r2_multipart_state != null || session.r2_multipart_upload_id != null) {
        throw new Error("R2_MULTIPART_NOT_READY");
      }
      await confirm(session);
    },

    async cancel(session) {
      const result = await post("/api/photo-uploads/multipart", { ...scopeOf(session), operation: "cancel" });
      if (result.canceled !== true) throw new Error("UPLOAD_CANCELLATION_PENDING");
    },
  };
}
