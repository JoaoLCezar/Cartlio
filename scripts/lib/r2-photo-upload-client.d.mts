type Scope = { tenant_id: string; gallery_id: string; id: string };
type R2Session = Scope & {
  storage_provider: "supabase" | "r2";
  state: string;
  byte_size: number;
  content_type: string;
  r2_multipart_state?: string | null;
  r2_multipart_upload_id?: string | null;
};
type Progress = (sent: number, size: number) => void;

export function createR2PhotoUploadClient(dependencies?: {
  fetcher?: typeof fetch;
  xhrFactory?: () => XMLHttpRequest;
}): {
  send(session: R2Session, file: Blob, onProgress?: Progress): Promise<void>;
  resume(session: R2Session, file?: Blob, onProgress?: Progress): Promise<void>;
  cancel(session: R2Session): Promise<void>;
};
