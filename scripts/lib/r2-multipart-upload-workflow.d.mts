type Scope = { tenantId: string; galleryId: string; uploadId: string };

export function createR2MultipartUploadWorkflow(dependencies: {
  userClient: unknown;
  serviceClient: unknown;
  multipart: {
    start(reservation: unknown): Promise<string>;
    listParts(reservation: unknown): Promise<Array<{ partNumber: number; byteSize: number; etag: string }>>;
    signPart(reservation: unknown, partNumber: number): Promise<unknown>;
    complete(reservation: unknown): Promise<string>;
    abortAndCheckClosed(reservation: unknown): Promise<boolean>;
  };
  readObject?: (reservation: unknown) => Promise<unknown>;
  confirm?: (scope: Scope) => Promise<string>;
}): {
  start(scope: Scope): Promise<{ uploadId: string }>;
  listParts(scope: Scope): Promise<Array<{ partNumber: number; byteSize: number; etag: string }>>;
  signPart(input: Scope & { partNumber: number }): Promise<unknown>;
  complete(scope: Scope): Promise<string>;
  cancel(scope: Scope): Promise<boolean>;
};
