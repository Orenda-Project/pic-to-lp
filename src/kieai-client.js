/**
 * Kie.ai Client
 *
 * Thin wrapper around the Kie.ai jobs API (createTask + poll loop). Models
 * are selected by language so RTL non-Latin scripts get the higher resolution
 * they need for glyph fidelity.
 *
 * Routing:
 *   language='en' or 'sw' → gpt-image-2-image-to-image at 1K (~$0.03/img, ~80s)
 *   language ∈ {'ur','sd','pa','ar'} → gpt-image-2-image-to-image at 2K (~$0.05/img, ~4 min)
 *
 * The 2K Urdu/Sindhi/Punjabi/Arabic path saves ~$0.08/LP vs nano-banana-pro
 * at the cost of ~60s extra latency. Take the saving and tell the teacher
 * upfront via the multilingual wait message (see wait-message.js).
 *
 * NOTE: Different model identifier prefix means different request shape:
 *   gpt-image-2-image-to-image    → uses `input_urls` array
 *   nano-banana-pro / nano-banana-2 → use `image_input` array
 * (We don't use the nano-banana variants in production today, but kept the
 *  detection logic for future flexibility.)
 */

const https = require('https');

const KIE_API_HOST = 'api.kie.ai';
const SOCKET_TIMEOUT_MS = 60000;
const RETRY_TRANSIENT_RE = /ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket timeout|socket hang up/;

const KIE_API_KEY = process.env.KIE_API_KEY;
const KIE_MAX_ATTEMPTS = parseInt(process.env.KIE_MAX_ATTEMPTS, 10) || 120;
const KIE_POLL_INTERVAL = parseInt(process.env.KIE_POLL_INTERVAL, 10) || 8000;

/**
 * Pick model + resolution by language.
 *
 * @param {string} language - 'en' | 'sw' | 'ur' | 'sd' | 'pa' | 'ar'
 * @returns {{model: string, resolution: string, costUsdPerPage: number, expectedSec: number, upperSec: number}}
 */
function pickBackend(language) {
  // Latin-script languages → 1K (cheaper + faster; sufficient glyph fidelity
  // for Latin). RTL non-Latin → 2K (Nastaliq + Naskh glyphs need the extra
  // pixels per character).
  const LATIN_SCRIPT = ['en', 'sw']; // English, Kiswahili
  if (LATIN_SCRIPT.includes(language)) {
    return {
      model: 'gpt-image-2-image-to-image',
      resolution: '1K',
      costUsdPerPage: 0.03,
      expectedSec: 90,
      upperSec: 180,
    };
  }
  // Urdu (Nastaliq), Sindhi (Naskh Sindhi), Punjabi (Shahmukhi/Nastaliq),
  // Arabic (Naskh)
  return {
    model: 'gpt-image-2-image-to-image',
    resolution: '2K',
    costUsdPerPage: 0.05,
    expectedSec: 240,
    upperSec: 420,
  };
}

/**
 * Pick the input-array field name for a given model.
 * Detection is by prefix because Kie.ai's API field name varies.
 */
function inputFieldFor(model) {
  if (model && model.startsWith('gpt-image-2')) return 'input_urls';
  return 'image_input'; // nano-banana-pro / nano-banana-2 / google/nano-banana-edit
}

function httpsRequestOnce(opts, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(opts, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (_) { reject(new Error(`Bad JSON from kie.ai: ${data.slice(0, 200)}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(SOCKET_TIMEOUT_MS, () => req.destroy(new Error('socket timeout')));
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function httpsRequest(opts, body, maxRetries = 5) {
  let lastErr;
  for (let i = 0; i < maxRetries; i++) {
    try { return await httpsRequestOnce(opts, body); }
    catch (e) {
      lastErr = e;
      const transient = RETRY_TRANSIENT_RE.test(e.message);
      if (!transient && i === 0) throw e;
      const wait = Math.min(2000 * Math.pow(2, i), 16000);
      console.warn(`Kie.ai retry ${i + 1}/${maxRetries}: ${e.message} (sleeping ${wait}ms)`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}

/**
 * Generate one image via Kie.ai (createTask + poll until success).
 *
 * @param {Object} opts
 * @param {string} opts.prompt        - The image prompt (under 10K chars)
 * @param {string[]} opts.inputUrls   - Reference image URLs (logo + textbook page)
 * @param {string} opts.language      - drives model + resolution
 * @param {string} opts.label         - Diagnostic label for logs
 * @returns {Promise<{success: boolean, url?: string, generationMs?: number, error?: string, model?: string, resolution?: string}>}
 */
async function generate({ prompt, inputUrls, language, label }) {
  if (!KIE_API_KEY) {
    return { success: false, error: 'KIE_API_KEY env var is missing' };
  }
  const backend = pickBackend(language);
  const inputField = inputFieldFor(backend.model);

  const payload = {
    model: backend.model,
    input: {
      prompt,
      [inputField]: inputUrls,
      aspect_ratio: '3:4',
      resolution: backend.resolution,
    },
  };
  // gpt-image-2 doesn't accept output_format; nano-banana variants do.
  if (!backend.model.startsWith('gpt-image-2')) {
    payload.input.output_format = 'png';
  }

  const t0 = Date.now();
  let create;
  try {
    create = await httpsRequest({
      method: 'POST',
      hostname: KIE_API_HOST,
      path: '/api/v1/jobs/createTask',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KIE_API_KEY}` },
    }, payload);
  } catch (e) {
    console.error('Kie.ai createTask threw', { label, error: e.message });
    return { success: false, error: `createTask failed: ${e.message}` };
  }

  const taskId = create?.data?.taskId;
  if (!taskId) {
    console.error('Kie.ai createTask returned no taskId', { label, response: JSON.stringify(create).slice(0, 300) });
    return { success: false, error: `createTask failed: ${JSON.stringify(create).slice(0, 200)}` };
  }
  console.log('Kie.ai task created', { label, taskId, model: backend.model, resolution: backend.resolution });

  for (let i = 0; i < KIE_MAX_ATTEMPTS; i++) {
    await new Promise((r) => setTimeout(r, KIE_POLL_INTERVAL));
    let info;
    try {
      info = await httpsRequest({
        method: 'GET',
        hostname: KIE_API_HOST,
        path: `/api/v1/jobs/recordInfo?taskId=${taskId}`,
        headers: { Authorization: `Bearer ${KIE_API_KEY}` },
      });
    } catch (e) {
      console.warn('Kie.ai poll threw, will retry next tick', { label, taskId, error: e.message });
      continue;
    }

    const state = info?.data?.state;
    if (state === 'success') {
      const generationMs = Date.now() - t0;
      let url;
      try {
        url = JSON.parse(info.data.resultJson).resultUrls[0];
      } catch (_) {
        return { success: false, error: 'Bad resultJson from Kie.ai' };
      }
      console.log('Kie.ai task success', { label, taskId, generationMs });
      return { success: true, url, generationMs, model: backend.model, resolution: backend.resolution };
    }
    if (state === 'fail') {
      const failMsg = info?.data?.failMsg || 'unknown';
      console.error('Kie.ai task failed', { label, taskId, failMsg });
      return { success: false, error: `kie.ai failed: ${failMsg}` };
    }
  }
  return { success: false, error: `kie.ai timeout after ${KIE_MAX_ATTEMPTS} polls` };
}

module.exports = { generate, pickBackend, inputFieldFor };
