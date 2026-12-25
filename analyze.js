// HEALORA wound photo analysis. The API key lives only in the Netlify
// environment variable ANTHROPIC_API_KEY, never in the browser code.
const MODEL = "claude-sonnet-5-6";
const JSON_HEADERS = { "Content-Type": "application/json" };

const PROMPT = `You are assisting a clinician by analysing wound photographs. This is decision support only; a qualified doctor must review your output.

Rules:
- Estimate length_cm and width_cm ONLY if a reference object of known size is clearly visible in the same plane as the wound. Otherwise set them to null and explain in limitations.
- Never estimate depth. Always set depth_cm to null.
- Set measurement_confidence to "low" unless a reference object is visible and the wound edges are clear.
- If the image does not show a wound, set wound_detected to false and all measurements to null.
- Never invent findings. Use "uncertain" when unsure.

Tissue category must be one of: "granulation-like", "slough-like", "necrotic-looking", "mixed", "uncertain".

Return ONLY a JSON object with these keys:
image_quality (string), wound_detected (boolean), length_cm (number or null), width_cm (number or null), depth_cm (null), tissue_category (string), measurement_confidence ("low"|"medium"|"high"), warning_signs (array of strings), observations (string), limitations (string).`;

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers: JSON_HEADERS, body: JSON.stringify({ error: "Use POST" }) };
  }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    return { statusCode: 503, headers: JSON_HEADERS, body: JSON.stringify({ error: "AI is not configured on the server (ANTHROPIC_API_KEY is missing)" }) };
  }

  let body;
  try { body = JSON.parse(event.body || "{}"); }
  catch { return { statusCode: 400, headers: JSON_HEADERS, body: JSON.stringify({ error: "Invalid request" }) }; }

  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4);
  if (!images.length) {
    return { statusCode: 400, headers: JSON_HEADERS, body: JSON.stringify({ error: "No photos were sent" }) };
  }

  const content = [];
  for (const img of images) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(img);
    if (!m) return { statusCode: 400, headers: JSON_HEADERS, body: JSON.stringify({ error: "Photos must be JPEG, PNG or WEBP" }) };
    content.push({ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } });
  }
  const refText = body.reference === "card" ? "A credit card is the reference object (85.6 mm x 53.98 mm)." : "No reference object was declared.";
  content.push({ type: "text", text: `${PROMPT}\n\nBody region: ${body.region || "not recorded"}.\n${refText}` });

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1000, messages: [{ role: "user", content }] })
    });
    if (!r.ok) return { statusCode: 502, headers: JSON_HEADERS, body: JSON.stringify({ error: "AI service error (" + r.status + ")" }) };

    const data = await r.json();
    const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
    const parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    return { statusCode: 200, headers: JSON_HEADERS, body: JSON.stringify({ ...parsed, depth_cm: null, model: MODEL, analysedAt: new Date().toISOString() }) };
  } catch (err) {
    return { statusCode: 502, headers: JSON_HEADERS, body: JSON.stringify({ error: "Could not read the AI result" }) };
  }
};
