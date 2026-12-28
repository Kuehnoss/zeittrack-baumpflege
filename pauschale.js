/**
 * Berechnung der deutschen Verpflegungspauschale (Verpflegungsmehraufwand)
 * nach § 9 Abs. 4a EStG (Inland) für Auswärtstätigkeiten (z. B. Baumpfleger mit wechselnden Einsatzorten).
 *
 * Regeln (Inland):
 * - Eintägige Auswärtstätigkeit: > 8 Stunden Abwesenheit (ab 8:01 Std.) => 14,00 €
 * - Mehrtägige Auswärtstätigkeit mit Übernachtung:
 *   - Anreisetag => 14,00 € (unabhängig von der Stundenzahl)
 *   - Zwischentag (24 Std. Abwesenheit) => 28,00 €
 *   - Abreisetag => 14,00 € (unabhängig von der Stundenzahl)
 * - Kürzung bei gestelltem Frühstück (§ 9 Abs. 4a Satz 8 EStG): −5,60 € (20 % von 28 €) am jeweiligen Morgen
 */

export const PAUSCHALE_KLEIN = 14.0;
export const PAUSCHALE_GROSS = 28.0;
export const KUERZUNG_FRUEHSTUECK = 5.6;

function addDaysIso(isoDate, days) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function parseHHMM(str) {
  if (!str || !/^\d{2}:\d{2}$/.test(str)) return null;
  const [h, m] = str.split(':').map(Number);
  return h * 60 + m;
}

function diffMinutes(startStr, endStr) {
  const s = parseHHMM(startStr);
  const e = parseHHMM(endStr);
  if (s === null || e === null) return 0;
  let d = e - s;
  if (d < 0) d += 24 * 60;
  return d;
}

/**
 * Analysiert alle Übernachtungsbelege und liefert:
 * - nights: Set<YYYY-MM-DD> der Nächte (Übernachtung von diesem Tag auf den Folgetag)
 * - breakfastDates: Set<YYYY-MM-DD> der Tage mit Frühstückskürzung (-5,60 €)
 * - extraDates: Set<YYYY-MM-DD> aller Tage (inkl. Zwischen- & Abreisetage), die durch Übernachtungen entstehen
 */
export function buildOvernightCalendar(receipts = []) {
  const nights = new Set();
  const breakfastDates = new Set();
  const extraDates = new Set();

  for (const r of receipts) {
    if (!r || !r.date) continue;
    const checkIn = r.date;
    let checkOut = r.checkOut && r.checkOut > checkIn ? r.checkOut : addDaysIso(checkIn, 1);

    // Sicherheit gegen extrem lange/fehlerhafte Zeiträume (max. 60 Nächte pro Beleg)
    let cursor = checkIn;
    let safety = 0;
    while (cursor && cursor < checkOut && safety < 60) {
      nights.add(cursor);
      extraDates.add(cursor);
      const nextDay = addDaysIso(cursor, 1);
      extraDates.add(nextDay);
      if (r.includesBreakfast) {
        breakfastDates.add(nextDay);
      }
      cursor = nextDay;
      safety += 1;
    }
  }

  return { nights, breakfastDates, extraDates };
}

/**
 * Berechnet die gesamte Abwesenheitsdauer eines Tages in Minuten (Brutto-Arbeitszeit inkl. Pausen + An-/Rückfahrt).
 */
