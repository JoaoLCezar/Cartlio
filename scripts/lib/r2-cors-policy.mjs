const requiredHeaders = ["content-length", "content-type", "if-none-match", "x-amz-meta-write-id"];

export function createR2CorsPolicy(appUrl) {
  let url;
  try {
    url = new URL(appUrl);
  } catch {
    throw new Error("R2_CORS_APP_ORIGIN_INVALID");
  }

  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash
    || (url.pathname !== "/" && url.pathname !== "") || url.origin === "null"
    || url.hostname.includes("*")) {
    throw new Error("R2_CORS_APP_ORIGIN_INVALID");
  }

  return {
    rules: [{
      allowed: {
        origins: [url.origin],
        methods: ["PUT"],
        headers: requiredHeaders,
      },
      maxAgeSeconds: 3600,
    }],
  };
}
