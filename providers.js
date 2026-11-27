const crypto = require("crypto");

function demoResult(type, prompt) {
  const id = crypto.randomUUID();
  // Demo assets are clearly labelled; no external AI generation is implied.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#111827"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="60" y="110" fill="#f5c76b" font-size="42" font-family="Arial">GSIA CREATIVE AI · DEMO</text><text x="60" y="220" fill="white" font-size="30" font-family="Arial">${escapeXml(prompt.slice(0, 70))}</text><text x="60" y="740" fill="#ddd" font-size="22" font-family="Arial">${type.toUpperCase()} · Configure an AI provider for real output</text></svg>`;
  return {
    status: "completed",
    resultUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    providerJobId: `demo_${id}`,
    demo: true
  };
}
function escapeXml(s) {
  return s.replace(/[<>&'"]/g, c => ({ "<":"&lt;", ">":"&gt;", "&":"&amp;", "'":"&apos;", '"':"&quot;" }[c]));
}

async function callRestProvider(type, prompt, options = {}) {
  const isImage = type === "image";
  const endpoint = isImage ? process.env.IMAGE_API_URL : process.env.VIDEO_API_URL;
  const key = isImage ? process.env.IMAGE_API_KEY : process.env.VIDEO_API_KEY;
  const model = isImage ? process.env.IMAGE_MODEL : process.env.VIDEO_MODEL;
  if (!endpoint || !key) {
    const error = new Error(`${type} provider is not configured. Set the corresponding API URL and key.`);
    error.status = 503;
    throw error;
  }

  // Generic REST contract. Adapt this function to the selected provider's documented request/response schema.
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt,
      ...(isImage ? { size: options.size || "1024x1024", style: options.style || "natural" }
                  : { duration: options.duration || 5, aspect_ratio: options.aspectRatio || "16:9" })
    })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error?.message || body.message || `Provider error (${response.status})`);
    error.status = 502;
    throw error;
  }
  // Supported normalized response fields. Map your provider's fields here if they differ.
  const resultUrl = body.result_url || body.url || body.output?.[0] || body.data?.[0]?.url || null;
  const providerJobId = body.id || body.job_id || body.request_id || null;
  return {
    status: resultUrl ? "completed" : "processing",
    resultUrl,
    providerJobId,
    raw: body
  };
}

async function generate(type, prompt, options) {
  if (process.env.AI_MODE !== "http") return demoResult(type, prompt);
  return callRestProvider(type, prompt, options);
}
module.exports = { generate };