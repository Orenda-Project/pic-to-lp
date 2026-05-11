# pic-to-lp

Photograph a textbook page on WhatsApp, get a print-ready 2-page lesson plan
PDF back. ~90 seconds end-to-end for English/Kiswahili, ~4 minutes for
Urdu/Sindhi/Punjabi/Arabic. Costs $0.06/LP for Latin scripts, $0.10/LP for
RTL.

This repo packages the core pipeline (prompt builder + Kie.ai client + PDF
assembler + multilingual scaffolding) as a stack-independent set of Node
modules, plus a thin glue layer with `TODO` markers for your queue, your DB,
and your messaging transport.

It is the same pipeline running in production at ~180 pic-to-lp generations
per month, after ~2 months of iteration on real Pakistani teacher photos.

---

## Architecture

```
WhatsApp (or any chat)
       │  photo + caption
       ▼
┌──────────────────────────────────────┐
│  Web replica (returns 200 in <500ms) │
│   1. metadata-extractor               │
│   2. open form pre-filled             │
│   3. on form submit → handoff:        │
│        - send wait message            │
│        - enqueue render job           │
│        - return                       │
└──────────────────┬───────────────────┘
                   │  async
                   ▼
┌──────────────────────────────────────┐
│  Worker replica                       │
│   4. prompt-builder (page 1 + 2)      │
│   5. Kie.ai render (parallel)         │
│   6. pdf-assembler (stitch + footer)  │
│   7. send PDF back via your transport │
└──────────────────────────────────────┘
```

Full diagram + failure-mode notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

---

## Quickstart

```bash
git clone https://github.com/Orenda-Project/pic-to-lp
cd pic-to-lp
npm install
cp .env.example .env       # fill in KIE_API_KEY, OPENAI_API_KEY, R2_*
node examples/render_english.js examples/sample_input.jpg
```

