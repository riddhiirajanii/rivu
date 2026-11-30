require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const { neon } = require("@neondatabase/serverless");
const { createObjectKey, putObject, config } = require("../lib/r2");

const sql = neon(process.env.DATABASE_URL);

function decodeImageDataUrl(value) {
  if (typeof value !== "string") return null;
  const match = value.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]*)$/);
  if (!match) return null;

  const contentType = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length) return null;

  return { contentType, buffer };
}

async function migrateImage(value, roomId, userId, label) {
  if (typeof value !== "string" || !value.startsWith("data:image/")) {
    return value;
  }

  const decoded = decodeImageDataUrl(value);
  if (!decoded) {
    console.warn(`Skipping ${label}: unsupported or invalid data URL (original remains in Neon).`);
    return value;
  }

  const key = createObjectKey(roomId, userId, decoded.contentType);
  await putObject(key, decoded.buffer, decoded.contentType);

  // The caller updates Neon only after the R2 upload above succeeds.
  return `r2://${key}`;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is missing. Add your Neon connection string to .env.");
  }
  config();

  const users = await sql`
    SELECT id, room_id, avatar
    FROM users
    WHERE avatar LIKE 'data:image/%'
    ORDER BY id
  `;

  const items = await sql`
    SELECT id, room_id, user_id, type, payload
    FROM items
    WHERE type IN ('scrapbook', 'draw')
    ORDER BY id
  `;

  const imageItems = items.filter(row => {
    const p = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
    return (typeof p?.photo === "string" && p.photo.startsWith("data:image/")) ||
      (typeof p?.image === "string" && p.image.startsWith("data:image/"));
  });

  // Create a local recovery copy BEFORE changing any Neon rows.
  const dataDir = path.join(process.cwd(), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const backupPath = path.join(
    dataDir,
    `r2-image-migration-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`
  );
  const backupLines = [];

  for (const user of users) {
    backupLines.push(JSON.stringify({
      table: "users",
      id: Number(user.id),
      room_id: Number(user.room_id),
      avatar: user.avatar
    }));
  }

  for (const row of imageItems) {
    backupLines.push(JSON.stringify({
      table: "items",
      id: Number(row.id),
      room_id: Number(row.room_id),
      user_id: Number(row.user_id),
      type: row.type,
      payload: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload
    }));
  }

  fs.writeFileSync(backupPath, backupLines.join("\n") + (backupLines.length ? "\n" : ""), {
    encoding: "utf8",
    flag: "wx"
  });

  console.log(`Recovery backup written to: ${backupPath}`);
  console.log(`Found ${users.length} profile image(s) and ${imageItems.length} item(s) containing images.`);

  let migratedProfiles = 0;
  let migratedItemImages = 0;
  let failed = 0;

  for (const user of users) {
    try {
      const newAvatar = await migrateImage(
        user.avatar,
        user.room_id,
        user.id,
        `profile ${user.id}`
      );
      if (newAvatar === user.avatar) continue;

      const result = await sql`
        UPDATE users
        SET avatar = ${newAvatar}
        WHERE id = ${user.id}
          AND avatar = ${user.avatar}
        RETURNING id
      `;
      if (result.length) migratedProfiles++;
      else console.warn(`Profile ${user.id} changed during migration; left untouched.`);
    } catch (error) {
      failed++;
      console.error(`Profile ${user.id} was not changed:`, error.message);
    }
  }

  for (const row of imageItems) {
    try {
      const original = typeof row.payload === "string"
        ? JSON.parse(row.payload)
        : row.payload;
      const updated = { ...original };
      let changed = false;
      let changedFields = 0;

      for (const field of ["photo", "image"]) {
        if (typeof updated[field] === "string" && updated[field].startsWith("data:image/")) {
          const nextValue = await migrateImage(
            updated[field],
            row.room_id,
            row.user_id,
            `item ${row.id} (${field})`
          );
          if (nextValue !== updated[field]) {
            updated[field] = nextValue;
            changed = true;
            changedFields++;
          }
        }
      }

      if (!changed) continue;

      const result = await sql`
        UPDATE items
        SET payload = ${JSON.stringify(updated)}::jsonb
        WHERE id = ${row.id}
          AND payload = ${JSON.stringify(original)}::jsonb
        RETURNING id
      `;

      if (!result.length) {
        console.warn(`Item ${row.id} changed during migration; its original Neon data was left untouched.`);
      } else {
        migratedItemImages += changedFields;
      }
    } catch (error) {
      failed++;
      console.error(`Item ${row.id} was not fully migrated:`, error.message);
    }
  }

  console.log("\nMigration finished.");
  console.log(`Profile images migrated: ${migratedProfiles}`);
  console.log(`Item image fields uploaded: ${migratedItemImages}`);
  console.log(`Failures: ${failed}`);
  console.log("Do not delete the local recovery backup until you have checked RiVu on both devices.");
  if (failed) process.exitCode = 1;
}

main().catch(error => {
  console.error("Image migration stopped. No original Neon image data is intentionally deleted before a successful R2 upload.");
  console.error(error);
  process.exitCode = 1;
});
