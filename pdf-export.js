/**
 * 100% Offline PDF-Generator (PDF 1.4, A4 Querformat, Standard-Schrift Helvetica mit WinAnsiEncoding)
 * Keine externen Bibliotheken oder Internetverbindung erforderlich.
 * Unterstützt deutsche Umlaute (ä ö ü Ä Ö Ü ß), Euro-Zeichen (€), §-Zeichen, Mehrseiten-Umbruch
 * sowie farbliche Hervorhebung der Tage mit Verpflegungspauschale (§ 9 Abs. 4a EStG).
 */

import {
  formatGermanDate,
  formatDurationHM,
  formatDecimalHours,
  formatCurrency,
} from './export.js';

// WinAnsi (Windows-1252) Zeichenzuordnung für Sonderzeichen außerhalb ASCII 32..126
const WIN_ANSI_MAP = {
  0x20ac: 0x80, // €
  0x201a: 0x82, // ‚
  0x201e: 0x84, // „
  0x2026: 0x85, // …
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
};

function sanitizePdfText(input) {
  return String(input ?? '')
    .replace(/\u2192/g, '->') // →
    .replace(/\u21c4/g, '<->') // ⇄
    .replace(/\u2212/g, '-') // −
    .replace(/\u2713/g, 'Ja:') // ✓
    .replace(/\u2264/g, '<=') // ≤
    .replace(/\u2265/g, '>=') // ≥
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\S ]+/g, ' ')
    .trim();
}

function encodeWinAnsiPdfString(raw) {
  const clean = sanitizePdfText(raw);
  let out = '(';
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    let byte = null;
    if (code >= 0x20 && code <= 0x7e) {
      byte = code;
    } else if (code >= 0xa0 && code <= 0xff) {
      byte = code;
    } else if (WIN_ANSI_MAP[code] !== undefined) {
      byte = WIN_ANSI_MAP[code];
    } else {
      byte = 0x3f; // '?'
    }

    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
      // Escape '(', ')', '\'
      out += '\\' + String.fromCharCode(byte);
    } else if (byte >= 0x20 && byte <= 0x7e) {
      out += String.fromCharCode(byte);
    } else {
      // Oktal-Escape für WinAnsi-Bytes (z. B. ä, ö, ü, ß, €, §)
      out += '\\' + byte.toString(8).padStart(3, '0');
    }
  }
  out += ')';
  return out;
}

// Konservative Zeichenbreiten-Schätzung für Helvetica (in Bruchteilen der Schriftgröße)
function estimateTextWidth(text, fontSize, isBold = false) {
  const clean = sanitizePdfText(text);
  let units = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if ('iIl1.,:;|! '.includes(ch)) units += 0.28;
    else if ('fjt()[]-–'.includes(ch)) units += 0.34;
    else if ('mMwW@€%'.includes(ch)) units += 0.78;
    else if (ch >= 'A' && ch <= 'Z') units += 0.66;
    else units += 0.54;
  }
  return units * fontSize * (isBold ? 1.05 : 1.0);
}

function wrapText(text, maxWidth, fontSize, isBold = false) {
  const clean = sanitizePdfText(text);
  if (!clean) return ['—'];
  const words = clean.split(' ');
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, fontSize, isBold) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Falls ein einzelnes Wort zu lang ist, sauber trennen
      if (estimateTextWidth(word, fontSize, isBold) > maxWidth) {
        let part = '';
        for (const ch of word) {
          if (estimateTextWidth(part + ch, fontSize, isBold) > maxWidth && part) {
            lines.push(part);
            part = ch;
          } else {
            part += ch;
          }
        }
        current = part;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : ['—'];
}

function fmtNum(val) {
  return Number(val).toFixed(2);
}

/**
 * Einfacher mehrseitiger PDF-1.4-Builder (A4 Querformat: 841.89 × 595.28 pt)
 */
class SimplePdfBuilder {
  constructor() {
    this.pageWidth = 841.89;
    this.pageHeight = 595.28;
    this.pages = [];
    this.currentOps = [];
  }

