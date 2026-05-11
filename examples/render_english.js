/**
 * End-to-end example: photograph in → 2-page PDF out.
 *
 * Usage:
 *   node examples/render_english.js examples/sample_input.jpg
 *   node examples/render_english.js examples/sample_input.jpg ur
 *
 * Required env (see .env.example):
 *   KIE_API_KEY, OPENAI_API_KEY, R2_PUBLIC_DOMAIN, BRAND_LOGO_R2_KEY
 *
 * Assumes the input image is already accessible at a PUBLIC URL. For a real
 * deployment you'd upload to S3/R2 and pass the public URL; this demo cheats
 * by reading from a CDN-hosted sample if one is configured, or you can edit
 * the SAMPLE_PUBLIC_URL constant below.
 */

require('dotenv').config();
const path = require('path');
const fs = require('fs');

const { extract } = require('../src/metadata-extractor');
const PromptBuilder = require('../src/prompt-builder');
const KieaiClient = require('../src/kieai-client');
const { assemblePDF } = require('../src/pdf-assembler');

// =============================================================================
// EDIT THESE for your environment.
// Both URLs must be PUBLIC (no auth required) so the OpenAI vision call and
// Kie.ai render task can fetch them.
// =============================================================================
const SAMPLE_PUBLIC_URL = process.env.SAMPLE_PUBLIC_URL
  || 'https://example.com/path/to/your/source_english_g8.jpg';
const BRAND_LOGO_PUBLIC_URL = process.env.BRAND_LOGO_PUBLIC_URL
  || `${process.env.R2_PUBLIC_DOMAIN}/${process.env.BRAND_LOGO_R2_KEY}`;
// =============================================================================

async function main() {
  const inputArg = process.argv[2] || 'examples/sample_input.jpg';
  const language = process.argv[3] || 'en';
  const caption = process.argv[4] || 'Class 8 English lesson plan, topic Helen Keller';

  console.log(`\n=== pic-to-lp demo ===`);
  console.log(`input:    ${inputArg}`);
  console.log(`language: ${language}`);
  console.log(`caption:  ${caption}\n`);

  if (!fs.existsSync(inputArg)) {
    console.error(`Input file not found: ${inputArg}`);
    process.exit(1);
  }

  // --- Step 1: Metadata extraction (caption pre-fill + GPT-4o-mini vision) ---
  console.log('[1/4] Extracting metadata...');
  const meta = await extract(
    [{ url: SAMPLE_PUBLIC_URL, mime: 'image/jpeg' }],
    caption
  );
  console.log('  → grade:', meta.grade, '| subject:', meta.subject, '| topic:', meta.topic);
  console.log('  → ocr_text length:', meta.ocr_text.length, 'chars');

  // --- Step 2: Build prompts for page 1 + page 2 ---
  console.log('\n[2/4] Building prompts...');
  const args = {
    grade: meta.grade || 8,
    subject: meta.subject || 'English',
    topic: meta.topic || 'Helen Keller',
    language,
    ocrText: meta.ocr_text,
  };
  const page1Prompt = PromptBuilder.buildPage1Prompt(args);
  const page2Prompt = PromptBuilder.buildPage2Prompt(args);
  console.log('  → page-1 prompt:', page1Prompt.length, 'chars');
  console.log('  → page-2 prompt:', page2Prompt.length, 'chars');

  // --- Step 3: Render both pages in parallel ---
  console.log('\n[3/4] Rendering pages on Kie.ai (parallel)...');
  const inputUrls = [BRAND_LOGO_PUBLIC_URL, SAMPLE_PUBLIC_URL];
  const t0 = Date.now();
  const [p1, p2] = await Promise.all([
    KieaiClient.generate({ prompt: page1Prompt, inputUrls, language, label: 'demo-p1' }),
    KieaiClient.generate({ prompt: page2Prompt, inputUrls, language, label: 'demo-p2' }),
  ]);
  if (!p1.success) throw new Error(`page 1 failed: ${p1.error}`);
  if (!p2.success) throw new Error(`page 2 failed: ${p2.error}`);
  console.log(`  → rendered in ${Math.round((Date.now() - t0) / 1000)}s (model: ${p1.model}, resolution: ${p1.resolution})`);

  // --- Step 4: Stitch PDF ---
  console.log('\n[4/4] Assembling PDF...');
  const outPath = path.join(
    process.env.TEMP_DIR || '/tmp/pic-to-lp',
    `demo_${language}_${Date.now()}.pdf`
  );
  const result = await assemblePDF({
    page1Url: p1.url,
    page2Url: p2.url,
    outPath,
    footerText: 'Generated via your.app', // edit for your brand
  });
  console.log(`  → wrote ${result.bytes} bytes to ${result.outPath}`);
  console.log('\nDone.\n');
}

main().catch((e) => {
  console.error('demo failed:', e.message);
  process.exit(1);
});
