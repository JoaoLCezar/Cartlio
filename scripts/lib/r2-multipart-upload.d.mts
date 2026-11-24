export function createR2MultipartAccess(env?: NodeJS.ProcessEnv): {
  start(reservation: unknown): Promise<string>;
  listParts(reservation: unknown): Promise<Array<{ partNumber: number; byteSize: number; etag: string }>>;
  signPart(reservation: unknown, partNumber: number): Promise<{ url: string; method: "PUT"; partNumber: number; byteSize: number }>;
  complete(reservation: unknown): Promise<string>;
  abortAndCheckClosed(reservation: unknown): Promise<boolean>;
};
