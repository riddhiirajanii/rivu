const crypto = require("node:crypto");

let cachedToken = null;
let cachedExpiry = 0;
let cachedFolderId = null;

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

async function getAccessToken() {
  if (cachedToken && Date.now() < cachedExpiry - 60_000) return cachedToken;

  const params = new URLSearchParams({
    client_id: required("GOOGLE_CLIENT_ID"),
    client_secret: required("GOOGLE_CLIENT_SECRET"),
    refresh_token: required("GOOGLE_REFRESH_TOKEN"),
    grant_type: "refresh_token"
  });

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.access_token) {
    throw new Error(`Google OAuth token refresh failed (${response.status}): ${result.error_description || result.error || "Unknown error"}`);
  }

  cachedToken = result.access_token;
  cachedExpiry = Date.now() + Number(result.expires_in || 3600) * 1000;
  return cachedToken;
}


async function getDriveFolderId() {
  if (cachedFolderId) return cachedFolderId;
  const token = await getAccessToken();
  const query = "name='RiVu Private Media' and mimeType='application/vnd.google-apps.folder' and trashed=false";
  const listUrl = "https://www.googleapis.com/drive/v3/files?q=" +
    encodeURIComponent(query) + "&fields=files(id,name)&pageSize=100";
  const listed = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const listJson = await listed.json().catch(() => ({}));
  if (!listed.ok) {
    throw new Error(`Could not find the RiVu Drive folder (${listed.status}): ${listJson.error?.message || "Google Drive API error"}`);
  }
  const existing = (listJson.files || []).find(file => file.name === "RiVu Private Media");
  if (existing?.id) {
    cachedFolderId = existing.id;
    return cachedFolderId;
  }

  const created = await fetch("https://www.googleapis.com/drive/v3/files?fields=id,name", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      name: "RiVu Private Media",
      mimeType: "application/vnd.google-apps.folder",
      appProperties: { app: "rivu" }
    })
  });
  const folder = await created.json().catch(() => ({}));
  if (!created.ok || !folder.id) {
    throw new Error(`Could not create the private RiVu Drive folder (${created.status}): ${folder.error?.message || "Google Drive API error"}`);
  }
  cachedFolderId = folder.id;
  return cachedFolderId;
}

async function createResumableSession({ name, mimeType, size }) {
  const token = await getAccessToken();
  const folderId = await getDriveFolderId();

  const response = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(size)
      },
      body: JSON.stringify({
        name: `${Date.now()}-${crypto.randomUUID()}-${String(name || "rivu-image").replace(/[^\w.\-]/g, "_").slice(-100)}`,
        mimeType,
        parents: [folderId],
        appProperties: { app: "rivu" }
      })
    }
  );

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Could not start Google Drive upload (${response.status}): ${detail.slice(0, 500)}`);
  }

  const location = response.headers.get("location");
  if (!location) throw new Error("Google Drive did not return a resumable upload URL.");
  return location;
}

async function uploadBufferToDrive({ name, mimeType, buffer }) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const sessionUrl = await createResumableSession({
    name,
    mimeType,
    size: bytes.length
  });

  const response = await fetch(sessionUrl, {
    method: "PUT",
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(bytes.length),
      "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length}`
    },
    body: bytes
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Google Drive upload failed (${response.status}): ${detail.slice(0, 500)}`);
  }

  const result = await response.json();
  if (!result.id) throw new Error("Google Drive upload completed without returning a file ID.");
  return result;
}

async function downloadDriveFile(fileId) {
  const token = await getAccessToken();
  return fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
}

async function deleteDriveFile(fileId) {
  const token = await getAccessToken();
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Google Drive delete failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
}

module.exports = {
  getAccessToken,
  createResumableSession,
  uploadBufferToDrive,
  downloadDriveFile,
  deleteDriveFile
};
