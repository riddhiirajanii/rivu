# Google Drive setup for private RiVu image storage

This setup uses a Google account you control. RiVu's backend uses OAuth to upload and retrieve files. The browser never receives a Google access token or Drive file ID.

## What stays private

- The backend creates a folder named `RiVu Private Media` in the Google account's Drive.
- Files are uploaded into that folder without creating public sharing permissions.
- The database stores an internal media ID, not a public Drive URL.
- Images are served from `/api/media/:id`. That API requires a RiVu login and checks that the signed-in account belongs to the same RiVu room.
- Do not set the folder or its files to "Anyone with the link".

Use a Google account with enough available storage. Drive storage is shared with Gmail and Google Photos and is not unlimited.

## A. Enable the Google Drive API

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create a Google Cloud project for RiVu (or select a project you control).
3. Open **APIs & Services → Library**.
4. Search for **Google Drive API** and enable it.

## B. Create OAuth credentials

1. Open **Google Auth Platform** (or **APIs & Services → OAuth consent screen** in the older console).
2. Configure the app name (for example, `RiVu Private Photos`) and a support email.
3. Choose the audience appropriate for your account. If it is External and remains in Testing, add the Google account that will own RiVu's images as a test user.
4. Create an OAuth Client ID of type **Web application**.
5. Add this authorized redirect URI:

   `https://developers.google.com/oauthplayground`

6. Save the Client ID and Client Secret. Keep both private.

Use the narrow `drive.file` scope below. RiVu creates its own folder and files through this app; it does not need access to unrelated Drive files.

## C. Generate a refresh token

1. Open [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/).
2. Click the settings gear.
3. Enable **Use your own OAuth credentials** and enter the Client ID and Client Secret from step B.
4. Set the access type to **Offline** if that option is shown.
5. In Step 1, enter this scope:

   `https://www.googleapis.com/auth/drive.file`

6. Authorize with the Google account that should own RiVu's private images.
7. In Step 2, click **Exchange authorization code for tokens**.
8. Copy the **Refresh token**. Do not share it or paste it into the frontend.

If Google does not return a refresh token, revoke the old RiVu OAuth grant from your Google Account permissions and repeat the consent flow with offline access.

**OAuth testing-mode warning:** Google may expire refresh tokens after seven days when an External consent screen is in Testing mode and Drive scopes are requested. For ongoing use, configure the OAuth app for Production and follow any verification requirements Google presents. A private two-person app can still show an unverified-app warning depending on its consent-screen configuration; do not ignore Google's security warnings.

## D. Add environment variables

Add these in **Vercel → Project → Settings → Environment Variables** for Production (and Preview if you use it):

- `GOOGLE_CLIENT_ID` — OAuth Client ID
- `GOOGLE_CLIENT_SECRET` — OAuth Client Secret
- `GOOGLE_REFRESH_TOKEN` — refresh token from OAuth Playground

Redeploy after saving the variables.

For local migration, put the same three values in your local `.env` file along with `DATABASE_URL`. Never commit `.env`.

No `GOOGLE_DRIVE_FOLDER_ID` is required. The app creates and finds its own `RiVu Private Media` folder using the `drive.file` scope.

## E. Test privacy and uploads

1. Sign into RiVu and upload a small profile picture.
2. Upload one scrapbook photo and save one doodle.
3. Sign into the other RiVu account and verify the images display.
4. Confirm the files appear in the Google Drive account's `RiVu Private Media` folder.
5. In Drive, check that the folder and files are not shared publicly.
6. While signed out, `/api/media/<id>` should not reveal an image; it should return an authentication error.

## If the upload fails

- Confirm Google Drive API is enabled in the same Cloud project as the OAuth client.
- Confirm the refresh token was generated for the same Client ID and Client Secret.
- Confirm the token includes `drive.file`.
- Confirm the Google account has available Drive storage.
- Check Vercel Function logs for `Google OAuth token refresh failed`, `Could not create the private RiVu Drive folder`, or `Google Drive chunk upload failed`.
