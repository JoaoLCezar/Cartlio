import assert from "node:assert/strict";
import test from "node:test";
import { createOriginalPhotoReader } from "../scripts/lib/original-photo-reader.mjs";
import { InvalidPhotoError } from "../scripts/lib/image-processing.mjs";

const photo = {
  id: "44444444-4444-4444-8444-444444444444",
  object_path: "original.jpg",
  storage_provider: "r2",
  byte_size: 3,
  content_type: "image/jpeg",
};

test("original reader sends R2 photos only to the verified R2 reader", async () => {
  const calls = [];
  const reader = createOriginalPhotoReader({
    client: { storage: { from() { calls.push("supabase"); throw new Error("unexpected Supabase read"); } } },
    r2AccessFactory: async () => ({ async readVerifiedOriginal(value) { calls.push(value); return Buffer.from("r2!"); } }),
  });

  assert.equal((await reader(photo)).toString(), "r2!");
  assert.deepEqual(calls, [photo]);
});

test("original reader defaults legacy photos to Supabase and rejects unknown providers", async () => {
  const calls = [];
  const reader = createOriginalPhotoReader({
    client: { storage: { from(bucket) { calls.push(bucket); return { async download(path) { calls.push(path); return { data: new Blob(["old"]), error: null }; } }; } } },
    r2AccessFactory: async () => { calls.push("r2"); throw new Error("must not initialize R2"); },
  });

  assert.equal((await reader({ object_path: "legacy.jpg" })).toString(), "old");
  await assert.rejects(reader({ ...photo, storage_provider: "unknown" }), { message: "Provedor do original não disponível." });
  assert.deepEqual(calls, ["gallery-originals", "legacy.jpg"]);
});

test("original reader marks a changed R2 original invalid so processing removes its derivatives", async () => {
  const reader = createOriginalPhotoReader({
    client: {},
    r2AccessFactory: async () => ({ async readVerifiedOriginal() { throw new Error("R2_ORIGINAL_CHANGED"); } }),
  });

  await assert.rejects(reader(photo), InvalidPhotoError);
});
