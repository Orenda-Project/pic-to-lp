/**
 * Kie.ai Prompt Builder
 *
 * Pure functions: build the page-1 + page-2 V7-grade lesson-plan prompts
 * from the form data the teacher submitted.
 *
 * V7-pattern principles encoded here (after 8 rounds of pic-to-LP refactoring
 * over ~2 months of iteration):
 *
 *   - Style preamble: 8-line block with palette, fonts, paper format, and
 *     explicit reference-image roles. NO dimension annotations in prose
 *     (they bleed into the rendered text). "Hardcore Nastaliq" rule for
 *     Urdu/Punjabi (font name + RTL + script-exclusion list), repeated
 *     per-card to defend against the model drifting back to Naskh.
 *
 *   - Reference images at the top: IMAGE 1 = your brand mark, rendered
 *     pixel-for-pixel at small size in the header. IMAGE 2 = teacher's
 *     textbook page, used as a visual style anchor (NOT as text source).
 *
 *   - Big Idea callout on page 1 — concept distinction + common
 *     misconception + 1-sentence demo move. The pedagogical heart of the
 *     plan. Without this card, the LP reads as a procedure; with it, the
 *     teacher walks away knowing what students typically get wrong and
 *     how to teach the difference.
 *
 *   - Hook with verbatim character speech bubbles. Two students, named,
 *     each with their own bubble. Cast varies by region (see characterCastFor).
 *
 *   - I-Do / We-Do / You-Do gradual release per structured pedagogy.
 *
 *   - Board work with FULL answer keys (never "leave blank for students").
 *     Teachers asked for the answer key on hand, not a worksheet to solve.
 *
 *   - Exit ticket MCQ with the correct answer green-highlighted.
 *
 *   - Coaching corner with a lesson-specific reflection (most likely
 *     student mistake + 2-min reteach move).
 *
 *   - Title Case for English headings — avoids the GPT-Image-2 rendering
 *     glitch where ALL-CAPS headings come out as "TODA's B BAYS GAL"-style
 *     malformed text.
 *
 *   - Per-card REPEAT of the Nastaliq rule for Urdu/Punjabi prompts —
 *     defends against Naskh / Devanagari fallback inside individual sections
 *     after the model drifts mid-prompt.
 *
 *   - The PROMPT BODY for Urdu is itself written in Nastaliq Urdu.
 *     English-prose-with-Urdu-phrases lets the model default Urdu to Naskh.
 *     Sindhi (Naskh Sindhi) and Punjabi (Shahmukhi) instead use the
 *     structural-English template + an explicit content-language instruction
 *     (the Urdu-hardcoded body would produce Urdu content under Sindhi or
 *     Punjabi fonts, which is the wrong content language).
 */

const SUBJECT_COLOR = {
  'Math':              '#059669', // green
  'Maths':             '#059669',
  'English':           '#7c3aed', // purple
  'Urdu':              '#7c3aed',
  'Sindhi':            '#7c3aed',
  'Science':           '#dc2626', // red
  'Social Studies':    '#ea580c', // orange
  'Islamiat':          '#0891b2', // teal
  'General Knowledge': '#0891b2',
};

function colorFor(subject) {
  return SUBJECT_COLOR[subject] || '#059669';
}

function isLatinScript(language) {
  // 'sw' (Kiswahili) uses Latin script too — treat as English-like for layout
  // purposes. Arabic ('ar') is RTL like Urdu but uses NASKH natively (not
  // Nastaliq), so it gets its own branch below.
  return language === 'en' || language === 'sw';
}

function isArabicScript(language) {
  return language === 'ar';
}

