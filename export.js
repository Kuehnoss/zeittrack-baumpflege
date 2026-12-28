/**
 * Export-Hilfsfunktionen:
 * - Excel-kompatibler CSV-Export (UTF-8 BOM + Semikolon für deutsches Excel)
 * - JSON-Backup Export & Import
 */

export function formatGermanDate(isoDate) {
  if (!isoDate) return '';
  const parts = String(isoDate).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function formatDurationHM(totalMinutes) {
  const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}:${String(m).padStart(2, '0')} Std.`;
}

export function formatDecimalHours(totalMinutes) {
  const hours = Math.max(0, Number(totalMinutes) || 0) / 60;
  return hours.toFixed(2).replace('.', ',');
}

export function formatCurrency(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num === 0) return '0,00 €';
  return num.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}

function escapeCsvCell(val) {
  const str = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/[;"\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadBlob(content, fileName, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exportiert kombinierte Tagesübersicht (Arbeitszeiten, Wege & Belege) als CSV
 */
export function exportCombinedCsv(rows, label = 'gesamt') {
  const header = [
    'Datum',
    'Arbeitszeit (Start - Ende)',
    'Pause (Min.)',
    'Netto-Arbeitszeit (Std.)',
    'Netto (Dezimal)',
    'Abwesenheit (Std.)',
    'Anspruch Verpflegungspauschale',
    'Verpflegungspauschale (EUR)',
    'Pauschale-Grund (§ 9 Abs. 4a EStG)',
    'Einsatzort / Baustelle',
    'Arbeitswege (Von -> Nach)',
    'Kilometer (km)',
    'Fahrzeit (Min.)',
    'Übernachtungsbelege',
    'Übernachtungskosten (EUR)',
    'Notizen',
  ];

  const lines = [header.map(escapeCsvCell).join(';')];

  for (const row of rows) {
    const workTimes = row.workEntries
      .map((w) => `${w.startTime}–${w.endTime} Uhr`)
      .join(' | ');
    const projects = [...new Set(row.workEntries.map((w) => w.project).filter(Boolean))].join(', ');
    const routes = row.travelEntries
      .map((t) => `${t.from} -> ${t.to} (${t.type}${t.distanceKm ? `, ${t.distanceKm} km` : ''})`)
      .join(' | ');
    const receiptNames = row.receipts
      .map((r) => `${r.hotel || r.fileName}${r.amount ? ` (${Number(r.amount).toFixed(2).replace('.', ',')} €)` : ''}`)
      .join(' | ');
    const notes = [
      ...row.workEntries.map((w) => w.note).filter(Boolean),
      ...row.travelEntries.map((t) => t.note).filter(Boolean),
    ].join(' | ');

    const p = row.pauschale || { eligible: false, amount: 0, absenceMinutes: 0, reason: '' };
    const reasonText =
      p.breakfastDeduction > 0
        ? `${p.reason} (abzgl. 5,60 € Frühstück)`
        : p.reason;

    lines.push(
      [
        formatGermanDate(row.date),
        workTimes || '—',
        row.totalBreakMin,
        formatDurationHM(row.totalWorkMin),
        formatDecimalHours(row.totalWorkMin),
        p.absenceMinutes ? formatDurationHM(p.absenceMinutes) : '—',
        p.eligible ? 'Ja' : 'Nein',
        String((Number(p.amount) || 0).toFixed(2)).replace('.', ','),
        reasonText,
        projects,
        routes || '—',
        String(row.totalKm.toFixed(1)).replace('.', ','),
        row.totalTravelMin,
        receiptNames || '—',
        String(row.totalReceiptAmount.toFixed(2)).replace('.', ','),
        notes,
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }

  const csv = '\uFEFF' + lines.join('\r\n');
  downloadBlob(csv, `arbeitszeit_und_wege_${label}.csv`, 'text/csv;charset=utf-8;');
}

/**
 * Exportiert detaillierte Arbeitswege als CSV
 */
export function exportTravelCsv(travelEntries, label = 'wege') {
  const header = [
    'Datum',
    'Fahrtart',
    'Von',
    'Nach',
    'Abfahrt',
    'Ankunft',
    'Fahrzeit (Min.)',
    'Distanz (km)',
    'Fahrzeug',
    'Notiz',
  ];
  const lines = [header.map(escapeCsvCell).join(';')];
  for (const t of travelEntries) {
    lines.push(
      [
        formatGermanDate(t.date),
        t.type,
        t.from,
        t.to,
        t.startTime ? `${t.startTime} Uhr` : '',
        t.endTime ? `${t.endTime} Uhr` : '',
        t.durationMin || 0,
        String((Number(t.distanceKm) || 0).toFixed(1)).replace('.', ','),
        t.vehicle || '',
        t.note || '',
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }
  const csv = '\uFEFF' + lines.join('\r\n');
  downloadBlob(csv, `arbeitswege_${label}.csv`, 'text/csv;charset=utf-8;');
}

/**
 * JSON Voll-Backup exportieren (inkl. eingebetteter Übernachtungsbelege, falls übergeben)
 */
export function exportJsonBackup(snapshot) {
  const payload = snapshot.version
    ? snapshot
    : {
        exportedAt: new Date().toISOString(),
        version: 1,
        workEntries: snapshot.workEntries,
        travelEntries: snapshot.travelEntries,
        receipts: snapshot.receipts,
        savedPlaces: snapshot.savedPlaces,
      };
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadBlob(
    JSON.stringify(payload, null, 2),
    `arbeitszeit_vollbackup_${dateTag}.json`,
    'application/json;charset=utf-8;'
  );
}