  newPage() {
    if (this.currentOps.length > 0) {
      this.pages.push(this.currentOps.join('\n'));
    }
    this.currentOps = [];
  }

  // Konvertiert Top-Down Y-Koordinate (wie CSS) in PDF Bottom-Up Y
  py(topY) {
    return this.pageHeight - topY;
  }

  fillRect(x, topY, w, h, r, g, b) {
    const bottomY = this.pageHeight - (topY + h);
    this.currentOps.push(
      `q ${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} rg ${fmtNum(x)} ${fmtNum(bottomY)} ${fmtNum(w)} ${fmtNum(h)} re f Q`
    );
  }

  strokeRect(x, topY, w, h, r, g, b, lineWidth = 0.6) {
    const bottomY = this.pageHeight - (topY + h);
    this.currentOps.push(
      `q ${fmtNum(lineWidth)} w ${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} RG ${fmtNum(x)} ${fmtNum(bottomY)} ${fmtNum(w)} ${fmtNum(h)} re S Q`
    );
  }

  drawLine(x1, topY1, x2, topY2, r, g, b, lineWidth = 0.6) {
    this.currentOps.push(
      `q ${fmtNum(lineWidth)} w ${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} RG ${fmtNum(x1)} ${fmtNum(this.py(topY1))} m ${fmtNum(x2)} ${fmtNum(this.py(topY2))} l S Q`
    );
  }

  drawText(text, x, topY, { size = 9, bold = false, color = [0.06, 0.09, 0.16], align = 'left', maxWidth = 0 } = {}) {
    const fontKey = bold ? '/F2' : '/F1';
    let drawX = x;
    if (align === 'right' && maxWidth > 0) {
      const w = estimateTextWidth(text, size, bold);
      drawX = Math.max(x, x + maxWidth - w);
    }
    const baselineY = this.pageHeight - topY - size * 0.82;
    this.currentOps.push(
      `BT ${fontKey} ${fmtNum(size)} Tf ${fmtNum(color[0])} ${fmtNum(color[1])} ${fmtNum(color[2])} rg 1 0 0 1 ${fmtNum(drawX)} ${fmtNum(baselineY)} Tm ${encodeWinAnsiPdfString(text)} Tj ET`
    );
  }

  buildBytes() {
    if (this.currentOps.length > 0) {
      this.pages.push(this.currentOps.join('\n'));
      this.currentOps = [];
    }

    // Seitenzahlen am Fuß jeder Seite ergänzen
    const totalPages = this.pages.length;
    const footerY = this.pageHeight - 24;
    const finalizedPages = this.pages.map((content, idx) => {
      const pageNum = idx + 1;
      const leftTxt = 'Rechtsgrundlage: § 9 Abs. 4a EStG (Verpflegungsmehraufwand Inland) · Erstellt mit ZeitTrack Baumpflege (Offline)';
      const rightTxt = `Seite ${pageNum} von ${totalPages}`;
      const rightW = estimateTextWidth(rightTxt, 8, false);
      const extra = [
        `q 0.5 w 0.85 0.88 0.92 RG 32 ${fmtNum(this.pageHeight - (footerY - 6))} m ${fmtNum(this.pageWidth - 32)} ${fmtNum(this.pageHeight - (footerY - 6))} l S Q`,
        `BT /F1 8 Tf 0.42 0.46 0.53 rg 1 0 0 1 32 ${fmtNum(this.pageHeight - footerY - 6.5)} Tm ${encodeWinAnsiPdfString(leftTxt)} Tj ET`,
        `BT /F1 8 Tf 0.42 0.46 0.53 rg 1 0 0 1 ${fmtNum(this.pageWidth - 32 - rightW)} ${fmtNum(this.pageHeight - footerY - 6.5)} Tm ${encodeWinAnsiPdfString(rightTxt)} Tj ET`,
      ].join('\n');
      return `${content}\n${extra}`;
    });

    // PDF-Objekte aufbauen:
    // 1: Catalog, 2: Pages, 3: Font Helvetica (WinAnsi), 4: Font Helvetica-Bold (WinAnsi)
    // Danach je Seite 2 Objekte: Page + Content Stream
    const objects = [];
    objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    const pageObjIds = finalizedPages.map((_, i) => 5 + i * 2);
    objects.push(
      `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`
    );

    objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
    objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');

    for (let i = 0; i < finalizedPages.length; i++) {
      const pageId = 5 + i * 2;
      const streamId = pageId + 1;
      const streamStr = finalizedPages[i];
      const streamLen = streamStr.length; // Reines ASCII durch Oktal-Escapes -> length === byteLength

      objects.push(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtNum(this.pageWidth)} ${fmtNum(this.pageHeight)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>\nendobj\n`
      );
      objects.push(
        `${streamId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamStr}\nendstream\nendobj\n`
      );
    }

    const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    let body = '';
    const offsets = [0]; // Obj 0
    // Header-Byte-Länge: "%PDF-1.4\n" (9) + "%" (1) + 4 bytes + "\n" (1) = 15 bytes
    let currentOffset = 15;

    for (const obj of objects) {
      offsets.push(currentOffset);
      body += obj;
      currentOffset += obj.length;
    }

    const xrefStart = currentOffset;
    let xref = `xref\n0 ${offsets.length}\n`;
    xref += '0000000000 65535 f \n';
    for (let i = 1; i < offsets.length; i++) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }

    const trailer = `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

    // Byte-Array sauber erzeugen (ASCII + 4 Binär-Header-Bytes)
    const fullAscii = body + xref + trailer;
    const bytes = new Uint8Array(15 + fullAscii.length);
    const headerBytes = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a];
    for (let i = 0; i < headerBytes.length; i++) bytes[i] = headerBytes[i];
    for (let i = 0; i < fullAscii.length; i++) bytes[15 + i] = fullAscii.charCodeAt(i) & 0xff;
    return bytes;
  }
}

function pdfWeekdayShort(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][dt.getDay()] || '';
}

