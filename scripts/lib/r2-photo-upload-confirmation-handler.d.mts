export function handleR2PhotoUploadConfirmation(
  scope: { tenantId: string; galleryId: string; uploadId: string },
  dependencies: { userClient: unknown; serviceClient: unknown },
): Promise<Response>;
