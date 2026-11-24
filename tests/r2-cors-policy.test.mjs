import test from "node:test";
import assert from "node:assert/strict";
import { createR2CorsPolicy } from "../scripts/lib/r2-cors-policy.mjs";
import { generateR2CorsPolicy } from "../scripts/generate-r2-cors-policy.mjs";

test("R2 CORS policy allows only the configured secure app origin and upload methods", () => {
  assert.deepEqual(createR2CorsPolicy("https://cartlio.example.com"), {
    rules: [{
      allowed: {
        origins: ["https://cartlio.example.com"],
        methods: ["PUT"],
        headers: ["content-length", "content-type", "if-none-match", "x-amz-meta-write-id"],
      },
      maxAgeSeconds: 3600,
    }],
  });
});

test("R2 CORS policy rejects insecure, non-origin, or wildcard URLs", () => {
  for (const value of [
    "http://cartlio.example.com",
    "https://cartlio.example.com/path",
    "https://cartlio.example.com/?next=/",
    "https://user:password@cartlio.example.com",
    "https://*.example.com",
    "*",
    "",
  ]) {
    assert.throws(() => createR2CorsPolicy(value), { message: "R2_CORS_APP_ORIGIN_INVALID" }, value);
  }
});

test("R2 CORS policy generator requires an application URL", () => {
  assert.throws(() => generateR2CorsPolicy(" "), /Set QUADRICS_APP_URL/);
  assert.equal(generateR2CorsPolicy("https://cartlio.example.com/").rules[0].allowed.origins[0], "https://cartlio.example.com");
});
