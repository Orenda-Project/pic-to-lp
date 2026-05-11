# Prompt Design — V7 grade

The pic-to-lp prompts are the IP. They are the result of ~2 months of
iteration (8 numbered rounds + 5 mini-rounds of pic-to-LP refactoring) on
real teacher photos. This doc explains the substantive design decisions
behind the V7-grade template, in case you want to adapt it for your own
LP shape.

If you just want to ship: don't change the prompts. Run them as-is, see
the output quality on a few real teacher photos, then start tuning.

## The 8 V7 principles

### 1. Style preamble first, body second

The first ~10 lines of every prompt establish:
- Illustration style (clean flat vector, educational infographic)
- Region (Pakistani / East African / MENA — drives student illustration)
- Color palette (subject color + dark navy + amber)
- Fonts (Nunito/Inter for Latin, Noto Nastaliq Urdu for Urdu, Noto Naskh
  Sindhi/Arabic, etc.)
- Paper format (A4 portrait, 3:4)
- Reference image roles (IMAGE 1 = brand mark, IMAGE 2 = textbook page)

This block sets the visual contract before any pedagogical content. Without
it the model defaults to wildly varying art styles per generation.

### 2. NO dimension annotations in prose

Don't write `"the header bar is 80px tall"`. The model bleeds those numbers
into the rendered text. Use percentage anchors (`"about 8% of page width"`,
`"3% from the left edge"`) which feel like layout direction, not data.

### 3. The Big Idea callout — the pedagogical heart

Page 1 contains a prominent callout titled "The Big Idea" with three short
paragraphs:

1. The concept distinction the textbook doesn't make explicit (what students
   typically confuse).
2. The common student misconception (what kids will get wrong, and why).
3. A 1-sentence demo move (how to teach the distinction in class).

This is the difference between an LP that reads as a procedure ("step 1, step
2, step 3") and one that reads as teaching ("here is what kids will get
wrong; here is why; here's how to fix it"). Without this card, teachers
described the LP as "fine but generic." With it, they describe it as "the
thing I needed."

### 4. Verbatim character speech in the Hook

Two students, named, region-appropriate, each with their own speech bubble
containing their actual words. The model handles "render two characters
with speech bubbles" much better than "render an introduction paragraph."

The cast varies by language (`characterCastFor()` in `prompt-builder.js`):
- en/sd/pa/ur → Pakistani (Ali, Sara)
- sw → East African (Juma, Amina)
- ar → Arab (Ahmad, Layla)

### 5. I-Do / We-Do / You-Do gradual release

Pages 1-2 follow the structured-pedagogy gradual-release pattern. Page 1's
"I Do · How It Works" has EXACTLY 3 numbered step panels — without the
"EXACTLY 3" the model adds 4-6 panels and the layout breaks.

### 6. Board work with FULL answer keys

Teachers asked for the answer key on hand, NOT a worksheet to solve. The
prompts repeat "(never 'leave blank for students')" inline because without
this constraint the model defaults to blank fill-ins.

### 7. Title Case for English headings

Avoids the GPT-Image-2 ALL-CAPS rendering glitch where "TODAY'S BIG GOAL"
comes out as "TODA's B BAYS GAL"-style malformed text. This is a model
quirk we discovered the hard way.

### 8. Per-card REPEAT of the Nastaliq rule

For Urdu LPs, the Nastaliq rule (`"Noto Nastaliq Urdu font for ALL Urdu
text, right-to-left. No diacritics. NOT Devanagari, NOT Hindi"`) is repeated
per card, not just once at the top. Without the repetition the model drifts
back to Naskh / Devanagari mid-page.

NEVER add `"NOT Naskh"` to the rule — that was an over-correction in an
earlier round; the safe form only excludes Devanagari and Hindi (Naskh is
the right script for Sindhi and Arabic, just not Urdu).

## Language routing — when to write the prompt body in the target language

Two prompt patterns:

### Pattern A — Urdu-hardcoded body (only for `language === 'ur'`)

The prompt body for Urdu is itself written in Nastaliq Urdu, with English
structural labels in Title Case. The model renders Nastaliq when it SEES
Nastaliq in the prompt — this is a robust heuristic discovered in round 6.

Why only Urdu gets this? Because the body strings have been exhaustively
tuned over 8 rounds. The hardcoded names (احمد، زینب) and phrasings
("استاد بورڈ پر لکھیں") are tested and known good.

### Pattern B — Structural-English body + content-language instruction (everything else)

For `en`, `sw`, `ar`, `sd`, `pa`: the structural template is in English
("Today's Goal", "Big Idea", "Hook", "Board Work"), but a `CONTENT
LANGUAGE:` instruction at the top tells the model what language the
TEACHER-FACING content should be in.

Without this instruction the model defaults to writing English content
inside the language's font — e.g. English text in Naskh Sindhi glyphs. The
content-language instruction has to be EXPLICIT and EARLY (before the
English structural labels are read).

### Why Sindhi went through this transition

Sindhi was originally routed through Pattern A under the assumption "Urdu
is close enough." It isn't — the first real Sindhi LP came back with Page 1
in Urdu because the hardcoded Urdu strings dominated the model's output.
Sindhi (and Punjabi-Shahmukhi) now go through Pattern B with this
instruction telling the model what content language to write.

## Brand mark handling

The IMAGE 1 reference is your brand mark. Render it pixel-for-pixel, small,
in the dark-navy header bar. The prompt is explicit:

> DO NOT redesign. DO NOT add a circle around it. DO NOT change its color.

Without these explicit "DO NOT"s, the model "improves" your logo by adding
gradients, drop shadows, decorative frames, etc. The "DO NOT redesign" is
load-bearing.

For best results, use a clean white-on-transparent PNG square. The model
tends to invent backgrounds for non-square brand marks.

## What we tried and rejected

- **Drop-in replacement of GPT-Image-2 with NB Pro at 1K**: lost the
  "Hardcore Nastaliq" rule's effect; Urdu came back in Naskh. We ended up
  using NB Pro at 2K only (which is more expensive than GPT-Image-2 at
  2K and not visibly better — see COST_LATENCY.md).
- **Single-page LPs**: half the cost, but lost the We-Do/You-Do/Differentiation
  /Exit Ticket/Coaching Corner — the page-2 content. Teachers describe the
  page-2 content as "the part I'd actually use."
- **OpenAI's text-to-image (no reference)**: useless for our use case
  because we needed the brand mark in the header.
- **Bytedance Seedream V4 + Qwen Image Edit**: tested as alternates; quality
  not competitive with GPT-Image-2 for our LP shape (alt renders saved in
  the source repo if you want to compare).
