/**
 * Metadata Extractor
 *
 * Single vision call over all collected pages + the original caption. Returns
 * best-effort {grade, subject, topic, ocr_text, language}. Any field may be
 * null — the form-driven UI you build on top can let the teacher fill the
 * gaps and edit the rest.
 *
 * Stack:
 *   - OpenAI gpt-4o-mini (override via PIC_LP_EXTRACTOR_MODEL env)
 *   - Caption pre-fill via ./caption-prefill — runs first, survives LLM failure
 *
 * Image URL handling: this module expects PUBLIC URLs. If your images live in
 * a private bucket (R2 / S3), presign them BEFORE calling extract(). OpenAI's
 * image-download will return 400 on raw-private URLs. (We learned this the
 * hard way — the metadata extractor was silently failing for weeks before
 * we noticed the form was opening with blank pre-fills.)
 */

const OpenAI = require('openai');
const { extractFromCaption, mergeWithCaption } = require('./caption-prefill');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const MODEL = process.env.PIC_LP_EXTRACTOR_MODEL || 'gpt-4o-mini';
const TIMEOUT_MS = 45000;

const VALID_SUBJECTS = ['Math', 'English', 'Urdu', 'Science', 'Social Studies', 'Sindhi', 'Islamiat', 'General Knowledge'];

/**
 * @param {Array<{url: string, mime: string}>} pages - PUBLIC URLs (presign first if private)
 * @param {string} caption
 * @returns {Promise<{grade: number|null, subject: string|null, topic: string|null, language: string|null, ocr_text: string}>}
 */
async function extract(pages, caption = '') {
  // Regex pre-pass over the caption — caption-derived fields flow into the
  // final result even if the LLM call fails or returns nulls.
  const captionPrefill = extractFromCaption(caption);

  if (!pages || pages.length === 0) {
    return mergeWithCaption({ grade: null, subject: null, topic: null, ocr_text: '' }, captionPrefill);
  }

  try {
    const imageContent = pages.slice(0, 5).map((p) => ({
      type: 'image_url',
      image_url: { url: p.url, detail: 'high' },
    }));

    const systemPrompt = [
      'You read photographed textbook pages from primary-school books and extract structured metadata.',
      '',
      'Return STRICT JSON ONLY with this exact shape:',
      '{',
      '  "grade": integer 1..12 or null,',
      '  "subject": one of [' + VALID_SUBJECTS.map(s => `"${s}"`).join(', ') + '] or null,',
      '  "topic": short topic title (under 80 chars) or null,',
      '  "ocr_text": full readable text of all pages, joined with \\n\\n between pages',
      '}',
      '',
      'Rules:',
      '- "grade" is the class/grade the textbook is for. Look for "Class 5", "Grade 3", page headers, etc. If unclear, null.',
      '- "subject" is the school subject. Math/English/Urdu/Science/Social Studies/Sindhi/Islamiat/General Knowledge only. If unclear, null.',
      '- "topic" is the chapter or lesson title. Keep it natural — use the exact wording printed on the page if possible. Translate to English if printed in another script.',
      '- "ocr_text" preserves the original script (Urdu, Sindhi, English, etc.). Include exercise text, examples, instructions. Skip page numbers and footers.',
      '',
      'Use the caption as a hint but do not over-trust it.',
      'No prose, no markdown — JSON only.',
    ].join('\n');

    const userText = [
      caption ? `Sender caption: "${caption.substring(0, 500)}"` : '(No caption)',
      `Number of pages: ${pages.length}`,
    ].join('\n');

    const completion = await openai.chat.completions.create(
      {
        model: MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: [{ type: 'text', text: userText }, ...imageContent],
          },
        ],
        max_tokens: 4000,
        temperature: 0,
        response_format: { type: 'json_object' },
      },
      { timeout: TIMEOUT_MS }
    );

    const raw = completion.choices?.[0]?.message?.content || '{}';
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      console.warn('Pic-LP extractor returned non-JSON', { raw: raw.substring(0, 200) });
      return mergeWithCaption({ grade: null, subject: null, topic: null, ocr_text: '' }, captionPrefill);
    }

    const grade = parsed.grade && Number.isInteger(parsed.grade) && parsed.grade >= 1 && parsed.grade <= 12
      ? parsed.grade
      : null;
    const subject = VALID_SUBJECTS.includes(parsed.subject) ? parsed.subject : null;
    const topic = typeof parsed.topic === 'string' && parsed.topic.trim().length > 0
      ? parsed.topic.trim().substring(0, 120)
      : null;
    const ocr_text = typeof parsed.ocr_text === 'string' ? parsed.ocr_text : '';

    // Caption-derived values WIN over LLM where both produced a value
    // (teacher's explicit ask outranks our inference from the page).
    const merged = mergeWithCaption({ grade, subject, topic, ocr_text }, captionPrefill);

    console.log('Pic-LP metadata extracted', {
      grade: merged.grade, subject: merged.subject, topic: merged.topic,
      language: merged.language,
      ocrTextLength: merged.ocr_text.length,
      pageCount: pages.length,
      captionContributed: !!(captionPrefill.grade || captionPrefill.subject || captionPrefill.topic || captionPrefill.language),
    });

    return merged;
  } catch (error) {
    console.error('Pic-LP metadata extraction failed (caption pre-fill still applies)', { error: error.message });
    return mergeWithCaption({ grade: null, subject: null, topic: null, ocr_text: '' }, captionPrefill);
  }
}

module.exports = { extract, VALID_SUBJECTS };