You'll need to host `examples/sample_input.jpg` at a public URL first
(Kie.ai's task API needs to fetch it). Either upload to a public R2/S3
bucket, or edit `SAMPLE_PUBLIC_URL` in `examples/render_english.js`.

Try Urdu (will use the 2K backend automatically):

```bash
node examples/render_english.js examples/sample_input.jpg ur
```

Sample inputs and reference outputs are in [`examples/`](examples/) — same
photographed Grade 8 English page rendered with both backends so you can
compare quality.

---

## Cost / latency table

| Backend | Per 2-page LP | Median end-to-end | Use for |
|---|---|---|---|
| Kie.ai gpt-image-2 **1K** | **$0.06** | **~90s** | English, Kiswahili (any Latin script) |
| Kie.ai gpt-image-2 **2K** | **$0.10** | **~4 min** | Urdu, Sindhi, Punjabi, Arabic (any RTL non-Latin) |
| Kie.ai nano-banana-pro 2K | $0.18 | ~74s | Was our default until May 2026; no longer used |
| Direct Google API | $0.27 | similar | Only useful if going Batch API (async, hours) |
| fal.ai | $0.30 | similar + streaming | When perceived latency matters more than cost |

Full table + reasoning + what we tried and rejected:
[docs/COST_LATENCY.md](docs/COST_LATENCY.md)

---

## The routing rule

```js
function pickBackend(language) {
  const LATIN_SCRIPT = ['en', 'sw'];
  if (LATIN_SCRIPT.includes(language)) {
    return { model: 'gpt-image-2-image-to-image', resolution: '1K',
             costUsdPerPage: 0.03, expectedSec: 90, upperSec: 180 };
  }
  // ur, sd, pa, ar
  return { model: 'gpt-image-2-image-to-image', resolution: '2K',
           costUsdPerPage: 0.05, expectedSec: 240, upperSec: 420 };
}
```

Latin glyphs are wide and simple — 1K is visually indistinguishable from 2K
at 4× the cost. Nastaliq and Naskh need 2K — at 1K you get broken ligatures
and misplaced dots that don't reproduce at 2K.

---

## The IP is the prompt

The prompts encode 8 V7-grade design principles built from ~2 months of
iteration on real teacher photos:

- Style preamble first, body second
- Big Idea callout (the pedagogical heart — concept distinction + common
  misconception + 1-sentence demo move)
- Verbatim character speech bubbles in the Hook, region-appropriate cast
- I-Do / We-Do / You-Do gradual release with EXACTLY 3 panels per phase
- Board work with FULL answer keys (never "leave blank for students")
- Title Case for English headings (avoids GPT-Image-2's ALL-CAPS rendering
  glitch)
- Per-card REPEAT of the Nastaliq rule for Urdu (defends against drift)
- The PROMPT BODY for Urdu is itself written in Nastaliq Urdu (the model
  renders Nastaliq when it SEES Nastaliq); other RTL languages use a
  structural-English template + an explicit `CONTENT LANGUAGE:` instruction

Full rationale, including what we tried and rejected:
[docs/PROMPT_DESIGN.md](docs/PROMPT_DESIGN.md)

---

## Adapting to your stack

The first 6 source files port cleanly with no changes:

| File | What it needs |
|---|---|
| `src/kieai-client.js` | `KIE_API_KEY` env var. Pure HTTP, no other deps. |
| `src/prompt-builder.js` | Nothing. Pure functions. |
| `src/caption-prefill.js` | Nothing. Pure functions, regex only. |
| `src/metadata-extractor.js` | `OPENAI_API_KEY` env var. PUBLIC image URLs. |
| `src/wait-message.js` | Nothing. Pure functions. |
| `src/pdf-assembler.js` | Local file write access. Reads URLs, writes a PDF. |

The seventh file — `src/handoff.js` — is the GLUE layer. It has `TODO`
markers for the four integration points:

1. **Queue** — we use AWS SQS, but anything FIFO/at-least-once works (BullMQ,
   RabbitMQ, GCP Pub/Sub). The render is the slow part so it MUST run on a
   worker, not on the request thread.
2. **DB** — read `user.preferred_language` (drives wait-message copy
   language). Update session status. Insert output row.
3. **Messaging** — send the wait message and the final PDF back to the
   teacher. WhatsApp Cloud API in our case; could be Telegram, Slack, in-app
   push, etc.
4. **Stats** (optional) — once you have ≥10 successful renders per backend,
   feed live p50/p90 into the wait message so it reflects YOUR real latency.

Either replace `handoff.js` entirely with your own orchestration, or fill in
the four `TODO` stubs at the top of the file.

---

## Production lessons baked in

A few things worth not having to re-learn:

- **Caption pre-fill survives LLM failure.** The regex pre-pass runs first.
  When the GPT-4o-mini vision call times out, the form still opens with what
  the teacher explicitly stated in the caption.
- **Two language inputs to the wait message, not one.** System language
  drives the COPY (which translation to render). Content language drives
  the TIMING (1K vs 2K backend → ~90s vs ~4 min). An English-locked teacher
  who generates a Sindhi LP would otherwise see "~90 seconds" in English
  copy while the actual job takes ~4 minutes — a 3-minute trust gap.
- **Idempotency on the worker.** SQS at-least-once will redeliver minutes
  later. Check (a) is the session in a non-terminal state, and (b) does an
  output row already exist? If yes to either, no-op. Otherwise you'll
  deliver a "surprise" PDF to a teacher who gave up 20 min earlier.
- **Stale-message ceiling.** Even if not idempotent-blocked, skip jobs older
  than ~20 min. Teacher has moved on; delivering would just confuse them.
- **Presign private-bucket URLs before passing to OpenAI/Kie.ai.** Both
  return 400 on raw private URLs. Use 1-hour TTL — generation completes in
  minutes.
- **`mkdirSync(recursive: true)` defensively.** Worker containers don't
  always have `/tmp` pre-created.

---

## License

MIT. See [LICENSE](LICENSE).

---

## Maintainers

Maintained by the Orenda Project team.

For questions, issues, or wanting to share patches back: file an issue on
this repo. (Maintainer contact placeholder — operator will fill in.)