// Explicit content-language instruction for every NON-URDU language that uses
// the structural-English body template (sw / ar / sd / pa). Without this, the
// model defaults to writing English content (matching the structural labels)
// inside the language's font — e.g. English text in Naskh Sindhi glyphs.
//
// Urdu is the ONLY language that gets its own hardcoded body template
// (it has been exhaustively tuned and the body strings ARE the prompt).
//
// Sindhi was originally routed through the Urdu-hardcoded template under the
// assumption "Urdu is close enough." It isn't — the first real Sindhi LP came
// back with Page 1 in Urdu because the hardcoded Urdu strings dominated the
// model's output. Sindhi (and Punjabi) now go through the structural-English
// path with this instruction telling the model what content language to write.
function contentLanguageInstruction(language) {
  switch (language) {
    case 'sw':
      return 'CONTENT LANGUAGE: All teacher-facing content (warm-up body, hook speech bubbles, Big Idea paragraphs, board work, exit ticket question + answers, coaching corner) MUST be written in NATURAL Kiswahili. Use English ONLY for structural section labels (Today\'s Goal, Big Idea, I Do, We Do, You Do, etc.) and Hindu-Arabic numerals for math. The teacher reading this is in East Africa (Kenya / Tanzania / Uganda) and expects native Kiswahili educational vocabulary.';
    case 'ar':
      return 'CONTENT LANGUAGE: All teacher-facing content (warm-up body, hook speech bubbles, Big Idea paragraphs, board work, exit ticket question + answers, coaching corner) MUST be written in NATURAL Modern Standard Arabic (MSA / فصحى). Use English ONLY for structural section labels (Today\'s Goal, Big Idea, I Do, We Do, You Do, etc.) and Hindu-Arabic numerals for math. The teacher reading this is in the MENA region and expects native Arabic educational vocabulary.';
    case 'sd':
      return 'CONTENT LANGUAGE: All teacher-facing content (warm-up body, hook speech bubbles, Big Idea paragraphs, board work, exit ticket question + answers, coaching corner) MUST be written in NATURAL Pakistani Sindhi using the Perso-Arabic Sindhi script (Naskh Sindhi / Lateef tradition, with Sindhi-specific letters ڄ ڃ ڳ ڱ ڙ ڪ). Use English ONLY for structural section labels (Today\'s Goal, Big Idea, I Do, We Do, You Do, etc.) and Hindu-Arabic numerals for math. The teacher is in Sindh (Pakistan) and expects native Sindhi educational vocabulary, NOT translated Urdu and NOT Urdu Nastaliq style.';
    case 'pa':
      return 'CONTENT LANGUAGE: All teacher-facing content (warm-up body, hook speech bubbles, Big Idea paragraphs, board work, exit ticket question + answers, coaching corner) MUST be written in NATURAL Pakistani Punjabi using Shahmukhi script (Perso-Arabic, same letters as Urdu Nastaliq). Use English ONLY for structural section labels and Hindu-Arabic numerals for math. The teacher is in Pakistani Punjab and expects native Punjabi educational vocabulary, NOT translated Urdu.';
    default:
      return null; // en handled by structural template alone; ur has its own dedicated body
  }
}

// Per-language character cast used in the HOOK section. Was previously
// hardcoded "Pakistani / Ali / Sara / white dupatta" inside the structural-
// English template, which produced culturally-wrong illustrations for sw/ar
// teachers (East-African and MENA classrooms with Pakistani-named students
// in dupattas). Now parameterized so the visual matches the language.
function characterCastFor(language) {
  switch (language) {
    case 'sw':
      return { region: 'East African (Kenyan/Tanzanian/Ugandan)', boy: 'Juma', girl: 'Amina', girlDress: 'colorful kanga or simple uniform' };
    case 'ar':
      return { region: 'Arab (Levantine/Gulf-style)', boy: 'Ahmad', girl: 'Layla', girlDress: 'modest school uniform with hijab' };
    default:
      // en, sd, pa, ur — Pakistani classroom (the historic default)
      return { region: 'Pakistani', boy: 'Ali', girl: 'Sara', girlDress: 'white dupatta' };
  }
}

// Cultural context per language. Pakistani for Urdu/Sindhi/Punjabi (default
// region), East African for Swahili, MENA for Arabic, Pakistani for English
// (Pakistani teachers using English medium are the dominant segment today;
// can be re-tuned per deployment if needed).
function classroomContextFor(language) {
  if (language === 'sw') return 'East African (Kenya/Tanzania/Uganda)';
  if (language === 'ar') return 'MENA region';
  return 'Pakistani'; // en, ur, sd, pa
}

