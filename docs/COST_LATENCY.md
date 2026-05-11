# Cost & Latency

Real numbers from production (verified May 2026).

## Per-LP cost across providers

A 2-page lesson plan = 2 image generations.

| Provider | 1K image | 2K image | Per 2-page LP (1K) | Per 2-page LP (2K) | Notes |
|---|---|---|---|---|---|
| **Kie.ai gpt-image-2** | $0.03 | $0.05 | **$0.06** | **$0.10** | Our pick. Dropped to 1K for English in May 2026. |
| Kie.ai nano-banana-pro | $0.09 | $0.09 | $0.18 | $0.18 | Same price 1K vs 2K — always render 2K if using NBPro. |
| Direct Google API | $0.134 | $0.134 | $0.27 | $0.27 | 50% off via Batch (async only — hours, not seconds) |
| fal.ai | $0.15 | $0.15 | $0.30 | $0.30 | More expensive; supports streaming |

## Latency

| Backend / Mode | Median end-to-end | p90 | Worst observed |
|---|---|---|---|
| Kie.ai gpt-image-2 1K (English, parallel) | **~90s** | ~180s | 6 min (timeout) |
| Kie.ai gpt-image-2 2K (Urdu, parallel) | **~4 min** | ~7 min | timeout |
| Kie.ai NB Pro 2K (parallel) | ~74s | ~150s | 6 min (timeout) |

## The routing rule we landed on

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

**Why 1K is enough for Latin scripts:** Latin glyphs are wide and simple.
Test renders at 1K vs 2K side-by-side were visually indistinguishable for
English/Kiswahili content. The 4× cost-and-latency saving is worth taking.

**Why 2K is required for Nastaliq/Naskh:** these scripts have densely-stacked
characters with diacritics, ligatures, and complex baseline behavior. At 1K
we got rendering artifacts (broken ligatures, misplaced dots) that didn't
reproduce at 2K. Pay the extra $0.04/LP and 60 seconds.

## Why GPT-Image-2 1K beat NB Pro on price for English

- Round 5 of our refactoring tested both side-by-side on 30 real Pakistani
  Grade 6-8 textbook photos.
- NB Pro 2K: average 74s, $0.18/LP.
- GPT-Image-2 1K: average 90s, $0.06/LP.
- Visual quality: NB Pro slightly richer illustrations on the Hook section;
  GPT-Image-2 produced cleaner board-work tables. Net visual quality call
  was a wash.
- $0.12/LP saving × ~3,000 LPs/month = $360/month saved → $4,300/year.
- 16-second latency penalty was acceptable (already in the multi-minute
  range from a teacher's perspective).

We took the saving. The two example PDFs in `examples/` show both — judge
for yourself.

## Volume sizing (for capacity planning)

Reference numbers from our production deployment (~3,000 LPs/month, mix of
all 6 languages):

- ~94% of LPs come from non-pic-to-lp paths (form-based requests). Pic-to-lp
  is ~6% of total LP volume but disproportionately important because it's
  the path teachers use when their need is "I have THIS textbook page in
  front of me right now."
- pic-to-lp render volume: ~180/month → ~6/day average → ~2 concurrent peak.
  Easily fits on a single small worker replica.
- p99 worker memory: ~600MB during PDF assembly (sharp + pdf-lib transients).

## How to reduce further

If you need to ship more aggressively:

1. **Pre-render style frames** — color palette + header bar + footer never
   change between LPs. Could pre-render an empty layout PNG and only ask the
   model to fill content zones. Untested. Could shave 20-30s.
2. **Drop to 1 page when caption indicates short LP** — saves ~30s
   (parallel page-2 render time) and halves cost. We don't ship this; the
   page-2 content is what teachers value.
3. **Polling cadence** — currently 8s in `kieai-client.js`. Drop to 5s for
   small win on the fast-typical case.
4. **fal.ai streaming** — fal.ai supports streaming (Kie.ai does not). At
   $0.30/LP it's 5× more expensive but might cut perceived latency by 15-20s
   if you can render the page progressively in your UI.

## What NOT to optimize

- Don't drop to 1K for Urdu/Sindhi/Punjabi/Arabic. The cost saving
  ($0.04/LP) is small and the script quality regression is large.
- Don't switch to NB Pro just because of round-5 publicity. We did
  side-by-sides; the wins don't show up in our use case.
- Don't aggressively cache prompts. Each LP has unique grade/subject/topic;
  prompt cache hit rate would be near zero.
