# Architecture

End-to-end data flow for one pic-to-lp request.

## Sequence

```
┌─────────────┐
│  Teacher    │  snaps a photo of textbook page
│ (WhatsApp)  │  caption: "Class 5 Math, topic Fractions"
└──────┬──────┘
       │  inbound message
       ▼
┌─────────────────────────────────────────────────────────────┐
│  Web replica (small, fast, returns 200 in <500ms)           │
│  ────────────────────────────────────────────────────────  │
│  1. Image lands → upload to R2/S3 (public bucket)           │
│  2. metadata-extractor.extract([{url}], caption)            │
│       ├── caption-prefill regex (1ms, runs FIRST)           │
│       └── gpt-4o-mini vision call (~5s, fills gaps)         │
│  3. Open WhatsApp Flow form pre-filled with extracted       │
│     {grade, subject, topic, language}. Teacher edits        │
│     anything wrong, taps Submit.                            │
│  4. handoff.enqueueAndAck({session, formData, from}):       │
│       ├── send wait message (multilingual, language-       │
│       │   driven timing — see wait-message.js)              │
│       ├── enqueue render job (SQS / BullMQ / your queue)    │
│       └── return 200 (web replica is FREE in ~100ms)        │
└──────────────────────────┬──────────────────────────────────┘
                           │ async job
                           ▼
┌─────────────────────────────────────────────────────────────┐
│  Worker replica (separate process, slow ok)                  │
│  ────────────────────────────────────────────────────────   │
│  5. prompt-builder.buildPage1Prompt(args)                    │
│     prompt-builder.buildPage2Prompt(args)                    │
│  6. Promise.all([                                            │
│       kieai-client.generate(p1Prompt, [logo,photo], lang),   │
│       kieai-client.generate(p2Prompt, [logo,photo], lang),   │
│     ])                                                       │
│       └── Kie.ai jobs API: createTask + poll loop            │
│       └── language-driven backend select (1K vs 2K)          │
│  7. pdf-assembler.assemblePDF({page1Url, page2Url, outPath}) │
│       └── download both PNGs → re-encode JPEG → stitch PDF   │
│  8. Send PDF back to teacher via your messaging transport    │
│  9. INSERT row into your lesson_plans / outputs table        │
└─────────────────────────────────────────────────────────────┘
```

## Why the split

- The web replica handles WhatsApp's 5-second webhook timeout. It returns 200
  before the slow path runs.
- The worker replica handles the 90s–4-min render. If a render fails, SQS
  redelivers the job; the worker has an idempotency check on the output table
  so duplicate deliveries don't double-bill the teacher.
- A teacher-facing wait message between the two phases is non-negotiable.
  Without it, teachers read the silence as "broken" and abandon. With it, the
  abandonment rate drops dramatically (we measured ~3× the success rate just
  by adding the upfront message).

## Stack-independent vs glue

| File | Stack-independent? | Notes |
|---|---|---|
| `src/kieai-client.js` | YES | Pure HTTP. Drop-in. |
| `src/prompt-builder.js` | YES | Pure functions. The IP. |
| `src/caption-prefill.js` | YES | Pure functions. Regex only. |
| `src/metadata-extractor.js` | YES | Needs OpenAI API key. No DB. |
| `src/wait-message.js` | YES | Pure functions. |
| `src/pdf-assembler.js` | YES | Reads URLs, writes file. Caller picks paths. |
| `src/handoff.js` | NO | Glue layer. Has `TODO` stubs for queue, DB, messaging. |

The first 6 files port cleanly. `handoff.js` you'll either replace entirely
with your own orchestration, or fill in the TODO stubs.

## Failure modes worth designing for

- **OpenAI vision call timeout** — happens. Caption pre-fill survives this;
  form opens with whatever the caption explicitly stated.
- **Kie.ai task fails** — usually transient (their queue is back-pressured).
  Our client retries socket-level errors. Above-socket failures bubble up;
  let your queue redeliver.
- **Stale message redelivery** — at-least-once queues will redeliver minutes
  later. Your worker should check (a) is the session still in a non-terminal
  state, and (b) does an output row already exist? If yes to either, no-op.
  Otherwise you'll deliver a "surprise" PDF to a teacher who gave up 20 min
  earlier.
- **Worker container missing /tmp** — `pdf-assembler.assemblePDF()` uses
  `mkdirSync(recursive: true)` defensively. Don't remove that.
- **Private bucket URLs sent to OpenAI** — OpenAI's image-download returns 400
  for private R2/S3 URLs. Presign before passing to `extract()`. Same for
  Kie.ai input URLs.
