# RiVu — Vercel edition

RiVu is a private couples app deployed as a static frontend plus Vercel serverless API.

## Architecture

- Frontend: `public/`
- API: `api/[...route].js` with explicit route wrappers for Vercel
- App data: Neon PostgreSQL (accounts, messages, plans, memories, and private media metadata)
- Image binaries: Google Drive in a private `RiVu Private Media` folder, accessed only by the backend
- Chat and presence: authenticated HTTP polling
- Authentication: scrypt password hashes and HTTP-only, Secure/SameSite cookies
- Push notifications: Web Push with VAPID keys

New photos are uploaded in 256 KiB resumable chunks through authenticated RiVu API routes. Google Drive files are not made public and no `webViewLink` or public permission is generated. When a signed-in RiVu member requests `/api/media/:id`, the API checks that they belong to the same RiVu room and streams the file from Drive.

## Setup and deployment

Follow `DEPLOYMENT.md` and `GOOGLE-DRIVE-SETUP.md`. Do not commit `.env`, OAuth refresh tokens, database credentials, VAPID private keys, or migration backups.

## Existing SQLite data

The original SQLite database files are retained under `data/` in this archive. The existing `migration/migrate-sqlite.cjs` remains available for the separate SQLite-to-Neon import.

## Migrate existing Base64 images

The new app continues to display old Base64 images until they are migrated. The migration script defaults to a read-only dry run:

```bash
npm install
npm run migrate:images:drive
```

After configuring Google Drive credentials and deploying the updated app, run:

```bash
npm run migrate:images:drive -- --apply
```

Before changing any Neon image value, the script writes a local JSON backup containing the original Base64 images to `migration/backups/`. It uploads each image to Drive first, creates a `media_files` row second, and only then replaces the Base64 value with a private `/api/media/:id` reference. If an upload fails, that specific Neon value is left untouched. The backup is private and must not be committed or shared.

Verify profile pictures, scrapbook photos, and doodles on both devices before deleting any backup. The migration does not delete original images from Neon until each corresponding Drive upload has succeeded and its new reference has been stored.

## Important limits and privacy

- Google Drive storage counts against the Google account's shared storage allowance (Drive, Gmail, and Photos). It is not unlimited.
- Google API quotas and account storage limits still apply.
- No app-side image compression is performed.
- Image access is private to authenticated RiVu room members. Do not manually change the Drive folder or file sharing settings to "Anyone with the link".
- Deleting a memory from RiVu does not currently delete its Drive file; this avoids accidental permanent data loss but may leave unused files in Drive.
- The Heart Dump "sensitive" label is not a separate privacy boundary; entries remain shared with the room.
