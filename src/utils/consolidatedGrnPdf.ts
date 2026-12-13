import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { applicationLogo, COMPANY_SUBTITLE, resolveCompanyName } from '../config/branding';
import { StockReceipt, SystemSettings } from '../types/erp';
import {
  cleanItemDescription,
  formatCurrency,
  formatDateDMY,
  formatQty,
  getTodayISO,
  round2,
} from './formatters';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PAGE_MARGIN = 24;

function safePdfText(raw: string | number | undefined | null): string {
  const str = String(raw ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2192/g, '->')
    .replace(/\u2022/g, '-');
  return str.replace(/[^\x20-\xFF]/g, ' ').replace(/\s+/g, ' ').trim();
}

function fitText(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const clean = safePdfText(text);
  if (!clean) return '';
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
  let truncated = clean;
  while (truncated.length > 1 && font.widthOfTextAtSize(`${truncated}...`, size) > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}...`;
}

function wrapTextLines(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  maxLines = 2
): string[] {
  const clean = safePdfText(text);
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(fitText(word, font, size, maxWidth));
        current = '';
      }
      if (lines.length === maxLines - 1) {
        break;
      }
    }
  }

  const consumedWords = lines.join(' ').split(' ').filter(Boolean).length;
  const remaining = words.slice(consumedWords).join(' ');
  if (lines.length < maxLines) {
    const tail = remaining || current;
    if (tail) lines.push(fitText(tail, font, size, maxWidth));
  } else if (remaining) {
    lines[maxLines - 1] = fitText(`${lines[maxLines - 1]} ${remaining}`, font, size, maxWidth);
  }

  return lines.length > 0 ? lines : [''];
}

interface DrawColumnSpec {
  label: string;
  width: number;
  align?: 'left' | 'center' | 'right';
}

function drawTextAligned(
  page: PDFPage,
  text: string,
  x: number,
  y: number,
  width: number,
  font: PDFFont,
  size: number,
  color: ReturnType<typeof rgb>,
  align: 'left' | 'center' | 'right' = 'left'
) {
  const fitted = fitText(text, font, size, Math.max(4, width - 5));
  const w = font.widthOfTextAtSize(fitted, size);
  let tx = x + 3;
  if (align === 'right') {
    tx = x + width - w - 3;
  } else if (align === 'center') {
    tx = x + (width - w) / 2;
  }
  page.drawText(fitted, { x: tx, y, size, font, color });
}

export async function generateConsolidatedGrnPdf(params: {
  pages: StockReceipt[][];
  allReceipts: StockReceipt[];
  poNumber: string;
  dnNumber: string;
  receivedDate: string;
  projectCode: string;
  settings: SystemSettings;
}): Promise<Uint8Array> {
  const { pages, allReceipts, poNumber, dnNumber, receivedDate, projectCode, settings } = params;
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  let logoImage: PDFImage | null = null;
  try {
    const resp = await fetch(applicationLogo);
    if (resp.ok) {
      const bytes = await resp.arrayBuffer();
      logoImage = await pdfDoc.embedPng(bytes);
    }
  } catch {
    logoImage = null;
  }

  const companyName = safePdfText(resolveCompanyName(settings.companyName));
  const companyAddr = safePdfText(settings.companyAddress || '');
  const darkInk = rgb(0.06, 0.09, 0.16);
  const mutedInk = rgb(0.39, 0.45, 0.55);
  const tealInk = rgb(0.06, 0.46, 0.43);
  const borderGray = rgb(0.76, 0.8, 0.86);
  const softBg = rgb(0.96, 0.97, 0.99);
  const headerBg = rgb(0.93, 0.95, 0.97);

  const contentWidth = A4_WIDTH - PAGE_MARGIN * 2;
  const totalPages = pages.length;

  const uniquePoDates = Array.from(new Set(allReceipts.map((r) => formatDateDMY(r.poDate)).filter(Boolean)));
  const uniqueMsrs = Array.from(new Set(allReceipts.map((r) => (r.msrNo || '').trim()).filter(Boolean)));
  const uniqueSuppliers = Array.from(new Set(allReceipts.map((r) => (r.supplierName || '').trim()).filter(Boolean)));
  const uniqueDepts = Array.from(new Set(allReceipts.map((r) => (r.department || '').trim()).filter(Boolean)));
  const uniqueSystems = Array.from(new Set(allReceipts.map((r) => (r.relevantSystem || '').trim()).filter(Boolean)));
  const uniqueStatuses = Array.from(new Set(allReceipts.map((r) => r.poStatusAfter).filter(Boolean)));
  const uniqueRemarks = Array.from(new Set(allReceipts.map((r) => (r.remarks || '').trim()).filter(Boolean)));
  const uniqueReceivers = Array.from(new Set(allReceipts.map((r) => (r.receivedByName || '').trim()).filter(Boolean)));
  const consolidatedRefs = allReceipts.map((r) => r.txRef).filter(Boolean);

  const totalStockInQty = round2(allReceipts.reduce((s, r) => s + (Number(r.stockInQty) || 0), 0));
  const totalBatchValue = round2(
    allReceipts.reduce((s, r) => s + (Number(r.stockInQty) || 0) * (Number(r.unitPrice) || 0), 0)
  );
  const totalGrandPoValue = round2(allReceipts.reduce((s, r) => s + (Number(r.grandTotalAmount) || 0), 0));
  const uniqueVatRates = Array.from(new Set(allReceipts.map((r) => Number(r.vatRate) || 0)));

  const cols: DrawColumnSpec[] = [
    { label: '#', width: 22, align: 'center' },
    { label: 'Item Code', width: 58 },
    { label: 'Description', width: 138 },
    { label: 'Mfg', width: 46 },
    { label: 'UOM', width: 28, align: 'center' },
    { label: 'PO Qty', width: 42, align: 'right' },
    { label: 'Stock IN', width: 46, align: 'right' },
    { label: 'Rem PO', width: 42, align: 'right' },
    { label: 'Unit Price', width: 58, align: 'right' },
    { label: 'Batch Value', width: contentWidth - 480, align: 'right' },
  ];

  let runningItemNo = 0;

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const pageReceipts = pages[pageIdx];
    const isFirstPage = pageIdx === 0;
    const isLastPage = pageIdx === totalPages - 1;
    const page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);

    let cursorY = A4_HEIGHT - PAGE_MARGIN;

    // 1. Company Header Banner
    const topBarH = isFirstPage ? 48 : 34;
    if (logoImage) {
      const logoH = isFirstPage ? 32 : 22;
      const logoW = (logoImage.width / logoImage.height) * logoH;
      page.drawImage(logoImage, {
        x: PAGE_MARGIN,
        y: cursorY - logoH,
        width: Math.min(logoW, 115),
        height: logoH,
      });
    }

    const titleX = logoImage ? PAGE_MARGIN + (isFirstPage ? 100 : 76) : PAGE_MARGIN;
    page.drawText(companyName, {
      x: titleX,
      y: cursorY - 12,
      size: isFirstPage ? 12 : 10,
      font: fontBold,
      color: darkInk,
    });
    if (isFirstPage) {
      page.drawText(safePdfText(COMPANY_SUBTITLE), {
        x: titleX,
        y: cursorY - 23,
        size: 7.2,
        font: fontBold,
        color: mutedInk,
      });
      if (companyAddr) {
        page.drawText(fitText(companyAddr, fontRegular, 7.2, 220), {
          x: titleX,
          y: cursorY - 34,
          size: 7.2,
          font: fontRegular,
          color: mutedInk,
        });
      }
    } else {
      page.drawText(
        safePdfText(`Continuation - PO: ${poNumber} | DN: ${dnNumber} | Date: ${formatDateDMY(receivedDate)}`),
        {
          x: titleX,
          y: cursorY - 23,
          size: 7.5,
          font: fontRegular,
          color: mutedInk,
        }
      );
    }

    drawTextAligned(
      page,
      isFirstPage ? 'CONSOLIDATED MATERIAL RECEIPT REPORT (GRN)' : 'CONSOLIDATED GRN (CONTINUED)',
      A4_WIDTH - PAGE_MARGIN - 255,
      cursorY - 12,
      255,
      fontBold,
      isFirstPage ? 9.8 : 8.8,
      darkInk,
      'right'
    );
    drawTextAligned(
      page,
      `PO: ${poNumber} | DN: ${dnNumber}`,
      A4_WIDTH - PAGE_MARGIN - 255,
      cursorY - 23,
      255,
      fontBold,
      8.2,
      tealInk,
      'right'
    );
    drawTextAligned(
      page,
      `Date: ${formatDateDMY(receivedDate)} | Page ${pageIdx + 1} of ${totalPages}`,
      A4_WIDTH - PAGE_MARGIN - 255,
      cursorY - (isFirstPage ? 34 : 31),
      255,
      fontRegular,
      7.2,
      mutedInk,
      'right'
    );

    cursorY -= topBarH;
    page.drawLine({
      start: { x: PAGE_MARGIN, y: cursorY },
      end: { x: A4_WIDTH - PAGE_MARGIN, y: cursorY },
      thickness: 1.5,
      color: darkInk,
    });
    cursorY -= 10;

    // 2. ONE Common Document Header Box (on Page 1 only)
    if (isFirstPage) {
      const boxH = 66;
      page.drawRectangle({
        x: PAGE_MARGIN,
        y: cursorY - boxH,
        width: contentWidth,
        height: boxH,
        color: softBg,
        borderColor: borderGray,
        borderWidth: 0.75,
      });

      const colW3 = contentWidth / 3;
      const commonFields = [
        { label: 'Project Code', val: projectCode },
        { label: 'PO Number / PO Date', val: `${poNumber} · ${uniquePoDates.join(', ')}` },
        { label: 'DN Number / Received Date', val: `${dnNumber} · ${formatDateDMY(receivedDate)}` },
        { label: 'MSR No.', val: uniqueMsrs.join(', ') || '-' },
        { label: 'Supplier', val: uniqueSuppliers.join(', ') || '-' },
        { label: 'Department / System', val: `${uniqueDepts.join(', ')} · ${uniqueSystems.join(', ')}` },
      ];

      commonFields.forEach((f, idx) => {
        const row = Math.floor(idx / 3);
        const col = idx % 3;
        const fx = PAGE_MARGIN + col * colW3 + 7;
        const fy = cursorY - row * 22 - 10;
        page.drawText(`${f.label}:`, { x: fx, y: fy, size: 6.8, font: fontRegular, color: mutedInk });
        page.drawText(fitText(f.val, fontBold, 7.6, colW3 - 14), {
          x: fx,
          y: fy - 9,
          size: 7.6,
          font: fontBold,
          color: darkInk,
        });
      });

      const refLine = `Consolidated GRN Entries (${allReceipts.length}): ${consolidatedRefs.join(', ')}`;
      page.drawLine({
        start: { x: PAGE_MARGIN + 6, y: cursorY - 48 },
        end: { x: A4_WIDTH - PAGE_MARGIN - 6, y: cursorY - 48 },
        thickness: 0.4,
        color: borderGray,
      });
      page.drawText(fitText(refLine, fontRegular, 6.8, contentWidth - 14), {
        x: PAGE_MARGIN + 7,
        y: cursorY - 59,
        size: 6.8,
        font: fontRegular,
        color: mutedInk,
      });

      cursorY -= boxH + 10;
    }

    // 3. ONE Continuous Item Table
    const bottomReserved = isLastPage ? 128 : 28;
    const maxTableBottomY = PAGE_MARGIN + bottomReserved;
    const isDensePage = pageReceipts.length > 14;
    const tblFontSize = isDensePage ? 6.8 : 7.4;
    const thH = isDensePage ? 18 : 20;

    // Header Row
    page.drawRectangle({
      x: PAGE_MARGIN,
      y: cursorY - thH,
      width: contentWidth,
      height: thH,
      color: headerBg,
      borderColor: borderGray,
      borderWidth: 0.75,
    });
    let hx = PAGE_MARGIN;
    cols.forEach((col, cIdx) => {
      if (cIdx > 0) {
        page.drawLine({
          start: { x: hx, y: cursorY },
          end: { x: hx, y: cursorY - thH },
          thickness: 0.5,
          color: borderGray,
        });
      }
      drawTextAligned(page, col.label, hx, cursorY - thH + 6, col.width, fontBold, tblFontSize, darkInk, col.align);
      hx += col.width;
    });
    cursorY -= thH;

    // Body Rows
    const availForRows = Math.max(80, cursorY - maxTableBottomY - (isLastPage ? 22 : 0));
    const maxRowH = Math.floor(availForRows / Math.max(1, pageReceipts.length));

    for (let i = 0; i < pageReceipts.length; i++) {
      const rec = pageReceipts[i];
      runningItemNo += 1;
      const descLines = wrapTextLines(
        cleanItemDescription(rec.itemDescription),
        fontRegular,
        tblFontSize,
        cols[2].width - 6,
        isDensePage || maxRowH < 24 ? 1 : 2
      );
      const naturalRowH = descLines.length > 1 ? 25 : isDensePage ? 16 : 19;
      const rowH = Math.min(naturalRowH, Math.max(14, maxRowH));

      page.drawRectangle({
        x: PAGE_MARGIN,
        y: cursorY - rowH,
        width: contentWidth,
        height: rowH,
        borderColor: borderGray,
        borderWidth: 0.5,
        color: i % 2 === 1 ? rgb(0.99, 0.995, 1) : rgb(1, 1, 1),
      });

      const batchVal = round2((Number(rec.stockInQty) || 0) * (Number(rec.unitPrice) || 0));
      const rowVals = [
        String(runningItemNo),
        rec.itemCode,
        '',
        rec.manufacturer,
        rec.uom,
        formatQty(rec.poOrderQty),
        formatQty(rec.stockInQty),
        formatQty(rec.remainingPoQtyAfter),
        formatCurrency(rec.unitPrice, settings.currencySymbol),
        formatCurrency(batchVal, settings.currencySymbol),
      ];

      let rx = PAGE_MARGIN;
      cols.forEach((col, cIdx) => {
        if (cIdx > 0) {
          page.drawLine({
            start: { x: rx, y: cursorY },
            end: { x: rx, y: cursorY - rowH },
            thickness: 0.4,
            color: borderGray,
          });
        }
        if (cIdx === 2) {
          descLines.forEach((ln, lIdx) => {
            page.drawText(ln, {
              x: rx + 3,
              y: cursorY - (descLines.length > 1 ? 9 + lIdx * 9 : rowH / 2 + 2.5),
              size: tblFontSize,
              font: fontRegular,
              color: darkInk,
            });
          });
        } else {
          drawTextAligned(
            page,
            rowVals[cIdx],
            rx,
            cursorY - rowH / 2 - 2.5,
            col.width,
            cIdx === 0 || cIdx === 6 || cIdx === 9 ? fontBold : fontRegular,
            tblFontSize,
            darkInk,
            col.align
          );
        }
        rx += col.width;
      });

      cursorY -= rowH;
    }

    // 4. Table Total + Totals + ONE Single Signature Section (ONLY on Final Page)
    if (isLastPage) {
      const footH = 20;
      page.drawRectangle({
        x: PAGE_MARGIN,
        y: cursorY - footH,
        width: contentWidth,
        height: footH,
        color: headerBg,
        borderColor: borderGray,
        borderWidth: 0.75,
      });

      const labelSpanW = cols.slice(0, 6).reduce((s, c) => s + c.width, 0);
      drawTextAligned(
        page,
        `CONSOLIDATED TOTAL (${allReceipts.length} Item${allReceipts.length === 1 ? '' : 's'})`,
        PAGE_MARGIN,
        cursorY - 13,
        labelSpanW,
        fontBold,
        tblFontSize,
        darkInk,
        'right'
      );
      const stockInX = PAGE_MARGIN + labelSpanW;
      drawTextAligned(
        page,
        formatQty(totalStockInQty),
        stockInX,
        cursorY - 13,
        cols[6].width,
        fontBold,
        tblFontSize,
        tealInk,
        'right'
      );
      const remPoX = stockInX + cols[6].width;
      const unitPriceX = remPoX + cols[7].width;
      const batchX = unitPriceX + cols[8].width;
      drawTextAligned(
        page,
        formatCurrency(totalBatchValue, settings.currencySymbol),
        batchX,
        cursorY - 13,
        cols[9].width,
        fontBold,
        tblFontSize,
        darkInk,
        'right'
      );

      cursorY -= footH + 10;

      // Status, Remarks & Grand Totals
      const statusText = `PO Status: ${uniqueStatuses.join(', ')}${uniqueRemarks.length > 0 ? ` | Remarks: ${uniqueRemarks.join(' ; ')}` : ''}`;
      page.drawText(fitText(statusText, fontRegular, 7.6, 305), {
        x: PAGE_MARGIN,
        y: cursorY - 8,
        size: 7.6,
        font: fontRegular,
        color: darkInk,
      });
      drawTextAligned(
        page,
        `Total Receipt Batch Value: ${formatCurrency(totalBatchValue, settings.currencySymbol)}`,
        A4_WIDTH - PAGE_MARGIN - 240,
        cursorY - 8,
        240,
        fontBold,
        7.8,
        darkInk,
        'right'
      );
      drawTextAligned(
        page,
        `Total Incl. VAT (${uniqueVatRates.join('/')}%): ${formatCurrency(totalGrandPoValue, settings.currencySymbol)}`,
        A4_WIDTH - PAGE_MARGIN - 240,
        cursorY - 20,
        240,
        fontBold,
        8,
        darkInk,
        'right'
      );

      // ONE Single 3-Column Signature Section at bottom of complete document
      const sigLineY = PAGE_MARGIN + 52;
      const sigGap = 24;
      const sigColW = (contentWidth - sigGap * 2) / 3;
      const sigEntries = [
        { title: 'Storekeeper / Receiver', sub: uniqueReceivers.join(', ') || '-' },
        { title: 'Warehouse Manager', sub: 'Signature & Date' },
        { title: 'Project Manager', sub: 'Approval Signature' },
      ];
      sigEntries.forEach((sig, sIdx) => {
        const sx = PAGE_MARGIN + sIdx * (sigColW + sigGap);
        page.drawLine({
          start: { x: sx, y: sigLineY },
          end: { x: sx + sigColW, y: sigLineY },
          thickness: 0.75,
          color: mutedInk,
        });
        page.drawText(sig.title, {
          x: sx,
          y: sigLineY - 10,
          size: 7.8,
          font: fontBold,
          color: darkInk,
        });
        page.drawText(fitText(sig.sub, fontRegular, 7.3, sigColW), {
          x: sx,
          y: sigLineY - 20,
          size: 7.3,
          font: fontRegular,
          color: mutedInk,
        });
      });
    }

    // 5. Footer
    const footerY = PAGE_MARGIN + 8;
    page.drawLine({
      start: { x: PAGE_MARGIN, y: footerY + 11 },
      end: { x: A4_WIDTH - PAGE_MARGIN, y: footerY + 11 },
      thickness: 0.6,
      color: borderGray,
    });
    page.drawText(safePdfText(`${companyName} - Official Inventory Control Consolidated GRN`), {
      x: PAGE_MARGIN,
      y: footerY,
      size: 7,
      font: fontRegular,
      color: mutedInk,
    });
    drawTextAligned(
      page,
      `Printed ${formatDateDMY(getTodayISO())} | Page ${pageIdx + 1} of ${totalPages}`,
      A4_WIDTH - PAGE_MARGIN - 200,
      footerY,
      200,
      fontRegular,
      7,
      mutedInk,
      'right'
    );
  }

  return pdfDoc.save();
}
