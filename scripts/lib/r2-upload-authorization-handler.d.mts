export function handleR2UploadAuthorization(
  scope: { tenantId: string; galleryId: string; uploadId: string },
  dependencies: {
    userClient: unknown;
    serviceClient: unknown;
    signUpload?: (reservation: unknown) => Promise<unknown>;
  },
): Promise<Response>;
