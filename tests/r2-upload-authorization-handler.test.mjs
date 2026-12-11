import assert from "node:assert/strict";
import test from "node:test";
import { handleR2UploadAuthorization } from "../scripts/lib/r2-upload-authorization-handler.mjs";

const scope = {
  tenantId: "96240000-0000-4000-8000-000000000001",
  galleryId: "96240000-0000-4000-8000-000000000002",
  uploadId: "96240000-0000-4000-8000-000000000003",
};

function dependencies({ rpcError = null, user = { id: "96240000-0000-4000-8000-000000000004" } } = {}) {
  const calls = [];
  return {
    calls,
    userClient: { auth: { async getUser() { calls.push("auth"); return { data: { user } }; } } },
    serviceClient: {
      async rpc(name) { calls.push(name); return { data: { id: scope.uploadId }, error: rpcError }; },
    },
    async signUpload() { calls.push("sign"); return { url: "https://upload.example.test", method: "PUT" }; },
  };
}

async function result(response) {
  return { status: response.status, body: await response.json() };
}

test("authorization handler issues a no-store response after the capability helper succeeds", async () => {
  const deps = dependencies();
  const response = await handleR2UploadAuthorization(scope, deps);

  assert.deepEqual(await result(response), {
    status: 200,
    body: { url: "https://upload.example.test", method: "PUT" },
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(deps.calls, ["auth", "prepare_r2_upload_put", "sign"]);
});

test("authorization handler translates safe denial codes and hides infrastructure errors", async () => {
  for (const [message, expectedStatus, expectedError] of [
    ["UPLOAD_CONFIRMATION_DENIED", 403, "UPLOAD_CONFIRMATION_DENIED"],
    ["UPLOAD_NOT_FOUND", 404, "UPLOAD_NOT_FOUND"],
    ["UPLOAD_CLOSED", 409, "UPLOAD_CLOSED"],
    ["private database detail", 503, "UPLOAD_AUTHORIZATION_UNAVAILABLE"],
  ]) {
    const response = await handleR2UploadAuthorization(scope, dependencies({ rpcError: { message } }));
    assert.deepEqual(await result(response), { status: expectedStatus, body: { error: expectedError } });
  }
});
