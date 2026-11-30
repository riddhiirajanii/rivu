#!/usr/bin/env node
"use strict";

// Safe, resumable-in-practice legacy image migration.
// Default mode is read-only. Pass --apply to back up and migrate.
require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const { neon } = require("@neondatabase/serverless");
const { uploadBufferToDrive } = require("../lib/google-drive");

const sql = neon(process.env.DATABASE_URL || "");
const APPLY = process.argv.includes("--apply");

function decodeDataUrl(value) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(value || "");
  if (!match) throw new Error("Unsupported legacy image data URL.");
  const mimeType = match[1].toLowerCase();
  if (!/^image\/(jpeg|jpg|png|webp|gif|heic|heif|avif)$/.test(mimeType)) {
    throw new Error(`Unsupported legacy image type: ${mimeType}`);
  }
  return {
    mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType,
    buffer: Buffer.from(match[2], "base64")
  };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing.");
  if (APPLY && (!process.env.GOOGLE_CLIENT_ID ||
      !process.env.GOOGLE_CLIENT_SECRET ||
      !process.env.GOOGLE_REFRESH_TOKEN)) {
    throw new Error("Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REFRESH_TOKEN before --apply.");
  }

  const users = await sql`
    SELECT id, room_id, name, avatar
    FROM users
    WHERE avatar LIKE 'data:image/%'
    ORDER BY id
  `;

  const items = await sql`
    SELECT id, user_id, room_id, type, payload
    FROM items
    WHERE (payload->>'photo') LIKE 'data:image/%'
       OR (payload->>'image') LIKE 'data:image/%'
    ORDER BY id
  `;

  const itemImageCount = items.reduce((count, row) => {
    const payload = typeof row.payload === "string"
      ? JSON.parse(row.payload)
      : row.payload;
    return count + ["photo", "image"].filter(key =>
      typeof payload?.[key] === "string" &&
      payload[key].startsWith("data:image/")
    ).length;
  }, 0);

  console.log(`Legacy profile pictures: ${users.length}`);
  console.log(`Legacy scrapbook/doodle images: ${itemImageCount}`);

  if (!APPLY) {
    console.log("\nDRY RUN ONLY. No image or database records were changed.");
    console.log("After deploying the updated RiVu app and configuring Google Drive, run:");
    console.log("  npm run migrate:images:drive -- --apply");
    return;
  }

  const backupDir = path.join(__dirname, "backups");
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const backupPath = path.join(
    backupDir,
    `rivu-image-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
  );

  // Save the complete old Base64 strings locally BEFORE any database update.
  const backup = {
    createdAt: new Date().toISOString(),
    warning: "Contains private original image data. Keep this file secure and out of Git.",
    users: users.map(row => ({
      id: Number(row.id),
      room_id: Number(row.room_id),
      avatar: row.avatar
    })),
    items: items.map(row => ({
      id: Number(row.id),
      user_id: Number(row.user_id),
      room_id: Number(row.room_id),
      type: row.type,
      payload: typeof row.payload === "string"
        ? JSON.parse(row.payload)
        : row.payload
    }))
  };

  fs.writeFileSync(backupPath, JSON.stringify(backup), {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600
  });
  console.log(`\nBackup written first: ${backupPath}`);

  await sql`
    CREATE TABLE IF NOT EXISTS media_files (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      room_id BIGINT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      drive_file_id TEXT NOT NULL UNIQUE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS media_files_room_id
    ON media_files(room_id, id)
  `;

  let migrated = 0;
  let failed = 0;

  async function migrateOne({ userId, roomId, fileName, dataUrl, update }) {
    const { mimeType, buffer } = decodeDataUrl(dataUrl);
    const driveFile = await uploadBufferToDrive({
      name: fileName,
      mimeType,
      buffer
    });

    const [media] = await sql`
      INSERT INTO media_files(
        user_id, room_id, drive_file_id, file_name,
        mime_type, size_bytes, created_at
      )
      VALUES(
        ${userId}, ${roomId}, ${driveFile.id}, ${fileName},
        ${mimeType}, ${buffer.length}, ${new Date().toISOString()}
      )
      RETURNING id
    `;

    const mediaUrl = `/api/media/${Number(media.id)}`;

    // Update Neon only after Google Drive confirms the upload and media row exists.
    await update(mediaUrl);
    migrated++;
    console.log(`Migrated ${fileName} -> ${mediaUrl}`);
  }

  for (const row of users) {
    try {
      await migrateOne({
        userId: Number(row.id),
        roomId: Number(row.room_id),
        fileName: `profile-${row.id}`,
        dataUrl: row.avatar,
        update: async url => {
          await sql`UPDATE users SET avatar = ${url} WHERE id = ${row.id}`;
        }
      });
    } catch (error) {
      failed++;
      console.error(`Profile ${row.id} was NOT changed:`, error.message);
    }
  }

  for (const row of items) {
    const payload = typeof row.payload === "string"
      ? JSON.parse(row.payload)
      : { ...row.payload };

    for (const key of ["photo", "image"]) {
      const value = payload?.[key];
      if (typeof value !== "string" || !value.startsWith("data:image/")) continue;

      try {
        await migrateOne({
          userId: Number(row.user_id),
          roomId: Number(row.room_id),
          fileName: `${row.type}-${row.id}-${key}`,
          dataUrl: value,
          update: async url => {
            payload[key] = url;
            await sql`
              UPDATE items
              SET payload = ${JSON.stringify(payload)}::jsonb,
                  updated_at = ${new Date().toISOString()}
              WHERE id = ${row.id}
            `;
          }
        });
      } catch (error) {
        failed++;
        console.error(`Item ${row.id} (${key}) was NOT changed:`, error.message);
      }
    }
  }

  console.log(`\nMigration finished. Uploaded and linked: ${migrated}. Failed: ${failed}.`);
  console.log(`Original Base64 backup remains at: ${backupPath}`);
  if (failed) {
    console.log("Fix the reported issue and run --apply again. Already-migrated images are skipped.");
    process.exitCode = 2;
  } else {
    console.log("Verify the images in RiVu on both devices before considering cleanup.");
    console.log("Do NOT delete the backup until you have independently verified the migration.");
  }
}

main().catch(error => {
  console.error("\nMigration stopped:", error.message);
  process.exitCode = 1;
});