export function calculateAbsenceMinutes(workEntries = [], travelEntries = []) {
  const fieldWork = workEntries.filter((w) => w.isAuswaerts !== false);

  // Wenn es Arbeitseinträge gibt und ALLE ausdrücklich als "keine Auswärtstätigkeit" (z. B. nur Betriebshof) markiert sind
  const onlyBetriebshof = workEntries.length > 0 && fieldWork.length === 0 && travelEntries.length === 0;
  if (onlyBetriebshof) {
    return { absenceMinutes: 0, onlyBetriebshof: true };
  }

  const timedSegments = [];
  let untimedTravelMin = 0;

  for (const w of fieldWork) {
    const s = parseHHMM(w.startTime);
    const e = parseHHMM(w.endTime);
    if (s !== null && e !== null) {
      const endAdj = e < s ? e + 24 * 60 : e;
      timedSegments.push({ start: s, end: endAdj });
    } else if (w.netMinutes) {
      untimedTravelMin += (Number(w.netMinutes) || 0) + (Number(w.breakMin) || 0);
    }
  }

  for (const t of travelEntries) {
    const s = parseHHMM(t.startTime);
    const e = parseHHMM(t.endTime);
    if (s !== null && e !== null) {
      const endAdj = e < s ? e + 24 * 60 : e;
      timedSegments.push({ start: s, end: endAdj });
    } else if (Number(t.durationMin) > 0) {
      untimedTravelMin += Number(t.durationMin) || 0;
    }
  }

  if (timedSegments.length > 0) {
    const minStart = Math.min(...timedSegments.map((seg) => seg.start));
    const maxEnd = Math.max(...timedSegments.map((seg) => seg.end));
    const span = Math.max(0, maxEnd - minStart);
    return {
      absenceMinutes: span + untimedTravelMin,
      onlyBetriebshof: false,
    };
  }

  // Fallback, wenn nur Fahrten mit Minutenangabe existieren
  return {
    absenceMinutes: untimedTravelMin,
    onlyBetriebshof: false,
  };
}

/**
 * Bewertet den Anspruch auf Verpflegungspauschale für einen einzelnen Tag.
 */
export function evaluateDayPauschale(date, workEntries, travelEntries, overnightCal) {
  const { nights, breakfastDates } = overnightCal;
  const prevDay = addDaysIso(date, -1);
  const staysTonight = nights.has(date);
  const stayedLastNight = nights.has(prevDay);

  const { absenceMinutes, onlyBetriebshof } = calculateAbsenceMinutes(workEntries, travelEntries);

  let eligible = false;
  let baseAmount = 0;
  let category = 'none'; // '28' | '14-anreise' | '14-abreise' | '14-eintaegig' | 'none'
  let reason = '';
  let shortLabel = 'Kein Anspruch';

  if (staysTonight && stayedLastNight) {
    eligible = true;
    baseAmount = PAUSCHALE_GROSS;
    category = '28';
    shortLabel = '24 Std. Abwesenheit';
    reason = 'Zwischentag mehrtägige Auswärtstätigkeit (24 Std.)';
  } else if (staysTonight) {
    eligible = true;
    baseAmount = PAUSCHALE_KLEIN;
    category = '14-anreise';
    shortLabel = 'Anreisetag (Übernachtung)';
    reason = 'Anreisetag mit Übernachtung (unabhängig von Stundenzahl)';
  } else if (stayedLastNight) {
    eligible = true;
    baseAmount = PAUSCHALE_KLEIN;
    category = '14-abreise';
    shortLabel = 'Abreisetag (Übernachtung)';
    reason = 'Abreisetag nach Übernachtung (unabhängig von Stundenzahl)';
  } else if (onlyBetriebshof) {
    eligible = false;
    baseAmount = 0;
    category = 'none';
    shortLabel = 'Betriebshof';
    reason = 'Keine Auswärtstätigkeit markiert (z. B. nur Betriebshof)';
  } else if (absenceMinutes > 480) {
    eligible = true;
    baseAmount = PAUSCHALE_KLEIN;
    category = '14-eintaegig';
    shortLabel = 'Eintägig > 8 Std.';
    reason = 'Eintägige Auswärtstätigkeit über 8 Std. Abwesenheit';
  } else {
    eligible = false;
    baseAmount = 0;
    category = 'none';
    shortLabel = absenceMinutes > 0 ? '≤ 8:00 Std.' : '—';
    reason = absenceMinutes > 0 ? 'Abwesenheit 8:00 Std. oder weniger' : 'Keine Abwesenheitszeit erfasst';
  }

  let breakfastDeduction = 0;
  if (eligible && breakfastDates.has(date)) {
    breakfastDeduction = KUERZUNG_FRUEHSTUECK;
  }

  const amount = Math.max(0, Number((baseAmount - breakfastDeduction).toFixed(2)));

  return {
    eligible,
    amount,
    baseAmount,
    breakfastDeduction,
    category,
    shortLabel,
    reason,
    absenceMinutes,
    onlyBetriebshof,
  };
}