function styleBlock({ subject, language, grade }) {
  const color = colorFor(subject);
  const isLatin = isLatinScript(language);
  const region = classroomContextFor(language);

  const baseLines = [
    'Clean flat vector illustration, educational infographic style.',
    `${region} Grade ${grade} classroom. White background. Minimal clutter.`,
    'Bold simple shapes. High contrast colors.',
    'Dark navy #1e293b header bar. Amber #fbbf24 highlights.',
    `Subject color: ${color}.`,
  ];

  if (isLatin) {
    baseLines.push('Clean sans-serif font (Nunito or Inter). LTR layout.');
  } else if (isArabicScript(language)) {
    // Arabic uses Naskh natively — that's the right script. NO "NOT Devanagari
    // / NOT Hindi" rule (those anti-rules are Urdu-specific).
    baseLines.push(
      'Noto Naskh Arabic font for ALL Arabic text, right-to-left. Clean sans-serif (Nunito/Inter) for English labels. RTL layout for Arabic sections.'
    );
  } else if (language === 'sd') {
    // Sindhi (Pakistan) uses Perso-Arabic / Naskh Sindhi script, NOT Urdu
    // Nastaliq. Lateef + Noto Naskh Sindhi are the standard fonts in
    // Pakistani Sindhi school textbooks. The "NOT Devanagari" rule still
    // applies (Sindhi has Indian-Devanagari variants we want to exclude).
    baseLines.push(
      'Noto Naskh Sindhi or Lateef font for ALL Sindhi text, right-to-left. Sindhi-specific letters (ڄ ڃ ڳ ڱ ڙ ڪ) must render correctly. No diacritics. NOT Devanagari, NOT Hindi, NOT Urdu Nastaliq style. Clean sans-serif (Nunito/Inter) for English labels. RTL layout for Sindhi sections.'
    );
  } else {
    // Urdu / Punjabi (Shahmukhi) — Hardcore Nastaliq rule. Punjabi-Shahmukhi
    // shares Urdu's Nastaliq tradition.
    baseLines.push(
      'Noto Nastaliq Urdu font for ALL Urdu text, right-to-left. No diacritics (no zer, zabar, pesh). Clean sans-serif (Nunito/Inter) for English labels. RTL layout for Urdu sections.'
    );
  }

  baseLines.push('No photography. Crisp digital illustration. Print-ready A4 portrait 3:4 format.');
  baseLines.push('');
  baseLines.push('REFERENCE IMAGES (in order):');
  baseLines.push('  IMAGE 1 = your brand mark — render this image pixel-for-pixel at small size (about 8% of page width, vertically centered in the dark-navy header bar, anchored 3% from the left edge). DO NOT redesign. DO NOT add a circle around it. DO NOT change its color.');
  baseLines.push("  IMAGE 2 = the teacher's textbook page — for visual style reference only. Do NOT copy any text from this image. Use only for visual style cues.");

  return baseLines.join('\n');
}

function nastaliqPerCardLine() {
  // Repeated per card for Urdu LPs. Anchors the model so it doesn't drift to
  // Naskh on individual sections. NEVER add "NOT Naskh" — that was an
  // over-correction in an earlier round; the safe form only excludes
  // Devanagari and Hindi.
  return 'All Urdu text in this card must use Noto Nastaliq Urdu font, right-to-left. No diacritics. NOT Devanagari, NOT Hindi.';
}

/**
 * Build page 1 prompt (Hook, Today's Goal, Big Idea, I-Do, Board Work).
 *
 * @param {Object} args
 * @param {number|string} args.grade
 * @param {string} args.subject
 * @param {string} args.topic
 * @param {string} args.language - 'en' | 'sw' | 'ar' | 'ur' | 'sd' | 'pa'
 * @param {string} [args.ocrText] - Optional OCR text from the textbook page (for content grounding)
 * @returns {string}
 */
