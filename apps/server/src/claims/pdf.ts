import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import type { Letter } from '@obelus/engine';
import { FONTS_DIR } from '../paths.ts';

const font = (name: string) => readFileSync(join(FONTS_DIR, `${name}.ttf`));
let fonts: { regular: Buffer; bold: Buffer } | null = null;

const INK = '#1b2322';
const MUTED = '#5c6664';
const RULE = '#cfd5d2';
const MARGIN = 56;

export interface LetterParties {
  sender: { name: string; vatId: string | null };
  supplier: { name: string; vatId: string | null };
  date: string;
}

/** Draws the claim letter as an A4 document that can be attached to an email or printed. */
export function letterPdf(letter: Letter, parties: LetterParties): Promise<Buffer> {
  fonts ??= { regular: font('InstrumentSans_400Regular'), bold: font('InstrumentSans_600SemiBold') };
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    bufferPages: true,
    font: fonts.regular as unknown as string,
    lang: letter.language,
    info: { Title: letter.subject, Author: parties.sender.name, Creator: 'Obelus', Producer: 'Obelus' },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', fonts.regular);
  doc.registerFont('bold', fonts.bold);

  const width = doc.page.width - 2 * MARGIN;
  const bottom = doc.page.height - MARGIN - 24;
  const paragraph = (text: string, gap = 10) => doc.font('regular').fontSize(10).fillColor(INK).text(text, MARGIN, doc.y, { width, lineGap: 2.5 }).moveDown(gap / 12);

  // Letterhead
  doc.font('bold').fontSize(13).fillColor(INK).text(parties.sender.name, MARGIN, MARGIN, { width });
  if (parties.sender.vatId) doc.font('regular').fontSize(9).fillColor(MUTED).text(parties.sender.vatId);
  doc.moveDown(2);
  const top = doc.y;
  doc.font('bold').fontSize(10).fillColor(INK).text(parties.supplier.name, MARGIN, top, { width: width * 0.55 });
  if (parties.supplier.vatId) doc.font('regular').fontSize(9).fillColor(MUTED).text(parties.supplier.vatId, { width: width * 0.55 });
  const afterAddress = doc.y;
  doc.font('regular').fontSize(9).fillColor(MUTED).text(letter.referenceLabel, MARGIN + width * 0.6, top, { width: width * 0.4, align: 'right' });
  doc.font('bold').fontSize(10).fillColor(INK).text(letter.reference, { width: width * 0.4, align: 'right' });
  doc.font('regular').fontSize(9).fillColor(MUTED).text(parties.date, { width: width * 0.4, align: 'right' });
  doc.y = Math.max(afterAddress, doc.y);
  doc.moveDown(2);

  doc.font('bold').fontSize(14).fillColor(INK).text(letter.subject, MARGIN, doc.y, { width, lineGap: 2 }).moveDown(1);
  paragraph(letter.greeting);
  paragraph(letter.opening, 14);

  // Tables
  const columns = [
    { key: 'invoice' as const, width: 0.2, align: 'left' as const },
    { key: 'item' as const, width: 0.24, align: 'left' as const },
    { key: 'reason' as const, width: 0.29, align: 'left' as const },
    { key: 'billed' as const, width: 0.13, align: 'right' as const },
    { key: 'difference' as const, width: 0.14, align: 'right' as const },
  ];
  const pad = 6;
  const drawRow = (cells: Record<string, string>, style: { bold?: boolean; color?: string; rule?: boolean }) => {
    doc.font(style.bold ? 'bold' : 'regular').fontSize(8.5);
    const heights = columns.map((c) => doc.heightOfString(cells[c.key] ?? '', { width: width * c.width - pad, lineGap: 1.5 }));
    const height = Math.max(...heights) + 9;
    if (doc.y + height > bottom) {
      doc.addPage();
      doc.y = MARGIN;
    }
    const y = doc.y;
    let x = MARGIN;
    doc.fillColor(style.color ?? INK);
    for (const c of columns) {
      doc.text(cells[c.key] ?? '', c.align === 'right' ? x + pad : x, y + 4.5, { width: width * c.width - pad, align: c.align, lineGap: 1.5 });
      x += width * c.width;
    }
    if (style.rule !== false) doc.moveTo(MARGIN, y + height).lineTo(MARGIN + width, y + height).lineWidth(0.5).strokeColor(RULE).stroke();
    doc.x = MARGIN;
    doc.y = y + height;
  };

  for (const section of letter.sections) {
    if (doc.y + 90 > bottom) doc.addPage();
    doc.font('bold').fontSize(11).fillColor(INK).text(section.heading, MARGIN, doc.y, { width }).moveDown(0.3);
    if (section.text) paragraph(section.text, 6);
    drawRow({ ...letter.columns }, { color: MUTED });
    for (const row of section.rows) drawRow({ ...row }, {});
    drawRow({ invoice: letter.totalLabel, difference: section.subtotal }, { bold: true, rule: false });
    doc.moveDown(1);
  }

  if (doc.y + 150 > bottom) doc.addPage();
  if (letter.sections.length > 1) doc.font('bold').fontSize(11).fillColor(INK).text(`${letter.totalLabel}: ${letter.total}`, MARGIN, doc.y, { width }).moveDown(0.4);
  doc.font('regular').fontSize(9).fillColor(MUTED).text(letter.note, MARGIN, doc.y, { width }).moveDown(1);
  if (letter.message) paragraph(letter.message);
  paragraph(letter.request);
  paragraph(letter.disagree, 16);
  paragraph(letter.closing, 18);
  for (const signature of letter.signature) doc.font('bold').fontSize(10).fillColor(INK).text(signature, MARGIN, doc.y, { width, lineGap: 2 });

  // Page numbers, once the number of pages is known
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i += 1) {
    doc.switchToPage(i);
    // Text below the bottom margin would start a new page, so the margin is lifted for the footer.
    doc.page.margins.bottom = 0;
    doc.font('regular').fontSize(8).fillColor(MUTED).text(`${letter.reference}   ${i + 1} / ${pages.count}`, MARGIN, doc.page.height - MARGIN + 8, { width, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}
