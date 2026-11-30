async function uploadToImgBB(base64Image, name = "rivu-image") {
  const apiKey = process.env.IMGBB_API_KEY;
  if (!apiKey) {
    throw new Error("IMGBB_API_KEY is not configured in environment variables.");
  }

  // Strip any data URI prefix if present
  const cleanBase64 = String(base64Image).replace(/^data:image\/[a-z0-9\-+.]+;base64,/, "");

  const params = new URLSearchParams();
  params.append("image", cleanBase64);
  params.append("name", String(name).slice(0, 60));

  const response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey.trim())}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: params.toString()
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok || !result.success || !result.data?.url) {
    const message = result.error?.message || `ImgBB upload failed (${response.status})`;
    throw new Error(message);
  }

  return {
    url: result.data.url,
    displayUrl: result.data.display_url || result.data.url,
    size: Number(result.data.size || 0)
  };
}

module.exports = { uploadToImgBB };
