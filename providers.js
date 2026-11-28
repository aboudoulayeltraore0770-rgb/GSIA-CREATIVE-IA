const REPLICATE_API = "https://api.replicate.com/v1";

function required(name) {
  const value = process.env[name];
  if (!value) {
    const err = new Error(`Variable Railway manquante : ${name}`);
    err.status = 503;
    throw err;
  }
  return value;
}

function imageAspect(size) {
  if (size === "1536x1024") return "3:2";
  if (size === "1024x1536") return "2:3";
  return "1:1";
}

function stylePrompt(prompt, style) {
  const styles = {
    natural: "Photorealistic, natural lighting, realistic details.",
    cinematic: "Cinematic composition, dramatic professional lighting, film color grading.",
    illustration: "High-quality digital illustration, clean shapes, refined details.",
    artistic: "Artistic visual, expressive composition, sophisticated color palette."
  };
  return `${prompt}\n\nVisual direction: ${styles[style] || styles.natural}`;
}

async function replicateRequest(url, options = {}) {
  const token = required("REPLICATE_API_TOKEN");
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(body.detail || body.error || body.title || `Replicate a répondu ${response.status}`);
    err.status = response.status === 429 ? 429 : 502;
    throw err;
  }
  return body;
}

async function createPrediction(type, prompt, options = {}) {
  const imageModel = process.env.REPLICATE_IMAGE_MODEL || "black-forest-labs/flux-schnell";
  const videoModel = process.env.REPLICATE_VIDEO_MODEL || "minimax/hailuo-2.3-fast";
  const model = type === "image" ? imageModel : videoModel;

  if (!/^[a-z0-9-]+\/[a-z0-9._-]+$/i.test(model)) {
    const err = new Error("Nom de modèle Replicate invalide. Utilisez owner/model.");
    err.status = 500;
    throw err;
  }

  let input;
  if (type === "image") {
    input = {
      prompt: stylePrompt(prompt, options.style),
      aspect_ratio: imageAspect(options.size),
      output_format: "webp",
      output_quality: 90,
      num_outputs: 1
    };
  } else {
    input = {
      prompt,
      duration: Number(options.duration) >= 10 ? 10 : 6,
      resolution: "768p",
      prompt_optimizer: true
    };
    if (options.firstFrameUrl) input.first_frame_image = options.firstFrameUrl;
  }

  return replicateRequest(`${REPLICATE_API}/models/${model}/predictions`, {
    method: "POST",
    body: JSON.stringify({ input })
  });
}

async function getPrediction(predictionId) {
  if (!/^[a-z0-9]+$/i.test(predictionId)) {
    const err = new Error("Identifiant de génération invalide.");
    err.status = 400;
    throw err;
  }
  return replicateRequest(`${REPLICATE_API}/predictions/${encodeURIComponent(predictionId)}`, {
    method: "GET",
    headers: { "Content-Type": "application/json" }
  });
}

function outputUrl(output) {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) {
    const first = output[0];
    if (typeof first === "string") return first;
    if (first && typeof first.url === "function") return first.url();
    if (first && typeof first.url === "string") return first.url;
  }
  if (output && typeof output.url === "function") return output.url();
  if (output && typeof output.url === "string") return output.url;
  return null;
}

module.exports = { createPrediction, getPrediction, outputUrl };