function buildPage1Prompt({ grade, subject, topic, language, ocrText }) {
  // Only Urdu (ur) uses the Urdu-hardcoded body template. Every other language
  // uses the structural-English body (English labels) + contentLanguageInstruction
  // telling the model what language to write CONTENT in. Sindhi (sd) and
  // Punjabi (pa) used to fall into the Urdu template, which produced Urdu
  // content under Sindhi/Punjabi fonts.
  const useUrduBodyTemplate = (language === 'ur');
  const color = colorFor(subject);
  const style = styleBlock({ subject, language, grade });
  const nastaliqLine = useUrduBodyTemplate ? `\n${nastaliqPerCardLine()}\n` : '';
  const contentLangLine = contentLanguageInstruction(language);
  const contentLangBlock = contentLangLine ? `\n${contentLangLine}\n` : '';
  const cast = characterCastFor(language);

  const titleEn = `Grade ${grade} ${subject} — ${topic}`;
  const ocrSnippet = (ocrText || '').slice(0, 1500); // cap for prompt budget

  // Structural-English LP body (en + sw + ar + sd + pa) — Title Case headings,
  // Big Idea callout, full answer keys. Cast/region parameterized per language.
  if (!useUrduBodyTemplate) {
    return `${style}${contentLangBlock}

Hook, Today's Goal, Big Idea, I-Do (How It Works), and Board Work card. Portrait 3:4.

HEADER BAR (dark navy #1e293b, full width):
  Left edge: render IMAGE 1 (the brand mark) small, vertically centered, 3% from left.
  Center: "${titleEn}" in white bold.
  Right: small ${color} pill containing "Grade ${grade} · 35 min" in white.

WARM-UP REVIEW (light gray #f3f4f6 background, full width strip):
  Label "WARM-UP · 4 min" in dark navy bold.
  Body: a 1-2 sentence quick recall connecting yesterday's lesson to today's. Reference the textbook page where appropriate.
  Small CFU pill on right (teal #059669): "CFU · Thumbs up if you remember!"

HOOK (white background, with bordered amber #fbbf24 frame):
  Heading "HOOK · 4 min" in amber bold.
  Two ${cast.region} Grade ${grade} students illustrated facing each other.
  Character "${cast.boy}" (boy, left, school uniform): speech bubble with a verbatim curiosity question about ${topic}.
  Character "${cast.girl}" (girl, right, ${cast.girlDress}): speech bubble with the verbatim correct insight.
  Each character has a distinct speech bubble with their own text clearly visible.

BIG IDEA (prominent white card with thick ${color} border, lightbulb icon, ~22% page height):
  Heading "The Big Idea" in ${color} bold.
  Three short paragraphs in dark navy:
    1. The concept distinction the textbook doesn't make explicit (what students often confuse).
    2. The common student misconception (what kids will get wrong, and why).
    3. A 1-sentence demo move (how to teach the distinction in class).

TODAY'S GOAL + KEY WORDS (two boxes side by side, full width):
  Left box (${color} background, white text): heading "Today's Goal", body: a single learning objective sentence about ${topic}.
  Right box (amber #fbbf24, navy text): heading "Key Words", body: 4 vertical key words from ${topic}.

I DO · HOW IT WORKS (white background, blue #2563eb section header):
  Heading "I Do · How It Works · 6 min" in blue bold.
  Generate EXACTLY 3 numbered step panels stacked vertically. Do not add additional panels.
    Step 1, Step 2, Step 3 — each with verbatim teacher script (what the teacher SAYS or WRITES on the board) about ${topic}, drawing from the textbook page content.
  Small downward arrows between panels.

BOARD WORK (dark navy #1e293b chalkboard-style box at bottom, full width, white chalk-style text):
  Header in amber: "Write on the Board"
  3 worked examples with FULL answer keys visible (never "leave blank for students").
  Below the table: a 1-line note connecting the board work back to the Big Idea.

CRITICAL: This page MUST be about ${topic} (Class ${grade} ${subject}). Do not render content about any other topic.

IMPORTANT: Render IMAGE 1 pixel-for-pixel as the brand mark in top-left header. Bottom 4% of page must be empty (footer overlaid). Use Title Case for headings.${ocrSnippet ? `\n\nTextbook page content (for grounding, do NOT copy verbatim):\n${ocrSnippet}` : ''}`;
  }

  // Urdu LP body — written IN Nastaliq throughout, with English structural
  // labels in Title Case. The model renders Nastaliq when it SEES Nastaliq
  // in the prompt.
  return `${style}${contentLangBlock}
${nastaliqLine}
HEADER BAR (dark navy #1e293b, full width):
  Left edge: render IMAGE 1 (the brand mark) small, vertically centered, 3% from left.
  Center: title in white bold — "Grade ${grade} ${subject} — ${topic}" (English label first, dot separator, then Urdu Nastaliq content).
  Right: small ${color} pill containing "Grade ${grade} · 35 min" in white.

WARM-UP REVIEW (light gray #f3f4f6 background, full width strip):
  Label "WARM-UP · 4 min" in dark navy bold.
  Body in Nastaliq: "استاد بورڈ پر لکھیں — کل کے سبق کا ایک مختصر دہراؤ۔ پھر آج کا موضوع متعارف کرائیں — ${topic}۔"
  CFU pill on right (teal #059669): "CFU · Thumbs up if you remember!"

HOOK (white background, with bordered amber #fbbf24 frame):
  Heading "HOOK · 4 min" in amber bold.
  Two Pakistani Grade ${grade} students illustrated facing each other.
  Character "احمد" (طالب علم، لڑکا) positioned بائیں: speech bubble in Nastaliq — ایک تجسس بھرا سوال ${topic} کے بارے میں۔
  Character "زینب" (طالبہ، لڑکی) positioned دائیں: speech bubble in Nastaliq — صحیح جواب جو ${topic} کا بنیادی تصور بیان کرے۔
  Each character has a distinct speech bubble in clean Nastaliq.

BIG IDEA (prominent white card with thick ${color} border, lightbulb icon, ~22% page height):
  Heading "The Big Idea · بنیادی تصور" in ${color} bold.
  Three short Nastaliq paragraphs:
    ۱۔ ${topic} کا بنیادی تصور — وہ فرق جو کتاب میں واضح نہیں ہے۔
    ۲۔ بچوں کی عام غلطی — وہ کیا غلط سمجھتے ہیں اور کیوں۔
    ۳۔ Quick demo: ایک فوری board move جو استاد آج کلاس میں استعمال کر سکتی ہے۔

TODAY'S GOAL + KEY WORDS (two boxes side by side):
  Left box (${color} background, white text): heading "Today's Goal", body in Nastaliq: ${topic} کا ایک واضح learning objective۔
  Right box (amber #fbbf24, navy text): heading "Key Words", body: 4 vertical key terms from ${topic} (Nastaliq with English in brackets where useful).

I DO · HOW IT WORKS (white background, blue #2563eb section header):
  Heading "I Do · How It Works · 6 min" in blue bold.
  Generate EXACTLY 3 numbered step panels stacked vertically. Do not add additional panels.
  Each step in Nastaliq with embedded English content words (numbers, formulas, English vocabulary).

BOARD WORK (dark navy #1e293b chalkboard-style box at bottom, full width, white chalk-style text):
  Header in amber: "Write on the Board"
  3 examples in Nastaliq with FULL answer keys (never "leave blank for students"). Use Hindu-Arabic numerals (0-9) for math.

CRITICAL: This page MUST be about ${topic} (Class ${grade} ${subject}). Do not render content about any other topic.

IMPORTANT: Render IMAGE 1 pixel-for-pixel as the brand mark in top-left header. Bottom 4% of page must be empty (footer overlaid). Use Hindu-Arabic numerals (0-9) for math equations. Use Title Case for English headings.${ocrSnippet ? `\n\nTextbook page content (for grounding, do NOT copy verbatim):\n${ocrSnippet}` : ''}`;
}