function formatKmStr(km) {
  return `${(Number(km) || 0).toFixed(1).replace('.', ',')} km`;
}

/**
 * Erzeugt die PDF-Bytes für die kombinierte Arbeitszeit-, Fahrten- & Verpflegungspauschalen-Liste
 */
export function generateTimesheetPdfBytes({
  combinedRows = [],
  periodLabel = 'Alle Einträge',
  onlyPauschale = false,
  searchQuery = '',
}) {
  const pdf = new SimplePdfBuilder();
  const marginX = 32;
  const contentW = pdf.pageWidth - marginX * 2; // ~777.89 pt
  const pageBottomLimit = pdf.pageHeight - 44;

  // Summen berechnen
  const totalWorkMin = combinedRows.reduce((s, r) => s + (Number(r.totalWorkMin) || 0), 0);
  const totalKm = combinedRows.reduce((s, r) => s + (Number(r.totalKm) || 0), 0);
  const totalTravelMin = combinedRows.reduce((s, r) => s + (Number(r.totalTravelMin) || 0), 0);
  const totalTrips = combinedRows.reduce((s, r) => s + (r.travelEntries?.length || 0), 0);
  const totalReceipts = combinedRows.reduce((s, r) => s + (r.receipts?.length || 0), 0);
  const totalReceiptSum = combinedRows.reduce((s, r) => s + (Number(r.totalReceiptAmount) || 0), 0);
  const eligibleDays = combinedRows.filter((r) => r.pauschale && r.pauschale.eligible);
  const totalPauschale = eligibleDays.reduce((s, r) => s + (Number(r.pauschale.amount) || 0), 0);
  const count28 = eligibleDays.filter((r) => r.pauschale.category === '28').length;
  const count14 = eligibleDays.length - count28;

  // Spaltenbreiten (Summe = 778 pt)
  const cols = [
    { key: 'date', label: 'Datum', width: 72 },
    { key: 'work', label: 'Arbeitszeit & Einsatzort', width: 146 },
    { key: 'net', label: 'Netto-Std.', width: 66 },
    { key: 'routes', label: 'Arbeitswege & Anfahrt (Von -> Nach)', width: 184 },
    { key: 'dist', label: 'Distanz / Zeit', width: 72 },
    { key: 'pauschale', label: 'Verpflegungspauschale', width: 132 },
    { key: 'receipts', label: 'Übernachtungsbelege', width: 106 },
  ];

  const today = new Date();
  const createdStr = `${String(today.getDate()).padStart(2, '0')}.${String(today.getMonth() + 1).padStart(2, '0')}.${today.getFullYear()} ${String(today.getHours()).padStart(2, '0')}:${String(today.getMinutes()).padStart(2, '0')} Uhr`;

  let y = 30;

  function drawHeader(isFirstPage) {
    pdf.newPage();
    y = 28;

    // Kopfzeile
    pdf.fillRect(marginX, y, contentW, isFirstPage ? 44 : 28, 0.12, 0.23, 0.37);
    pdf.drawText('ZeitTrack Baumpflege - Arbeitszeit-, Fahrten- & Verpflegungsnachweis', marginX + 12, y + 8, {
      size: isFirstPage ? 13 : 10.5,
      bold: true,
      color: [1, 1, 1],
    });
    if (isFirstPage) {
      const filterParts = [`Zeitraum: ${periodLabel}`];
      if (onlyPauschale) filterParts.push('Filter: Nur Tage mit Verpflegungspauschale');
      if (searchQuery) filterParts.push(`Suche: "${searchQuery}"`);
      filterParts.push(`Erstellt: ${createdStr}`);
      pdf.drawText(filterParts.join('  |  '), marginX + 12, y + 26, {
        size: 8.5,
        color: [0.85, 0.91, 0.98],
      });
    }
    y += isFirstPage ? 54 : 36;

    // KPI-Karten auf Seite 1
    if (isFirstPage) {
      const kpis = [
        {
          label: 'Netto-Arbeitszeit',
          val: formatDurationHM(totalWorkMin),
          sub: `${formatDecimalHours(totalWorkMin)} Std. · ${combinedRows.length} Tage`,
          accent: false,
        },
        {
          label: 'Verpflegungspauschale',
          val: formatCurrency(totalPauschale),
          sub: `${eligibleDays.length} Tage (${count14}x 14 €, ${count28}x 28 €)`,
          accent: true,
        },
        {
          label: 'Arbeitswege & Anfahrt',
          val: formatKmStr(totalKm),
          sub: `${totalTrips} Fahrten · ${formatDurationHM(totalTravelMin)}`,
          accent: false,
        },
        {
          label: 'Übernachtungsbelege',
          val: formatCurrency(totalReceiptSum),
          sub: `${totalReceipts} Belege erfasst`,
          accent: false,
        },
      ];

      const gap = 10;
      const boxW = (contentW - gap * (kpis.length - 1)) / kpis.length;
      const boxH = 48;

      kpis.forEach((k, idx) => {
        const bx = marginX + idx * (boxW + gap);
        if (k.accent) {
          pdf.fillRect(bx, y, boxW, boxH, 0.92, 0.99, 0.95);
          pdf.strokeRect(bx, y, boxW, boxH, 0.06, 0.62, 0.43, 0.9);
        } else {
          pdf.fillRect(bx, y, boxW, boxH, 0.97, 0.98, 0.99);
          pdf.strokeRect(bx, y, boxW, boxH, 0.85, 0.88, 0.92, 0.7);
        }
        pdf.drawText(k.label, bx + 8, y + 7, { size: 7.5, bold: true, color: [0.39, 0.45, 0.54] });
        pdf.drawText(k.val, bx + 8, y + 19, {
          size: 12.5,
          bold: true,
          color: k.accent ? [0.02, 0.47, 0.34] : [0.06, 0.09, 0.16],
        });
        pdf.drawText(k.sub, bx + 8, y + 35, { size: 7.5, color: [0.39, 0.45, 0.54] });
      });

      y += boxH + 14;
    }

    // Tabellenkopf
    const headH = 22;
    pdf.fillRect(marginX, y, contentW, headH, 0.93, 0.95, 0.98);
    pdf.strokeRect(marginX, y, contentW, headH, 0.78, 0.82, 0.88, 0.7);
    let cx = marginX;
    for (const col of cols) {
      pdf.drawText(col.label, cx + 5, y + 7, { size: 8, bold: true, color: [0.2, 0.25, 0.33] });
      cx += col.width;
    }
    y += headH;
  }

  drawHeader(true);

  if (combinedRows.length === 0) {
    pdf.drawText('Keine Einträge im gewählten Zeitraum vorhanden.', marginX + 10, y + 14, {
      size: 10,
      color: [0.4, 0.45, 0.52],
    });
    return pdf.buildBytes();
  }

  const lineHeight = 10.5;
  const cellPadY = 6;
  const cellPadX = 5;

  for (const row of combinedRows) {
    const p = row.pauschale || { eligible: false, amount: 0, absenceMinutes: 0, shortLabel: '—' };

    const dateLines = [
      formatGermanDate(row.date),
      pdfWeekdayShort(row.date),
    ];

    const workLines = [];
    if (row.workEntries.length) {
      for (const w of row.workEntries) {
        const tag = w.isAuswaerts === false ? ' [Betriebshof]' : '';
        workLines.push(
          ...wrapText(`${w.startTime}-${w.endTime} Uhr (Pause ${w.breakMin || 0} Min.)${tag}`, cols[1].width - cellPadX * 2, 8, true)
        );
        if (w.project) workLines.push(...wrapText(w.project, cols[1].width - cellPadX * 2, 7.6, false));
        if (w.note) workLines.push(...wrapText(w.note, cols[1].width - cellPadX * 2, 7.4, false));
      }
    } else {
      workLines.push('—');
    }

    const netLines = row.totalWorkMin
      ? [formatDurationHM(row.totalWorkMin), `${formatDecimalHours(row.totalWorkMin)} Std.`]
      : ['—'];

    const routeLines = [];
    if (row.travelEntries.length) {
      for (const t of row.travelEntries) {
        const extra = [t.type, t.distanceKm ? formatKmStr(t.distanceKm) : '', t.durationMin ? `${t.durationMin} Min.` : '']
          .filter(Boolean)
          .join(', ');
        routeLines.push(
          ...wrapText(`${t.from} -> ${t.to} (${extra})`, cols[3].width - cellPadX * 2, 7.8, false)
        );
      }
    } else {
      routeLines.push('—');
    }

    const distLines = [];
    if (row.totalKm) distLines.push(formatKmStr(row.totalKm));
    if (row.totalTravelMin) distLines.push(`${row.totalTravelMin} Min.`);
    if (!distLines.length) distLines.push('—');

    const pauschaleLines = [];
    if (p.eligible) {
      pauschaleLines.push(`JA: ${formatCurrency(p.amount)}`);
      const absInfo = p.absenceMinutes && p.category !== '28' ? ` (Abw. ${formatDurationHM(p.absenceMinutes)})` : '';
      pauschaleLines.push(...wrapText(`${p.shortLabel}${absInfo}`, cols[5].width - cellPadX * 2, 7.5, false));
      if (p.breakfastDeduction > 0) {
        pauschaleLines.push(`abzgl. ${formatCurrency(p.breakfastDeduction)} Frühstück`);
      }
    } else {
      pauschaleLines.push('0,00 €');
      const reason = p.onlyBetriebshof
        ? 'Betriebshof'
        : p.absenceMinutes > 0
        ? `Abw. ${formatDurationHM(p.absenceMinutes)} (<= 8 Std.)`
        : 'Kein Anspruch';
      pauschaleLines.push(...wrapText(reason, cols[5].width - cellPadX * 2, 7.4, false));
    }

    const receiptLines = [];
    if (row.receipts.length) {
      for (const r of row.receipts) {
        const txt = `${r.hotel || r.fileName}${r.amount ? ` (${formatCurrency(r.amount)})` : ''}`;
        receiptLines.push(...wrapText(txt, cols[6].width - cellPadX * 2, 7.6, false));
      }
    } else {
      receiptLines.push('—');
    }

    const allCellLines = [dateLines, workLines, netLines, routeLines, distLines, pauschaleLines, receiptLines];
    const maxLines = Math.max(...allCellLines.map((l) => l.length));
    const rowH = Math.max(24, maxLines * lineHeight + cellPadY * 2);

    // Seitenumbruch falls nötig
    if (y + rowH > pageBottomLimit) {
      drawHeader(false);
    }

    // Hintergrund bei Anspruch auf Verpflegungspauschale hervorheben
    if (p.eligible) {
      if (p.category === '28') {
        pdf.fillRect(marginX, y, contentW, rowH, 0.87, 0.97, 0.92);
        pdf.fillRect(marginX, y, 3.5, rowH, 0.02, 0.47, 0.34);
      } else {
        pdf.fillRect(marginX, y, contentW, rowH, 0.94, 0.99, 0.96);
        pdf.fillRect(marginX, y, 3, rowH, 0.06, 0.65, 0.45);
      }
    }

    // Rahmenlinie unten
    pdf.drawLine(marginX, y + rowH, marginX + contentW, y + rowH, 0.86, 0.89, 0.93, 0.5);

    // Zellen rendern
    let cx = marginX;
    for (let c = 0; c < cols.length; c++) {
      const lines = allCellLines[c];
      let ly = y + cellPadY;
      for (let li = 0; li < lines.length; li++) {
        const isFirstLine = li === 0;
        let bold = false;
        let color = [0.1, 0.14, 0.22];
        let size = 7.9;

        if (c === 0) {
          bold = isFirstLine;
          color = isFirstLine ? [0.06, 0.09, 0.16] : [0.42, 0.47, 0.55];
        } else if (c === 2) {
          bold = isFirstLine;
          color = isFirstLine ? [0.06, 0.09, 0.16] : [0.42, 0.47, 0.55];
        } else if (c === 5) {
          if (isFirstLine && p.eligible) {
            bold = true;
            color = [0.02, 0.47, 0.34];
            size = 8.4;
          } else if (!isFirstLine) {
            color = [0.35, 0.42, 0.5];
            size = 7.4;
          } else {
            color = [0.45, 0.5, 0.58];
          }
        } else if (c === 1 && !isFirstLine) {
          color = [0.38, 0.44, 0.52];
          size = 7.5;
        }

        pdf.drawText(lines[li], cx + cellPadX, ly, { size, bold, color });
        ly += lineHeight;
      }
      cx += cols[c].width;
    }

    y += rowH;
  }

  // Summenzeile
  const sumH = 26;
  if (y + sumH > pageBottomLimit) {
    drawHeader(false);
  }
  pdf.fillRect(marginX, y, contentW, sumH, 0.91, 0.94, 0.98);
  pdf.strokeRect(marginX, y, contentW, sumH, 0.65, 0.72, 0.82, 0.9);

  let sx = marginX;
  pdf.drawText(`Gesamt (${combinedRows.length} Tage)`, sx + cellPadX, y + 8, { size: 8.5, bold: true });
  sx += cols[0].width + cols[1].width;
  pdf.drawText(formatDurationHM(totalWorkMin), sx + cellPadX, y + 8, { size: 8.5, bold: true });
  sx += cols[2].width;
  pdf.drawText(`${totalTrips} Fahrten`, sx + cellPadX, y + 8, { size: 8.5, bold: true });
  sx += cols[3].width;
  pdf.drawText(formatKmStr(totalKm), sx + cellPadX, y + 8, { size: 8.5, bold: true });
  sx += cols[4].width;
  pdf.drawText(`${formatCurrency(totalPauschale)} (${eligibleDays.length} Tage)`, sx + cellPadX, y + 8, {
    size: 8.5,
    bold: true,
    color: [0.02, 0.47, 0.34],
  });
  sx += cols[5].width;
  pdf.drawText(`${totalReceipts} Belege (${formatCurrency(totalReceiptSum)})`, sx + cellPadX, y + 8, {
    size: 8,
    bold: true,
  });

  return pdf.buildBytes();
}

/**
 * Erzeugt die PDF-Datei lokal im Browser (komplett offline) und startet den Download
 */
export function downloadTimesheetPdf(options, fileTag = 'alle') {
  const bytes = generateTimesheetPdfBytes(options);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `arbeitszeit_nachweis_${fileTag}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
