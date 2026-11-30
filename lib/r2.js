const crypto = require("node:crypto");

function config() {
  const required = [
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME"
  ];
  const missing = required.filter(name => !process.env[name]);
  if (missing.length) {
    throw new Error(`Cloudflare R2 is not configured. Missing: ${missing.join(", ")}`);
  }
  return {
    accountId: process.env.R2_ACCOUNT_ID,
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    bucket: process.env.R2_BUCKET_NAME
  };
}

function awsEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, c =>
    "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

function hmac(key, value, encoding) {
  return crypto.createHmac("sha256", key).update(value, "utf8").digest(encoding);
}

function signingKey(secret, date) {
  const kDate = hmac("AWS4" + secret, date);
  const kRegion = hmac(kDate, "auto");
  const kService = hmac(kRegion, "s3");
  return hmac(kService, "aws4_request");
}

function presign(method, key, options = {}) {
  const cfg = config();
  const expires = Math.min(Math.max(Number(options.expires || 900), 1), 604800);
  const contentType = options.contentType || "";
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri =
    `/${awsEncode(cfg.bucket)}/` +
    String(key).split("/").map(awsEncode).join("/");

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const credential = `${cfg.accessKeyId}/${scope}`;
  const signedHeaders = contentType ? "content-type;host" : "host";

  const query = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", credential],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expires)],
    ["X-Amz-SignedHeaders", signedHeaders]
  ].map(([k, v]) => `${awsEncode(k)}=${awsEncode(v)}`).sort().join("&");

  const canonicalHeaders = contentType
    ? `content-type:${String(contentType).trim()}\nhost:${host}\n`
    : `host:${host}\n`;

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    query,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD"
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    crypto.createHash("sha256").update(canonicalRequest).digest("hex")
  ].join("\n");

  const signature = hmac(
    signingKey(cfg.secretAccessKey, date),
    stringToSign,
    "hex"
  );

  return `https://${host}${canonicalUri}?${query}&X-Amz-Signature=${signature}`;
}

function createObjectKey(roomId, userId, contentType) {
  const extensions = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/heic": "heic",
    "image/heif": "heif"
  };
  const extension = extensions[contentType];
  if (!extension) throw new Error("Unsupported image format.");
  return `rooms/${roomId}/users/${userId}/${crypto.randomUUID()}.${extension}`;
}

function presignUpload(key, contentType, expires = 900) {
  return presign("PUT", key, { contentType, expires });
}

function presignDownload(key, expires = 3600) {
  return presign("GET", key, { expires });
}

async function putObject(key, buffer, contentType) {
  const url = presignUpload(key, contentType, 3600);
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: buffer
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`R2 upload failed (${response.status}): ${detail.slice(0, 500)}`);
  }
}

module.exports = {
  config,
  createObjectKey,
  presignUpload,
  presignDownload,
  putObject
};
