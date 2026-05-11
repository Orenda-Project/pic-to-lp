/**
 * PDF Assembler
 *
 * Takes two rendered page URLs (from kieai-client.generate()), downloads them,
 * re-encodes to JPEG for size, and stitches a 2-page PDF with an optional
 * footer overlay on each page.
 *
 * Standalone — no DB / WhatsApp dependencies. Caller decides where to write
 * the PDF and how to deliver it.
 *
 * Defensive details earned from production:
 *   - mkdirSync(recursive: true) on the temp dir — worker containers don't
 *     always have /tmp pre-created.
 *   - JPEG quality 92: indistinguishable from PNG visually, ~6× smaller PDF.
 *   - Footer text size scales with page width so it stays the same physical
 *     size whether you render at 1K or 2K.
 */

const fs = require('fs');
const https = require('https');
const sharp = require('sharp');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

function downloadToBuffer(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    }).on('error', reject);
  });
}

/**
 * Assemble the 2-page PDF.
 *
 * @param {Object} args
 * @param {string} args.page1Url
 * @param {string} args.page2Url
 * @param {string} args.outPath - Local PDF path to write
 * @param {string} [args.footerText] - Optional discreet footer (e.g. "Generated via your.app"). Pass null to skip.
 * @returns {Promise<{outPath: string, bytes: number, width: number, height: number}>}
 */
async function assemblePDF({ page1Url, page2Url, outPath, footerText }) {
  const [p1Buf, p2Buf] = await Promise.all([
    downloadToBuffer(page1Url),
    downloadToBuffer(page2Url),
  ]);
  const [p1Jpeg, p2Jpeg] = await Promise.all([
    sharp(p1Buf).jpeg({ quality: 92 }).toBuffer(),
    sharp(p2Buf).jpeg({ quality: 92 }).toBuffer(),
  ]);
  const meta = await sharp(p1Buf).metadata();
  const W = meta.width;
  const H = meta.height;

  const pdf = await PDFDocument.create();
  const helv = await pdf.embedFont(StandardFonts.Helvetica);

  const drawFooter = (page) => {
    if (!footerText) return;
    const sz = Math.max(10, Math.round(W * 0.011));
    const fw = helv.widthOfTextAtSize(footerText, sz);
    page.drawText(footerText, {
      x: (page.getWidth() - fw) / 2,
      y: Math.round(W * 0.012),
      size: sz, font: helv,
      color: rgb(0.42, 0.45, 0.50), // slate-500-ish, discreet
    });
  };

  const p1Embed = await pdf.embedJpg(p1Jpeg);
  const page1 = pdf.addPage([W, H]);
  page1.drawImage(p1Embed, { x: 0, y: 0, width: W, height: H });
  drawFooter(page1);

  const p2Embed = await pdf.embedJpg(p2Jpeg);
  const page2 = pdf.addPage([W, H]);
  page2.drawImage(p2Embed, { x: 0, y: 0, width: W, height: H });
  drawFooter(page2);

  // Ensure parent dir exists (worker containers don't always have it)
  const path = require('path');
  const dir = path.dirname(outPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const bytes = await pdf.save();
  fs.writeFileSync(outPath, bytes);
  return { outPath, bytes: bytes.length, width: W, height: H };
}

module.exports = { assemblePDF, downloadToBuffer };
