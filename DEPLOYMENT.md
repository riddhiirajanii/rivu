# RiVu Deployment & Photo Storage Setup

Your app now uses **ImgBB** for storing photos.
- **100% Free forever**.
- **NO credit card or debit card needed** at all.
- **NO Google OAuth, no API consoles, no token refresh scripts**.
- Photos are stored on ImgBB servers, keeping your **Neon database size tiny (<2 MB)**.
- High-resolution camera photos are automatically compressed in the browser before upload for instant uploads.

---

## 1. Environment Variable

You only need **ONE** variable for photos:

```env
IMGBB_API_KEY=b9f07b0bccff8018664955ec7a3ecf3f
```

Make sure to add `IMGBB_API_KEY` in **Vercel** (`Project Settings -> Environment Variables`).

(Keep your existing `DATABASE_URL`, `RIVU_INVITE_CODE`, and `VAPID_*` variables as they are).

---

## 2. Deploy to Vercel

Push the changes to your Git repository:

```bash
git add .
git commit -m "Configure ImgBB free photo storage with automatic compression"
git push
```

Vercel will automatically redeploy the project. You are all set!