/**
 * Build page 2 prompt (We-Do, You-Do, Differentiation, Exit Ticket, Coaching).
 *
 * Same args as buildPage1Prompt.
 */
function buildPage2Prompt({ grade, subject, topic, language, ocrText }) {
  const useUrduBodyTemplate = (language === 'ur');
  const color = colorFor(subject);
  const style = styleBlock({ subject, language, grade });
  const nastaliqLine = useUrduBodyTemplate ? `\n${nastaliqPerCardLine()}\n` : '';
  const contentLangLine = contentLanguageInstruction(language);
  const contentLangBlock = contentLangLine ? `\n${contentLangLine}\n` : '';

  if (!useUrduBodyTemplate) {
    return `${style}${contentLangBlock}

We-Do, You-Do, Differentiation, Exit Ticket, Coaching Corner card. Portrait 3:4.

HEADER BAR (dark navy #1e293b, full width):
  Left edge: render IMAGE 1 (the brand mark) small, vertically centered, 3% from left.
  Center: "Grade ${grade} ${subject} — ${topic} · Page 2" in white bold.
  Right: small amber pill containing "Grade ${grade} · 35 min".

WE DO · GUIDED PRACTICE (top section, light tinted ${color} card with ${color} header bar):
  Heading "We Do · Practice Together · 10 min" in white on ${color}.
  A worked example with full step-by-step solution shown (so the teacher has the answer key on hand).
  Below the example, a partner-activity instruction strip with verbatim student dialogue lines.

YOU DO · YOUR TURN (middle section, white background, amber #fbbf24 header bar):
  Heading "You Do · Your Turn · 12 min" in dark navy bold.
  Instruction in plain English: pick the activity that matches ${topic}.
  Three problems numbered 1-3, with model answers in light gray italic next to each (so the teacher has the key).

DIFFERENTIATION (two boxes side by side):
  LEFT (amber #fef3c7 fill, "Need Help?" label in amber bold): 1-sentence scaffolding move for struggling students.
  RIGHT (purple #7c3aed fill, "Challenge!" label in white bold): 1-sentence stretch task for advanced students.

EXIT TICKET (light blue #dbeafe card, full width):
  Heading "Before You Go · Exit Ticket · 4 min" in dark navy bold.
  A single MCQ question about ${topic} with 4 answer chips (A, B, C, D). The correct chip highlighted in green #059669 with a white check mark.

COACHING CORNER (light amber #fef3c7 strip at bottom, full width):
  Heading "Coaching Corner" in dark navy bold.
  Body: a lesson-specific reflection — what to watch for, the most likely student mistake, and a 2-minute reteach move. Tied to ${topic} specifically.

CRITICAL: This page MUST be about ${topic}. Do not render content about any other topic.

IMPORTANT: Render IMAGE 1 pixel-for-pixel as the brand mark in top-left header. Bottom 4% must be empty. Use Title Case for English headings.${ocrText ? `\n\nTextbook page content (for grounding):\n${ocrText.slice(0, 1500)}` : ''}`;
  }

  // Urdu page 2
  return `${style}${contentLangBlock}
${nastaliqLine}
HEADER BAR (dark navy #1e293b, full width):
  Left edge: render IMAGE 1 (the brand mark) small, vertically centered, 3% from left.
  Center: "Grade ${grade} ${subject} — ${topic} · Page 2" in white bold.
  Right: small amber pill containing "Grade ${grade} · 35 min".

WE DO · GUIDED PRACTICE (top section, light tinted ${color} card with ${color} header bar):
  Heading "We Do · Practice Together · 10 min" in white on ${color}.
  A worked example in Nastaliq with full step-by-step solution. The teacher gets the answer key on hand.
  Below the example, instruction strip in dark navy Nastaliq about how to call a student to the board.

YOU DO · YOUR TURN (middle section, white background, amber #fbbf24 header bar):
  Heading "You Do · Your Turn · 12 min" in dark navy bold.
  Instruction in Nastaliq: "اپنی copy میں ${topic} کے بارے میں ۳ مشقیں حل کریں۔"
  Three problems numbered ۱، ۲، ۳ in Nastaliq, with model answers in light gray italic.

DIFFERENTIATION (two boxes side by side):
  LEFT (amber #fef3c7 fill, "Need Help?" label in amber bold, body in Nastaliq): scaffolding move for struggling students.
  RIGHT (purple #7c3aed fill, "Challenge!" label in white bold, body in Nastaliq): stretch task for advanced students.

EXIT TICKET (light blue #dbeafe card, full width):
  Heading "Before You Go · Exit Ticket · 4 min" in dark navy bold.
  Single MCQ in Nastaliq about ${topic} with 4 answer chips. Correct chip highlighted green #059669 with white check.

COACHING CORNER (light amber #fef3c7 strip at bottom, full width):
  Heading "Coaching Corner" in dark navy bold.
  Body in Nastaliq: lesson-specific reflection tied to ${topic} — what to watch for, common mistake, 2-min reteach move.

CRITICAL: This page MUST be about ${topic}. Do not render content about any other topic.

IMPORTANT: Render IMAGE 1 pixel-for-pixel as brand mark in top-left header. Bottom 4% must be empty. Hindu-Arabic numerals (0-9) for math. Title Case for English headings.${ocrText ? `\n\nTextbook page content (for grounding):\n${ocrText.slice(0, 1500)}` : ''}`;
}

module.exports = {
  buildPage1Prompt,
  buildPage2Prompt,
  colorFor,
  pickBackend: undefined, // exported by ./kieai-client; kept here for awareness
  // Helpers exported for tests / customization:
  characterCastFor,
  contentLanguageInstruction,
  classroomContextFor,
};
