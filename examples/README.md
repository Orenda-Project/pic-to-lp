# Examples

Real before/after artifacts from production.

## `sample_input.jpg`

A photographed Grade 8 English textbook page (Helen Keller). This is the actual
input — the kind of photo a teacher would snap in a real classroom: slightly
tilted, hand-held, page curvature, ambient lighting. The pipeline is designed
to tolerate this.

## `english_GPTImage2_1K.pdf` — recommended for Latin-script LPs

The 2-page lesson plan rendered with **gpt-image-2-image-to-image at 1K
resolution**. ~$0.06/LP, ~90 seconds end-to-end.

This is what the README calls "the 1K English path." For English (and
Kiswahili), 1K is sufficient — Latin glyphs render cleanly at 1K and the
4× cost-and-latency saving over 2K is worth taking.

## `english_NBPro_2K.pdf` — what we used to ship, kept for comparison

The same input run through **Kie.ai's nano-banana-pro at 2K**. Higher
fidelity headlining and slightly richer illustrations, but ~$0.18/LP and
~4 minutes end-to-end.

For RTL non-Latin languages (Urdu, Sindhi, Punjabi, Arabic) you still want
2K — Nastaliq and Naskh glyphs need the extra pixels per character. Our
production routing locks them to 2K. See `../src/kieai-client.js`
`pickBackend()`.

## How to run

```bash
# From repo root:
npm install
cp .env.example .env       # fill in your keys
node examples/render_english.js examples/sample_input.jpg

# Try Urdu (will use the 2K backend automatically):
node examples/render_english.js examples/sample_input.jpg ur
```

You'll need to host `sample_input.jpg` at a public URL first (Kie.ai needs to
fetch it). Either upload to a public R2/S3 bucket, or edit
`SAMPLE_PUBLIC_URL` in `render_english.js`.
