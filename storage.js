const crypto = require("crypto");
const path = require("path");
const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");

let client;

function getConfig() {
  const required = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_BASE_URL"];
  const missing = required.filter(k => !process.env[k]);
  if (missing.length) {
    const err = new Error(`Stockage cloud non configuré. Variables manquantes : ${missing.join(", ")}`);
    err.status = 503;
    throw err;
  }
  return {
    bucket: process.env.R2_BUCKET,
    publicBase: process.env.R2_PUBLIC_BASE_URL.replace(/\/+$/, "")
  };
}

function getClient() {
  if (client) return client;
  getConfig();
  client = new S3Client({
    region: "auto",
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
    }
  });
  return client;
}

function safeExtension(contentType) {
  const map = {
    "image/webp": ".webp",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "video/mp4": ".mp4",
    "video/webm": ".webm"
  };
  return map[contentType] || "";
}

async function saveBuffer(buffer, contentType, folder = "media") {
  const cfg = getConfig();
  const ext = safeExtension(contentType);
  const key = `${folder}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}${ext}`;
  await getClient().send(new PutObjectCommand({
    Bucket: cfg.bucket,
    Key: key,
    Body: buffer,
    ContentType: contentType,
    CacheControl: "public, max-age=31536000, immutable"
  }));
  return { key, url: `${cfg.publicBase}/${key}` };
}

async function copyRemoteFile(sourceUrl, type) {
  if (!sourceUrl || !/^https:\/\//i.test(sourceUrl)) {
    const err = new Error("URL du résultat Replicate invalide.");
    err.status = 502;
    throw err;
  }
  const response = await fetch(sourceUrl, { redirect: "error" });
  if (!response.ok) throw new Error(`Impossible de récupérer le résultat Replicate (${response.status}).`);
  const contentType = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  const expected = type === "video" ? contentType.startsWith("video/") : contentType.startsWith("image/");
  if (!expected) throw new Error(`Format de fichier inattendu : ${contentType || "inconnu"}.`);
  const maxBytes = type === "video" ? 250 * 1024 * 1024 : 25 * 1024 * 1024;
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new Error("Le fichier généré dépasse la limite autorisée.");
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) throw new Error("Le fichier généré dépasse la limite autorisée.");
  return saveBuffer(buffer, contentType, type === "video" ? "videos" : "images");
}

module.exports = { saveBuffer, copyRemoteFile };
