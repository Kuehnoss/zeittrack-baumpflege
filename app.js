import { StorageAdapter } from './storage.js';
import {
  enhanceGermanDateTimeInputs,
  getDateInputIso,
  setDateInputIso,
  getTimeInputValue,
  setTimeInputValue,
  formatGermanMonthYear,
} from './de-datetime.js';
import {
  buildOvernightCalendar,
  evaluateDayPauschale,
} from './pauschale.js';
import {
  formatGermanDate,
  formatDurationHM,
  formatDecimalHours,
  formatCurrency,
  exportCombinedCsv,
  exportTravelCsv,
  exportJsonBackup,
} from './export.js';
import { downloadTimesheetPdf } from './pdf-export.js';

const storage = new StorageAdapter();

const state = {
  workEntries: [],
  travelEntries: [],
  receipts: [],
  activeSession: null,
  activeTrip: null,
  savedPlaces: ['Zuhause', 'Betriebshof'],
};

const ui = {
  activeTab: 'today',
  tableView: 'combined', // 'combined' | 'work' | 'travel'
  filterMonth: '', // '' = all, or 'YYYY-MM'
  filterSearch: '',
  onlyPauschale: false,
  receiptSearch: '',
  pendingReceiptFile: null,
  pendingThumbUrl: null,
  tickInterval: null,
};

// ==================== HELPERS ====================
function $(id) {
  return document.getElementById(id);
}

function uid(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getCurrentMonthIso() {
  return getTodayIso().slice(0, 7);
}

function getLastMonthIso() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatTimeHM(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatWeekdayShort(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('de-DE', { weekday: 'short' });
}

function parseTimeToMinutes(timeStr) {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr)) return null;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

function diffTimeMinutes(startStr, endStr) {
  const s = parseTimeToMinutes(startStr);
  const e = parseTimeToMinutes(endStr);
  if (s === null || e === null) return 0;
  let diff = e - s;
  if (diff < 0) diff += 24 * 60; // Nachtschicht über Mitternacht
  return diff;
}

function formatClockHMS(totalMs) {
  const totalSec = Math.max(0, Math.floor(totalMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatClockMS(totalMs) {
  const totalSec = Math.max(0, Math.floor(totalMs / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatKm(val) {
  const num = Number(val) || 0;
  return `${num.toFixed(1).replace('.', ',')} km`;
}

function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(b / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'all 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

function rememberPlace(...places) {
  let changed = false;
  for (const raw of places) {
    const clean = String(raw || '').trim();
    if (clean && !state.savedPlaces.includes(clean)) {
      state.savedPlaces.push(clean);
      changed = true;
    }
  }
  if (changed) renderPlacesDatalist();
}

function renderPlacesDatalist() {
  const dl = $('placesList');
  dl.innerHTML = state.savedPlaces
    .slice()
    .sort((a, b) => a.localeCompare(b, 'de'))
    .map((p) => `<option value="${escapeHtml(p)}"></option>`)
    .join('');
}

async function persist() {
  try {
    await storage.saveState(state);
  } catch (err) {
    console.error(err);
    showToast('Fehler beim Speichern der Daten.', 'error');
  }
}

// ==================== THEME ====================
function initTheme() {
  const saved = localStorage.getItem('zeittack_theme');
  if (saved === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  $('themeToggle').addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (isDark) {
      document.documentElement.removeAttribute('data-theme');
      localStorage.setItem('zeittack_theme', 'light');
    } else {
      document.documentElement.setAttribute('data-theme', 'dark');
      localStorage.setItem('zeittack_theme', 'dark');
    }
  });
}

// ==================== NAVIGATION ====================
function switchTab(tabName) {
  ui.activeTab = tabName;
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName === 'table') renderTableSection();
  if (tabName === 'receipts') renderReceiptsGrid();
  if (tabName === 'today') renderTodaySection();
}

// ==================== LIVE WORK TIMER ====================
function getActiveSessionElapsedMs() {
  const s = state.activeSession;
  if (!s) return { netMs: 0, pauseMs: 0 };
  const now = Date.now();
  const startMs = new Date(s.startIso).getTime();
  const currentPause = s.paused && s.pauseStartedAt ? Math.max(0, now - s.pauseStartedAt) : 0;
  const totalPause = (s.totalPausedMs || 0) + currentPause;
  const netMs = Math.max(0, now - startMs - totalPause);
  return { netMs, pauseMs: totalPause };
}

function updateWorkTimerUI() {
  const s = state.activeSession;
  const pill = $('workStatusPill');
  const display = $('workTimerDisplay');
  const meta = $('workTimerMeta');
  const idleBox = $('workIdleControls');
  const activeBox = $('workActiveControls');

  if (!s) {
    pill.textContent = 'Bereit';
    pill.className = 'status-pill status-idle';
    display.textContent = '00:00:00';
    meta.textContent = 'Morgens auf „Arbeit starten“ klicken oder Startzeit angeben';
    idleBox.classList.remove('hidden');
    activeBox.classList.add('hidden');
    return;
  }

  idleBox.classList.add('hidden');
  activeBox.classList.remove('hidden');

  const { netMs, pauseMs } = getActiveSessionElapsedMs();
  display.textContent = formatClockHMS(netMs);

  const pauseMin = Math.round(pauseMs / 60000);
  if (s.paused) {
    pill.textContent = 'In Pause';
    pill.className = 'status-pill status-paused';
    meta.textContent = `Gestartet um ${s.startTimeStr} Uhr · Aktuell pausiert (${pauseMin} Min. Pause)`;
    $('btnPauseWork').classList.add('hidden');
    $('btnResumeWork').classList.remove('hidden');
  } else {
    pill.textContent = 'Arbeit läuft';
    pill.className = 'status-pill status-running';
    meta.textContent = `Gestartet um ${s.startTimeStr} Uhr${pauseMin > 0 ? ` · Pause bisher: ${pauseMin} Min.` : ''}`;
    $('btnPauseWork').classList.remove('hidden');
    $('btnResumeWork').classList.add('hidden');
  }

  // Sync active inputs without overwriting focused field
  if (document.activeElement !== $('activeStartTimeEdit')) {
    setTimeInputValue($('activeStartTimeEdit'), s.startTimeStr);
  }
  if (document.activeElement !== $('activeProjectEdit')) {
    $('activeProjectEdit').value = s.project || '';
  }
  if ($('activeAuswaertsEdit')) {
    $('activeAuswaertsEdit').checked = s.isAuswaerts !== false;
  }
  if (document.activeElement !== $('activeWorkNote')) {
    $('activeWorkNote').value = s.note || '';
  }
}

async function startWorkSession(overrideProject = '') {
  const now = new Date();
  const todayIso = getTodayIso();
  const rawCustom = $('startTimeOverride').value.trim();
  const customTime = getTimeInputValue($('startTimeOverride'));
  if (rawCustom && !customTime) {
    showToast('Bitte eine gültige 24-Std.-Uhrzeit eingeben (z. B. 07:30).', 'error');
    $('startTimeOverride').focus();
    return;
  }
  let startDate = now;
  let startTimeStr = formatTimeHM(now);

  if (customTime && /^\d{2}:\d{2}$/.test(customTime)) {
    const [h, m] = customTime.split(':').map(Number);
    startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
    startTimeStr = customTime;
  }

  const project = (overrideProject || $('workSessionProject').value || '').trim();
  const isAuswaerts = $('workSessionAuswaerts') ? $('workSessionAuswaerts').checked : true;
  rememberPlace(project);

  state.activeSession = {
    date: todayIso,
    startIso: startDate.toISOString(),
    startTimeStr,
    paused: false,
    pauseStartedAt: null,
    totalPausedMs: 0,
    project,
    isAuswaerts,
    note: '',
  };

  $('startTimeOverride').value = '';
  await persist();
  updateWorkTimerUI();
  showToast(`Arbeitszeit gestartet ab ${startTimeStr} Uhr`, 'success');
}

async function pauseWorkSession() {
  if (!state.activeSession || state.activeSession.paused) return;
  state.activeSession.paused = true;
  state.activeSession.pauseStartedAt = Date.now();
  await persist();
  updateWorkTimerUI();
  showToast('Pause gestartet');
}

async function resumeWorkSession() {
  if (!state.activeSession || !state.activeSession.paused) return;
  const now = Date.now();
  if (state.activeSession.pauseStartedAt) {
    state.activeSession.totalPausedMs += Math.max(0, now - state.activeSession.pauseStartedAt);
  }
  state.activeSession.paused = false;
  state.activeSession.pauseStartedAt = null;
  await persist();
  updateWorkTimerUI();
  showToast('Arbeit fortgesetzt', 'success');
}

async function stopWorkSession() {
  const s = state.activeSession;
  if (!s) return;

  const now = new Date();
  const { netMs, pauseMs } = getActiveSessionElapsedMs();
  const endTimeStr = formatTimeHM(now);
  const breakMin = Math.round(pauseMs / 60000);
  const netMinutes = Math.max(1, Math.round(netMs / 60000));

  const project = ($('activeProjectEdit').value || s.project || '').trim();
  const isAuswaerts = $('activeAuswaertsEdit') ? $('activeAuswaertsEdit').checked : s.isAuswaerts !== false;
  const note = ($('activeWorkNote').value || s.note || '').trim();
  rememberPlace(project);

  const entry = {
    id: uid('work'),
    date: s.date || getTodayIso(),
    startTime: s.startTimeStr,
    endTime: endTimeStr,
    breakMin,
    netMinutes,
    project,
    isAuswaerts,
    note,
    createdAt: new Date().toISOString(),
  };

  state.workEntries.push(entry);
  state.activeSession = null;
  await persist();
  updateWorkTimerUI();
  renderAll();
  showToast(`Feierabend! ${formatDurationHM(netMinutes)} Arbeitszeit in die Tabelle gespeichert.`, 'success');
}

async function discardWorkSession() {
  if (!state.activeSession) return;
  if (!confirm('Laufende Zeiterfassung wirklich verwerfen?')) return;
  state.activeSession = null;
  await persist();
  updateWorkTimerUI();
  showToast('Laufende Sitzung verworfen');
}

// ==================== LIVE TRIP TRACKER ====================
function updateTripTimerUI() {
  const trip = state.activeTrip;
  const pill = $('tripStatusPill');
  const clock = $('tripTimerDisplay');
  const title = $('liveTripTitle');
  const sub = $('liveTripSubtitle');

  if (!trip) {
    pill.textContent = 'Bereit';
    pill.className = 'status-pill status-idle';
    clock.classList.add('hidden');
    $('btnStartTrip').classList.remove('hidden');
    $('btnFinishTrip').classList.add('hidden');
    $('btnFinishTripAndWork').classList.add('hidden');
    title.textContent = 'Live-Anfahrt tracken';
    sub.textContent = 'Fahrtzeit automatisch beim Losfahren stoppen';
    return;
  }

  const elapsedMs = Math.max(0, Date.now() - new Date(trip.startIso).getTime());
  pill.textContent = 'Unterwegs';
  pill.className = 'status-pill status-running';
  clock.textContent = formatClockMS(elapsedMs);
  clock.classList.remove('hidden');
  $('btnStartTrip').classList.add('hidden');
  $('btnFinishTrip').classList.remove('hidden');
  $('btnFinishTripAndWork').classList.remove('hidden');
  title.textContent = `Fahrt läuft seit ${trip.startTimeStr} Uhr`;
  sub.textContent = 'Bei Ankunft unten Von & Nach prüfen und bestätigen';
}

async function startLiveTrip() {
  const now = new Date();
  const startTimeStr = formatTimeHM(now);
  state.activeTrip = {
    date: getTodayIso(),
    startIso: now.toISOString(),
    startTimeStr,
  };
  setDateInputIso($('travelDate'), state.activeTrip.date);
  setTimeInputValue($('travelStart'), startTimeStr);
  await persist();
  updateTripTimerUI();
  showToast(`Anfahrt gestartet (${startTimeStr} Uhr)`, 'success');
}

async function finishLiveTrip(alsoStartWork = false) {
  const trip = state.activeTrip;
  if (!trip) return;
  const now = new Date();
  const endTimeStr = formatTimeHM(now);
  const elapsedMin = Math.max(1, Math.round((now.getTime() - new Date(trip.startIso).getTime()) / 60000));

  setDateInputIso($('travelDate'), trip.date || getTodayIso());
  setTimeInputValue($('travelStart'), trip.startTimeStr);
  setTimeInputValue($('travelEnd'), endTimeStr);
  $('travelDuration').value = String(elapsedMin);

  state.activeTrip = null;
  await persist();
  updateTripTimerUI();

  const from = $('travelFrom').value.trim();
  const to = $('travelTo').value.trim();

  if (from && to) {
    await saveTravelFromForm(false);
    if (alsoStartWork && !state.activeSession) {
      await startWorkSession(to);
    }
  } else {
    showToast(`Fahrtzeit (${elapsedMin} Min.) übernommen – bitte noch „Von“ & „Nach“ ausfüllen und speichern.`, 'info');
    if (!from) $('travelFrom').focus();
    else $('travelTo').focus();

    if (alsoStartWork && !state.activeSession) {
      await startWorkSession(to || '');
    }
  }
}

// ==================== TRAVEL FORM ====================
function syncTravelDuration(startId, endId, durId) {
  const s = getTimeInputValue($(startId));
  const e = getTimeInputValue($(endId));
  if (s && e) {
    $(durId).value = String(diffTimeMinutes(s, e));
  }
}

async function saveTravelFromForm(roundTrip = false) {
  const from = $('travelFrom').value.trim();
  const to = $('travelTo').value.trim();
  if (!from || !to) {
    showToast('Bitte „Von“ und „Nach“ angeben.', 'error');
    return;
  }

  const date = getDateInputIso($('travelDate')) || getTodayIso();
  const type = $('travelType').value;
  const vehicle = $('travelVehicle').value;
  const startTime = getTimeInputValue($('travelStart'));
  const endTime = getTimeInputValue($('travelEnd'));
  let durationMin = Number($('travelDuration').value) || 0;
  if (!durationMin && startTime && endTime) {
    durationMin = diffTimeMinutes(startTime, endTime);
  }
  const distanceKm = Math.max(0, Number($('travelKm').value) || 0);
  const note = $('travelNote').value.trim();

  rememberPlace(from, to);

  const outbound = {
    id: uid('trip'),
    date,
    from,
    to,
    type,
    vehicle,
    startTime,
    endTime,
    durationMin,
    distanceKm,
    note,
    createdAt: new Date().toISOString(),
  };
  state.travelEntries.push(outbound);

  if (roundTrip) {
    state.travelEntries.push({
      id: uid('trip'),
      date,
      from: to,
      to: from,
      type: 'Rückfahrt',
      vehicle,
      startTime: '',
      endTime: '',
      durationMin,
      distanceKm,
      note: note ? `Rückfahrt (${note})` : 'Rückfahrt',
      createdAt: new Date().toISOString(),
    });
  }

  await persist();
  // Reset time/note fields, keep places convenient or clear
  $('travelStart').value = '';
  $('travelEnd').value = '';
  $('travelDuration').value = '';
  $('travelNote').value = '';
  renderAll();
  showToast(
    roundTrip
      ? `Hin- & Rückfahrt (${from} ⇄ ${to}) gespeichert.`
      : `Weg gespeichert: ${from} → ${to}`,
    'success'
  );
}

// ==================== WORK MANUAL / EDIT MODAL ====================
function updateManualNetPreview() {
  const s = getTimeInputValue($('workStart'));
  const e = getTimeInputValue($('workEnd'));
  const brk = Math.max(0, Number($('workBreak').value) || 0);
  if (!s || !e) {
    $('workNetPreview').textContent = 'Netto-Arbeitszeit: —';
    return;
  }
  const gross = diffTimeMinutes(s, e);
  const net = Math.max(0, gross - brk);
  $('workNetPreview').textContent = `Netto-Arbeitszeit: ${formatDurationHM(net)} (${formatDecimalHours(net)} Std.)`;
}

function openWorkModal(entry = null) {
  $('editWorkId').value = entry ? entry.id : '';
  $('workModalTitle').textContent = entry ? 'Arbeitszeit bearbeiten' : 'Arbeitszeit manuell eintragen';
  setDateInputIso($('workDate'), entry ? entry.date : getTodayIso());
  setTimeInputValue($('workStart'), entry ? entry.startTime : '08:00');
  setTimeInputValue($('workEnd'), entry ? entry.endTime : '16:30');
  $('workBreak').value = entry ? String(entry.breakMin ?? 0) : '30';
  $('workProject').value = entry ? entry.project || '' : '';
  $('workIsAuswaerts').checked = entry ? entry.isAuswaerts !== false : true;
  $('workNote').value = entry ? entry.note || '' : '';
  updateManualNetPreview();
  $('workModal').classList.remove('hidden');
}

function openTravelModal(entry) {
  $('editTravelId').value = entry.id;
  $('editTravelFrom').value = entry.from || '';
  $('editTravelTo').value = entry.to || '';
  setDateInputIso($('editTravelDate'), entry.date || getTodayIso());
  $('editTravelType').value = entry.type || 'Anfahrt';
  $('editTravelVehicle').value = entry.vehicle || 'Firmenwagen';
  setTimeInputValue($('editTravelStart'), entry.startTime || '');
  setTimeInputValue($('editTravelEnd'), entry.endTime || '');
  $('editTravelDuration').value = entry.durationMin ? String(entry.durationMin) : '';
  $('editTravelKm').value = entry.distanceKm ? String(entry.distanceKm) : '';
  $('editTravelNote').value = entry.note || '';
  $('travelModal').classList.remove('hidden');
}

function closeModal(id) {
  $(id).classList.add('hidden');
}

// ==================== RECEIPT UPLOAD & PREVIEW ====================
function setPendingReceiptFile(file) {
  if (!file) return;
  if (file.size > 35 * 1024 * 1024) {
    showToast('Datei ist größer als 35 MB.', 'error');
    return;
  }

  ui.pendingReceiptFile = file;
  if (ui.pendingThumbUrl) {
    URL.revokeObjectURL(ui.pendingThumbUrl);
    ui.pendingThumbUrl = null;
  }

  $('dropzoneEmpty').classList.add('hidden');
  $('dropzoneSelected').classList.remove('hidden');
  $('selectedFileName').textContent = file.name;
  $('selectedFileSize').textContent = formatBytes(file.size);

  const isImg = file.type.startsWith('image/');
  if (isImg) {
    ui.pendingThumbUrl = URL.createObjectURL(file);
    $('selectedFileThumb').src = ui.pendingThumbUrl;
    $('selectedFileThumb').classList.remove('hidden');
    $('selectedFilePdfBadge').classList.add('hidden');
  } else {
    $('selectedFileThumb').classList.add('hidden');
    $('selectedFilePdfBadge').classList.remove('hidden');
    $('selectedFilePdfBadge').textContent = file.name.toLowerCase().endsWith('.pdf') ? 'PDF' : 'DATEI';
  }
}

function clearPendingReceiptFile() {
  ui.pendingReceiptFile = null;
  if (ui.pendingThumbUrl) {
    URL.revokeObjectURL(ui.pendingThumbUrl);
    ui.pendingThumbUrl = null;
  }
  $('receiptFileInput').value = '';
  $('dropzoneEmpty').classList.remove('hidden');
  $('dropzoneSelected').classList.add('hidden');
}

async function handleReceiptSubmit(e) {
  e.preventDefault();
  const file = ui.pendingReceiptFile;
  if (!file) {
    showToast('Bitte zuerst eine Beleg-Datei (PDF oder Foto) auswählen.', 'error');
    return;
  }

  const btn = $('btnSubmitReceipt');
  btn.disabled = true;
  btn.textContent = 'Wird hochgeladen…';

  try {
    const uploaded = await storage.uploadReceiptFile(file);
    const hotel = $('receiptHotel').value.trim();
    const city = $('receiptCity').value.trim();
    rememberPlace(city);

    const receipt = {
      id: uid('rcpt'),
      date: getDateInputIso($('receiptDate')) || getTodayIso(),
      checkOut: getDateInputIso($('receiptCheckOut')) || '',
      includesBreakfast: Boolean($('receiptBreakfast')?.checked),
      hotel,
      city,
      amount: Math.max(0, Number($('receiptAmount').value) || 0),
      note: $('receiptNote').value.trim(),
      fileName: uploaded.fileName,
      storedName: uploaded.storedName,
      mimeType: uploaded.mimeType,
      size: uploaded.size,
      url: uploaded.url,
      uploadedAt: new Date().toISOString(),
    };

    state.receipts.push(receipt);
    await persist();

    $('receiptForm').reset();
    setDateInputIso($('receiptDate'), getTodayIso());
    clearPendingReceiptFile();
    renderAll();
    showToast(`Übernachtungsbeleg „${hotel}“ gespeichert.`, 'success');
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Upload fehlgeschlagen.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '⬆ Übernachtungsbeleg speichern';
  }
}

async function openReceiptPreview(receiptId) {
  const r = state.receipts.find((item) => item.id === receiptId);
  if (!r) return;

  const url = await storage.getReceiptFileUrl(r);
  $('previewTitle').textContent = r.hotel || r.fileName;
  const dateRange = r.checkOut
    ? `${formatGermanDate(r.date)} – ${formatGermanDate(r.checkOut)}`
    : formatGermanDate(r.date);
  const parts = [dateRange, r.city, r.amount ? formatCurrency(r.amount) : '', r.note].filter(Boolean);
  $('previewMeta').textContent = parts.join(' · ');

  const dl = $('previewDownload');
  const body = $('previewBody');
  body.innerHTML = '';

  if (!url) {
    dl.classList.add('hidden');
    body.innerHTML = `<div class="empty-state"><p>Belegdatei konnte nicht geladen werden (eventuell aus einem anderen Speicher-Backup importiert).</p></div>`;
  } else {
    dl.classList.remove('hidden');
    dl.href = url;
    dl.download = r.fileName || 'uebernachtungsbeleg';

    const isPdf = (r.mimeType || '').includes('pdf') || (r.fileName || '').toLowerCase().endsWith('.pdf');
    const isImg = (r.mimeType || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(r.fileName || '');

    if (isImg) {
      const img = document.createElement('img');
      img.src = url;
      img.alt = r.hotel || r.fileName;
      body.appendChild(img);
    } else if (isPdf) {
      const iframe = document.createElement('iframe');
      iframe.src = url;
      iframe.title = r.fileName;
      body.appendChild(iframe);
    } else {
      body.innerHTML = `<div class="empty-state"><p>Vorschau für dieses Dateiformat nicht direkt möglich. Nutze „Herunterladen“.</p></div>`;
    }
  }

  $('previewModal').classList.remove('hidden');
}

async function deleteReceipt(receiptId) {
  const idx = state.receipts.findIndex((r) => r.id === receiptId);
  if (idx === -1) return;
  const r = state.receipts[idx];
  if (!confirm(`Übernachtungsbeleg „${r.hotel || r.fileName}“ wirklich löschen?`)) return;
  await storage.deleteReceiptFile(r);
  state.receipts.splice(idx, 1);
  await persist();
  renderAll();
  showToast('Beleg gelöscht');
}

// ==================== FILTERING & AGGREGATION ====================
function matchesMonth(isoDate) {
  if (!ui.filterMonth) return true;
  return String(isoDate || '').startsWith(ui.filterMonth);
}

function matchesSearchText(fields) {
  const q = ui.filterSearch.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => String(f || '').toLowerCase().includes(q));
}

function getFilteredData() {
  // Gesamter Übernachtungskalender (über Monatsgrenzen hinweg für korrekte Abreise-/Zwischentage)
  const overnightCal = buildOvernightCalendar(state.receipts);

  // Vollständige Einträge pro Tag für korrekte Finanzamts-Abwesenheitsberechnung
  const allWorkByDate = new Map();
  const allTravelByDate = new Map();
  for (const w of state.workEntries) {
    if (!allWorkByDate.has(w.date)) allWorkByDate.set(w.date, []);
    allWorkByDate.get(w.date).push(w);
  }
  for (const t of state.travelEntries) {
    if (!allTravelByDate.has(t.date)) allTravelByDate.set(t.date, []);
    allTravelByDate.get(t.date).push(t);
  }

  const work = state.workEntries
    .filter((w) => matchesMonth(w.date) && matchesSearchText([w.date, formatGermanDate(w.date), w.project, w.note]))
    .sort((a, b) => (b.date + b.startTime).localeCompare(a.date + a.startTime));

  const travel = state.travelEntries
    .filter((t) => matchesMonth(t.date) && matchesSearchText([t.date, formatGermanDate(t.date), t.from, t.to, t.type, t.vehicle, t.note]))
    .sort((a, b) => (b.date + (b.startTime || '')).localeCompare(a.date + (a.startTime || '')));

  const receipts = state.receipts
    .filter((r) => matchesMonth(r.date) && matchesSearchText([r.date, formatGermanDate(r.date), r.hotel, r.city, r.note, r.fileName]))
    .sort((a, b) => b.date.localeCompare(a.date));

  // Combined daily rows
  const byDate = new Map();
  const ensureDay = (date) => {
    if (!byDate.has(date)) {
      byDate.set(date, {
        date,
        workEntries: [],
        travelEntries: [],
        receipts: [],
        totalWorkMin: 0,
        totalBreakMin: 0,
        totalKm: 0,
        totalTravelMin: 0,
        totalReceiptAmount: 0,
        pauschale: null,
      });
    }
    return byDate.get(date);
  };

  for (const w of work) {
    const day = ensureDay(w.date);
    day.workEntries.push(w);
    day.totalWorkMin += Number(w.netMinutes) || 0;
    day.totalBreakMin += Number(w.breakMin) || 0;
  }
  for (const t of travel) {
    const day = ensureDay(t.date);
    day.travelEntries.push(t);
    day.totalKm += Number(t.distanceKm) || 0;
    day.totalTravelMin += Number(t.durationMin) || 0;
  }
  for (const r of receipts) {
    const day = ensureDay(r.date);
    day.receipts.push(r);
    day.totalReceiptAmount += Number(r.amount) || 0;
  }

  // Auch Zwischen- und Abreisetage mehrtägiger Übernachtungen im Zeitraum berücksichtigen
  if (!ui.filterSearch.trim()) {
    for (const d of overnightCal.extraDates) {
      if (matchesMonth(d)) ensureDay(d);
    }
  }

  const pauschaleByDate = new Map();
  for (const [date, row] of byDate.entries()) {
    const evalRes = evaluateDayPauschale(
      date,
      allWorkByDate.get(date) || row.workEntries,
      allTravelByDate.get(date) || row.travelEntries,
      overnightCal
    );
    row.pauschale = evalRes;
    pauschaleByDate.set(date, evalRes);
  }

  let combinedRows = Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
  let filteredWork = work;

  if (ui.onlyPauschale) {
    combinedRows = combinedRows.filter((row) => row.pauschale && row.pauschale.eligible);
    filteredWork = work.filter((w) => {
      const p = pauschaleByDate.get(w.date);
      return p && p.eligible;
    });
  }

  return { work: filteredWork, travel, receipts, combinedRows, pauschaleByDate };
}

function renderPauschaleCellHtml(p) {
  if (!p) return '<span class="muted">—</span>';

  if (p.eligible) {
    const badgeCls = p.category === '28' ? 'pauschale-badge-28' : 'pauschale-badge-14';
    const absenceInfo =
      p.category === '14-eintaegig' && p.absenceMinutes > 0
        ? ` · Abw. ${formatDurationHM(p.absenceMinutes)}`
        : p.absenceMinutes > 0 && p.category !== '28'
        ? ` · Abw. ${formatDurationHM(p.absenceMinutes)}`
        : '';
    const deductionHtml =
      p.breakfastDeduction > 0
        ? `<div class="pauschale-deduction">inkl. −${formatCurrency(p.breakfastDeduction)} Frühstück</div>`
        : '';
    return `
      <span class="pauschale-badge ${badgeCls}" title="${escapeHtml(p.reason)}">✓ ${formatCurrency(p.amount)}</span>
      <div class="pauschale-reason">${escapeHtml(p.shortLabel)}${absenceInfo}</div>
      ${deductionHtml}`;
  }

  const subText = p.onlyBetriebshof
    ? 'Betriebshof / keine Auswärtstätigkeit'
    : p.absenceMinutes > 0
    ? `Abw. ${formatDurationHM(p.absenceMinutes)} (≤ 8:00 Std.)`
    : 'Kein Anspruch';
  return `
    <span class="pauschale-badge pauschale-badge-none">0,00 €</span>
    <div class="pauschale-reason">${subText}</div>`;
}

// ==================== RENDERERS ====================
function renderHeaderBadges() {
  const uniqueDays = new Set([
    ...state.workEntries.map((w) => w.date),
    ...state.travelEntries.map((t) => t.date),
  ]);
  $('navTableCount').textContent = String(uniqueDays.size);
  $('navReceiptCount').textContent = String(state.receipts.length);
}

function updateTodayClockLabel() {
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 11 ? 'Guten Morgen' : hour < 18 ? 'Guten Tag' : 'Guten Abend';
  $('todayGreeting').textContent = greeting;
  const datePart = now.toLocaleDateString('de-DE', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  $('todayDateLabel').textContent = `${datePart} · ${formatTimeHM(now)} Uhr`;
}

function renderMonthFilterOptions() {
  const sel = $('filterMonth');
  if (!sel) return;
  const months = new Set();

  // Letzte 15 Monate + nächster Monat immer verfügbar
  const now = new Date();
  for (let offset = 1; offset >= -14; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    months.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  // Alle Monate aus gespeicherten Daten
  for (const w of state.workEntries) if (w.date) months.add(w.date.slice(0, 7));
  for (const t of state.travelEntries) if (t.date) months.add(t.date.slice(0, 7));
  for (const r of state.receipts) if (r.date) months.add(r.date.slice(0, 7));
  if (ui.filterMonth) months.add(ui.filterMonth);

  const sorted = Array.from(months).sort((a, b) => b.localeCompare(a));
  sel.innerHTML =
    `<option value="">Alle Monate</option>` +
    sorted.map((ym) => `<option value="${ym}">${escapeHtml(formatGermanMonthYear(ym))}</option>`).join('');
  sel.value = ui.filterMonth;
}

function renderTodaySection() {
  updateTodayClockLabel();

  const today = getTodayIso();
  const todayWork = state.workEntries.filter((w) => w.date === today);
  const todayTravel = state.travelEntries.filter((t) => t.date === today);
  const todayReceipts = state.receipts.filter((r) => r.date === today);

  const workMin = todayWork.reduce((sum, w) => sum + (Number(w.netMinutes) || 0), 0);
  const kmSum = todayTravel.reduce((sum, t) => sum + (Number(t.distanceKm) || 0), 0);

  $('todayWorkTotal').textContent = formatDurationHM(workMin);
  $('todayKmTotal').textContent = formatKm(kmSum);

  const list = $('todayEntriesList');
  if (!todayWork.length && !todayTravel.length && !todayReceipts.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">📋</div>
        <p>Heute noch keine abgeschlossenen Einträge.</p>
        <p class="small">Starte oben deine Arbeitszeit oder trage deinen ersten Arbeitsweg ein.</p>
      </div>`;
    return;
  }

  const items = [];
  for (const w of todayWork) {
    items.push(`
      <div class="today-item">
        <div class="today-item-left">
          <div class="today-item-icon icon-work">⏱</div>
          <div>
            <div class="today-item-title">Arbeitszeit: ${escapeHtml(w.startTime)} – ${escapeHtml(w.endTime)} Uhr${w.project ? ` · ${escapeHtml(w.project)}` : ''}</div>
            <div class="today-item-sub">Pause: ${w.breakMin || 0} Min.${w.note ? ` · ${escapeHtml(w.note)}` : ''}</div>
          </div>
        </div>
        <div class="today-item-right">${formatDurationHM(w.netMinutes)}</div>
      </div>`);
  }
  for (const t of todayTravel) {
    items.push(`
      <div class="today-item">
        <div class="today-item-left">
          <div class="today-item-icon icon-travel">🚗</div>
          <div>
            <div class="today-item-title">${escapeHtml(t.from)} → ${escapeHtml(t.to)}</div>
            <div class="today-item-sub">${escapeHtml(t.type)} · ${escapeHtml(t.vehicle || '')}${t.durationMin ? ` · ${t.durationMin} Min.` : ''}</div>
          </div>
        </div>
        <div class="today-item-right">${formatKm(t.distanceKm)}</div>
      </div>`);
  }
  for (const r of todayReceipts) {
    items.push(`
      <div class="today-item" style="cursor:pointer" data-preview-receipt="${escapeHtml(r.id)}">
        <div class="today-item-left">
          <div class="today-item-icon icon-receipt">🏨</div>
          <div>
            <div class="today-item-title">Beleg: ${escapeHtml(r.hotel || r.fileName)}</div>
            <div class="today-item-sub">${escapeHtml(r.city || 'Übernachtungsbeleg')} · Klicken für Vorschau</div>
          </div>
        </div>
        <div class="today-item-right">${r.amount ? formatCurrency(r.amount) : 'PDF/Foto'}</div>
      </div>`);
  }
  list.innerHTML = items.join('');
}

function renderTableSection() {
  const { work, travel, receipts, combinedRows, pauschaleByDate } = getFilteredData();

  // KPIs
  const totalWorkMin = work.reduce((s, w) => s + (Number(w.netMinutes) || 0), 0);
  const workDays = new Set(work.map((w) => w.date)).size;
  const totalKm = travel.reduce((s, t) => s + (Number(t.distanceKm) || 0), 0);
  const totalTravelMin = travel.reduce((s, t) => s + (Number(t.durationMin) || 0), 0);
  const totalReceiptAmount = receipts.reduce((s, r) => s + (Number(r.amount) || 0), 0);

  const eligibleDays = combinedRows.filter((row) => row.pauschale && row.pauschale.eligible);
  const totalPauschale = eligibleDays.reduce((s, row) => s + (Number(row.pauschale.amount) || 0), 0);
  const count28 = eligibleDays.filter((row) => row.pauschale.category === '28').length;
  const count14 = eligibleDays.length - count28;

  $('kpiTotalHours').textContent = formatDurationHM(totalWorkMin);
  $('kpiDecimalHours').textContent = `${formatDecimalHours(totalWorkMin)} Std. · ${workDays} ${workDays === 1 ? 'Arbeitstag' : 'Arbeitstage'}`;
  $('kpiPauschaleSum').textContent = formatCurrency(totalPauschale);
  if (eligibleDays.length === 0) {
    $('kpiPauschaleCount').textContent = '0 Tage mit Anspruch';
  } else {
    const detail = [];
    if (count14 > 0) detail.push(`${count14}× 14 €`);
    if (count28 > 0) detail.push(`${count28}× 28 €`);
    $('kpiPauschaleCount').textContent = `${eligibleDays.length} ${eligibleDays.length === 1 ? 'Tag' : 'Tage'} (${detail.join(', ')})`;
  }
  $('kpiTotalKm').textContent = formatKm(totalKm);
  $('kpiTripCount').textContent = `${travel.length} ${travel.length === 1 ? 'Fahrt' : 'Fahrten'}`;
  $('kpiTotalTravelTime').textContent = formatDurationHM(totalTravelMin);
  $('kpiReceiptSum').textContent = formatCurrency(totalReceiptAmount);
  $('kpiReceiptCount').textContent = `${receipts.length} ${receipts.length === 1 ? 'Beleg' : 'Belege'}`;

  renderMonthFilterOptions();
  $('printPeriodLabel').textContent = ui.filterMonth
    ? `Zeitraum: ${formatGermanMonthYear(ui.filterMonth)}`
    : 'Zeitraum: Alle erfassten Einträge';

  // Highlight quick filter pills
  $('btnFilterThisMonth').classList.toggle('active', ui.filterMonth === getCurrentMonthIso());
  $('btnFilterLastMonth').classList.toggle('active', ui.filterMonth === getLastMonthIso());
  $('btnFilterAllMonths').classList.toggle('active', ui.filterMonth === '');
  $('btnFilterOnlyPauschale').classList.toggle('active', ui.onlyPauschale);

  const container = $('tableContainer');

  if (ui.tableView === 'combined') {
    if (!combinedRows.length) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📊</div><p>Keine Einträge für den gewählten Filter vorhanden.</p></div>`;
      return;
    }

    const bodyRows = combinedRows
      .map((row) => {
        const workHtml = row.workEntries.length
          ? row.workEntries
              .map(
                (w) => `
                <div style="margin-bottom:4px">
                  <strong class="tabular">${escapeHtml(w.startTime)} – ${escapeHtml(w.endTime)} Uhr</strong>
                  <span class="muted small">(Pause ${w.breakMin || 0} Min.)</span>
                  ${w.isAuswaerts === false ? ' <span class="badge-type">Betriebshof</span>' : ''}
                  ${w.project ? `<div class="small muted">${escapeHtml(w.project)}</div>` : ''}
                  ${w.note ? `<div class="small muted">${escapeHtml(w.note)}</div>` : ''}
                </div>`
              )
              .join('')
          : '<span class="muted">—</span>';

        const travelHtml = row.travelEntries.length
          ? row.travelEntries
              .map(
                (t) => `
                <div class="route-chip">
                  <span>${escapeHtml(t.from)}</span>
                  <span class="route-arrow">→</span>
                  <span>${escapeHtml(t.to)}</span>
                  <span class="muted small">(${escapeHtml(t.type)}${t.distanceKm ? ` · ${formatKm(t.distanceKm)}` : ''}${t.durationMin ? ` · ${t.durationMin} Min.` : ''})</span>
                </div>`
              )
              .join('')
          : '<span class="muted">—</span>';

        const receiptHtml = row.receipts.length
          ? row.receipts
              .map(
                (r) => `
                <button type="button" class="receipt-chip" data-preview-receipt="${escapeHtml(r.id)}">
                  🏨 ${escapeHtml(r.hotel || r.fileName)}${r.amount ? ` · ${formatCurrency(r.amount)}` : ''}
                </button>`
              )
              .join('')
          : '<span class="muted">—</span>';

        const p = row.pauschale;
        const rowClass = p && p.eligible ? (p.category === '28' ? 'row-pauschale-28' : 'row-pauschale-14') : '';

        return `
          <tr class="${rowClass}">
            <td style="white-space:nowrap">
              <strong>${formatGermanDate(row.date)}</strong>
              <div class="small muted">${formatWeekdayShort(row.date)}</div>
            </td>
            <td>${workHtml}</td>
            <td class="tabular" style="white-space:nowrap">
              <strong>${row.totalWorkMin ? formatDurationHM(row.totalWorkMin) : '—'}</strong>
              ${row.totalWorkMin ? `<div class="small muted">${formatDecimalHours(row.totalWorkMin)} Std.</div>` : ''}
            </td>
            <td>${travelHtml}</td>
            <td class="tabular" style="white-space:nowrap">
              <strong>${row.totalKm ? formatKm(row.totalKm) : '—'}</strong>
              ${row.totalTravelMin ? `<div class="small muted">${row.totalTravelMin} Min.</div>` : ''}
            </td>
            <td>${renderPauschaleCellHtml(p)}</td>
            <td>${receiptHtml}</td>
          </tr>`;
      })
      .join('');

    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Datum</th>
            <th>Arbeitszeit</th>
            <th>Netto-Std.</th>
            <th>Arbeitswege &amp; Anfahrt (Von → Nach)</th>
            <th>Distanz / Zeit</th>
            <th>Verpflegungspauschale</th>
            <th>Übernachtungsbelege</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
        <tfoot>
          <tr>
            <td colspan="2">Gesamt (${combinedRows.length} ${combinedRows.length === 1 ? 'Tag' : 'Tage'})</td>
            <td>${formatDurationHM(totalWorkMin)}</td>
            <td>${travel.length} ${travel.length === 1 ? 'Fahrt' : 'Fahrten'}</td>
            <td>${formatKm(totalKm)} · ${formatDurationHM(totalTravelMin)}</td>
            <td><strong>${formatCurrency(totalPauschale)}</strong> (${eligibleDays.length} ${eligibleDays.length === 1 ? 'Tag' : 'Tage'})</td>
            <td>${receipts.length} Belege (${formatCurrency(totalReceiptAmount)})</td>
          </tr>
        </tfoot>
      </table>`;
    return;
  }

  if (ui.tableView === 'work') {
    if (!work.length) {
      container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⏱</div><p>Keine Arbeitszeiten für diesen Filter vorhanden.</p></div>`;
      return;
    }

    const rowsHtml = work
      .map((w) => {
        const p = pauschaleByDate.get(w.date);
        const rowClass = p && p.eligible ? (p.category === '28' ? 'row-pauschale-28' : 'row-pauschale-14') : '';
        return `
        <tr class="${rowClass}">
          <td style="white-space:nowrap"><strong>${formatGermanDate(w.date)}</strong> <span class="muted small">${formatWeekdayShort(w.date)}</span></td>
          <td class="tabular" style="white-space:nowrap">${escapeHtml(w.startTime)} – ${escapeHtml(w.endTime)} Uhr</td>
          <td class="tabular">${w.breakMin || 0} Min.</td>
          <td class="tabular"><strong>${formatDurationHM(w.netMinutes)}</strong> <span class="muted small">(${formatDecimalHours(w.netMinutes)})</span></td>
          <td>
            ${escapeHtml(w.project || '—')}
            <div class="small muted">${w.isAuswaerts === false ? 'Betriebshof' : 'Auswärtstätigkeit'}</div>
          </td>
          <td>${renderPauschaleCellHtml(p)}</td>
          <td>${escapeHtml(w.note || '—')}</td>
          <td class="actions-cell">
            <div class="table-actions">
              <button class="mini-action-btn" data-edit-work="${escapeHtml(w.id)}" type="button">Bearbeiten</button>
              <button class="mini-action-btn del" data-delete-work="${escapeHtml(w.id)}" type="button">Löschen</button>
            </div>
          </td>
        </tr>`;
      })
      .join('');

    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Datum</th>
            <th>Zeitraum</th>
            <th>Pause</th>
            <th>Netto-Arbeitszeit</th>
            <th>Einsatzort / Art</th>
            <th>Verpflegungspauschale</th>
            <th>Notiz</th>
            <th class="text-right">Aktionen</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot>
          <tr>
            <td colspan="3">Summe (${work.length} Einträge)</td>
            <td colspan="2">${formatDurationHM(totalWorkMin)} (${formatDecimalHours(totalWorkMin)} Std.)</td>
            <td colspan="3">Verpflegungspauschale: ${formatCurrency(totalPauschale)}</td>
          </tr>
        </tfoot>
      </table>`;
    return;
  }

  // ui.tableView === 'travel'
  if (!travel.length) {
    container.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🚗</div><p>Keine Arbeitswege / Anfahrten für diesen Filter vorhanden.</p></div>`;
    return;
  }

  const rowsHtml = travel
    .map(
      (t) => `
      <tr>
        <td style="white-space:nowrap"><strong>${formatGermanDate(t.date)}</strong> <span class="muted small">${formatWeekdayShort(t.date)}</span></td>
        <td><span class="badge-type">${escapeHtml(t.type)}</span></td>
        <td><strong>${escapeHtml(t.from)}</strong> <span class="route-arrow">→</span> <strong>${escapeHtml(t.to)}</strong></td>
        <td class="tabular" style="white-space:nowrap">
          ${t.startTime || t.endTime ? `${escapeHtml(t.startTime || '—')} – ${escapeHtml(t.endTime || '—')} Uhr` : '—'}
          ${t.durationMin ? `<div class="small muted">${t.durationMin} Min.</div>` : ''}
        </td>
        <td class="tabular"><strong>${formatKm(t.distanceKm)}</strong></td>
        <td>${escapeHtml(t.vehicle || '—')}</td>
        <td>${escapeHtml(t.note || '—')}</td>
        <td class="actions-cell">
          <div class="table-actions">
            <button class="mini-action-btn" data-return-trip="${escapeHtml(t.id)}" type="button" title="Rückfahrt mit getauschtem Von/Nach anlegen">↩ Rückfahrt</button>
            <button class="mini-action-btn" data-edit-travel="${escapeHtml(t.id)}" type="button">Bearbeiten</button>
            <button class="mini-action-btn del" data-delete-travel="${escapeHtml(t.id)}" type="button">Löschen</button>
          </div>
        </td>
      </tr>`
    )
    .join('');

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Datum</th>
          <th>Fahrtart</th>
          <th>Strecke (Von → Nach)</th>
          <th>Zeit / Dauer</th>
          <th>Distanz</th>
          <th>Fahrzeug</th>
          <th>Notiz</th>
          <th class="text-right">Aktionen</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="3">Summe (${travel.length} Fahrten)</td>
          <td>${formatDurationHM(totalTravelMin)}</td>
          <td colspan="4">${formatKm(totalKm)}</td>
        </tr>
      </tfoot>
    </table>`;
}

async function renderReceiptsGrid() {
  const q = ui.receiptSearch.trim().toLowerCase();
  const list = state.receipts
    .filter((r) => {
      if (!q) return true;
      return [r.hotel, r.city, r.date, formatGermanDate(r.date), r.note, r.fileName].some((f) =>
        String(f || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const sum = list.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  $('receiptListSummary').textContent = `${list.length} ${list.length === 1 ? 'Beleg' : 'Belege'} · ${formatCurrency(sum)}`;

  const grid = $('receiptsGrid');
  if (!list.length) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1">
        <div class="empty-state-icon">🏨</div>
        <p>Noch keine Übernachtungsbelege hochgeladen.</p>
        <p class="small">Lade links deine erste Hotelrechnung als PDF oder Foto hoch.</p>
      </div>`;
    return;
  }

  const cards = await Promise.all(
    list.map(async (r) => {
      const url = await storage.getReceiptFileUrl(r);
      const isImg =
        url &&
        ((r.mimeType || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(r.fileName || ''));

      const previewHtml = isImg
        ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(r.hotel || r.fileName)}" loading="lazy" />`
        : `<div class="receipt-pdf-preview"><span style="font-size:2rem">📄</span><span>${(r.fileName || '').toLowerCase().endsWith('.pdf') ? 'PDF-Beleg' : 'Dokument'}</span></div>`;

      const dateLabel = r.checkOut
        ? `${formatGermanDate(r.date)} – ${formatGermanDate(r.checkOut)}`
        : formatGermanDate(r.date);

      return `
        <div class="receipt-card">
          <div class="receipt-thumb-area" data-preview-receipt="${escapeHtml(r.id)}">
            ${previewHtml}
          </div>
          <div class="receipt-card-body">
            <div class="receipt-card-title">${escapeHtml(r.hotel || r.fileName)}</div>
            <div class="small muted">${dateLabel}${r.city ? ` · ${escapeHtml(r.city)}` : ''}</div>
            <div class="receipt-card-amount">${r.amount ? formatCurrency(r.amount) : 'Kein Betrag'}</div>
            ${r.includesBreakfast ? '<div class="pauschale-deduction">☕ Frühstück inkl. (−5,60 € Pauschale)</div>' : ''}
            ${r.note ? `<div class="small muted">${escapeHtml(r.note)}</div>` : ''}
          </div>
          <div class="receipt-card-actions">
            <button class="mini-action-btn flex-1" data-preview-receipt="${escapeHtml(r.id)}" type="button">👁 Ansehen</button>
            <button class="mini-action-btn del" data-delete-receipt="${escapeHtml(r.id)}" type="button">Löschen</button>
          </div>
        </div>`;
    })
  );

  grid.innerHTML = cards.join('');
}

function renderAll() {
  renderHeaderBadges();
  renderPlacesDatalist();
  renderTodaySection();
  if (ui.activeTab === 'table') renderTableSection();
  if (ui.activeTab === 'receipts') renderReceiptsGrid();
}

// ==================== EVENT WIRING ====================
function setupEvents() {
  // Top navigation
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('btnGoToTable').addEventListener('click', () => switchTab('table'));

  // Work timer controls
  $('btnStartWork').addEventListener('click', () => startWorkSession());
  $('btnPauseWork').addEventListener('click', pauseWorkSession);
  $('btnResumeWork').addEventListener('click', resumeWorkSession);
  $('btnStopWork').addEventListener('click', stopWorkSession);
  $('btnDiscardWork').addEventListener('click', discardWorkSession);
  $('btnOpenManualWork').addEventListener('click', () => openWorkModal());
  $('btnAddManualFromTable').addEventListener('click', () => openWorkModal());

  // Inline editing of active session
  $('activeStartTimeEdit').addEventListener('change', async (e) => {
    const val = getTimeInputValue(e.target);
    if (!state.activeSession || !val) return;
    const [h, m] = val.split(':').map(Number);
    const base = new Date(state.activeSession.startIso);
    base.setHours(h, m, 0, 0);
    state.activeSession.startIso = base.toISOString();
    state.activeSession.startTimeStr = val;
    await persist();
    updateWorkTimerUI();
    showToast(`Startzeit auf ${val} Uhr angepasst`);
  });

  $('activeProjectEdit').addEventListener('change', async (e) => {
    if (!state.activeSession) return;
    state.activeSession.project = e.target.value.trim();
    rememberPlace(state.activeSession.project);
    await persist();
  });

  $('activeAuswaertsEdit').addEventListener('change', async (e) => {
    if (!state.activeSession) return;
    state.activeSession.isAuswaerts = e.target.checked;
    await persist();
  });

  $('activeWorkNote').addEventListener('change', async (e) => {
    if (!state.activeSession) return;
    state.activeSession.note = e.target.value.trim();
    await persist();
  });

  // Live Trip controls
  $('btnStartTrip').addEventListener('click', startLiveTrip);
  $('btnFinishTrip').addEventListener('click', () => finishLiveTrip(false));
  $('btnFinishTripAndWork').addEventListener('click', () => finishLiveTrip(true));

  // Route form
  $('btnSwapRoute').addEventListener('click', () => {
    const tmp = $('travelFrom').value;
    $('travelFrom').value = $('travelTo').value;
    $('travelTo').value = tmp;
  });

  $('travelStart').addEventListener('change', () => syncTravelDuration('travelStart', 'travelEnd', 'travelDuration'));
  $('travelEnd').addEventListener('change', () => syncTravelDuration('travelStart', 'travelEnd', 'travelDuration'));
  $('editTravelStart').addEventListener('change', () => syncTravelDuration('editTravelStart', 'editTravelEnd', 'editTravelDuration'));
  $('editTravelEnd').addEventListener('change', () => syncTravelDuration('editTravelStart', 'editTravelEnd', 'editTravelDuration'));

  $('travelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveTravelFromForm(false);
  });

  $('btnSaveRoundTrip').addEventListener('click', async () => {
    await saveTravelFromForm(true);
  });

  // Manual work entry modal
  ['workStart', 'workEnd', 'workBreak'].forEach((id) => {
    $(id).addEventListener('input', updateManualNetPreview);
  });

  $('workEntryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('editWorkId').value;
    const date = getDateInputIso($('workDate'));
    const startTime = getTimeInputValue($('workStart'));
    const endTime = getTimeInputValue($('workEnd'));
    if (!date || !startTime || !endTime) {
      showToast('Bitte deutsches Datum (TT.MM.JJJJ) und 24-Std.-Uhrzeiten (HH:MM) eingeben.', 'error');
      return;
    }
    const breakMin = Math.max(0, Number($('workBreak').value) || 0);
    const gross = diffTimeMinutes(startTime, endTime);
    const netMinutes = Math.max(0, gross - breakMin);
    const project = $('workProject').value.trim();
    const isAuswaerts = $('workIsAuswaerts').checked;
    const note = $('workNote').value.trim();

    rememberPlace(project);

    if (id) {
      const target = state.workEntries.find((w) => w.id === id);
      if (target) {
        Object.assign(target, { date, startTime, endTime, breakMin, netMinutes, project, isAuswaerts, note });
      }
      showToast('Arbeitszeit aktualisiert', 'success');
    } else {
      state.workEntries.push({
        id: uid('work'),
        date,
        startTime,
        endTime,
        breakMin,
        netMinutes,
        project,
        isAuswaerts,
        note,
        createdAt: new Date().toISOString(),
      });
      showToast('Arbeitszeit eingetragen', 'success');
    }

    await persist();
    closeModal('workModal');
    renderAll();
  });

  // Edit travel modal
  $('editTravelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('editTravelId').value;
    const target = state.travelEntries.find((t) => t.id === id);
    if (!target) return;

    const dateIso = getDateInputIso($('editTravelDate'));
    if (!dateIso) {
      showToast('Bitte ein gültiges Datum im Format TT.MM.JJJJ eingeben.', 'error');
      return;
    }

    target.from = $('editTravelFrom').value.trim();
    target.to = $('editTravelTo').value.trim();
    target.date = dateIso;
    target.type = $('editTravelType').value;
    target.vehicle = $('editTravelVehicle').value;
    target.startTime = getTimeInputValue($('editTravelStart'));
    target.endTime = getTimeInputValue($('editTravelEnd'));
    target.durationMin = Math.max(0, Number($('editTravelDuration').value) || 0);
    target.distanceKm = Math.max(0, Number($('editTravelKm').value) || 0);
    target.note = $('editTravelNote').value.trim();

    rememberPlace(target.from, target.to);
    await persist();
    closeModal('travelModal');
    renderAll();
    showToast('Arbeitsweg aktualisiert', 'success');
  });

  // Close modals
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  // Table subtabs & filters
  document.querySelectorAll('.subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.tableView = btn.dataset.tableview;
      document.querySelectorAll('.subtab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderTableSection();
    });
  });

  $('filterMonth').addEventListener('change', (e) => {
    ui.filterMonth = e.target.value;
    renderTableSection();
  });

  $('btnFilterThisMonth').addEventListener('click', () => {
    ui.filterMonth = getCurrentMonthIso();
    $('filterMonth').value = ui.filterMonth;
    renderTableSection();
  });
  $('btnFilterLastMonth').addEventListener('click', () => {
    ui.filterMonth = getLastMonthIso();
    $('filterMonth').value = ui.filterMonth;
    renderTableSection();
  });
  $('btnFilterAllMonths').addEventListener('click', () => {
    ui.filterMonth = '';
    $('filterMonth').value = '';
    renderTableSection();
  });
  $('btnFilterOnlyPauschale').addEventListener('click', () => {
    ui.onlyPauschale = !ui.onlyPauschale;
    renderTableSection();
  });

  $('filterSearch').addEventListener('input', (e) => {
    ui.filterSearch = e.target.value;
    renderTableSection();
  });

  // Exports & Backup
  $('btnExportPdf').addEventListener('click', () => {
    const { combinedRows } = getFilteredData();
    const periodLabel = ui.filterMonth
      ? formatGermanMonthYear(ui.filterMonth)
      : 'Alle erfassten Einträge';
    const fileTag = ui.filterMonth || 'alle';
    try {
      downloadTimesheetPdf(
        {
          combinedRows,
          periodLabel,
          onlyPauschale: ui.onlyPauschale,
          searchQuery: ui.filterSearch.trim(),
        },
        fileTag
      );
      showToast('PDF-Nachweis wurde erstellt und heruntergeladen.', 'success');
    } catch (err) {
      console.error(err);
      showToast('PDF-Erstellung fehlgeschlagen.', 'error');
    }
  });

  $('btnExportCsv').addEventListener('click', () => {
    const { travel, combinedRows } = getFilteredData();
    const label = ui.filterMonth || 'alle';
    if (ui.tableView === 'travel') {
      exportTravelCsv(travel, label);
    } else {
      exportCombinedCsv(combinedRows, label);
    }
    showToast('CSV-Datei für Excel wurde heruntergeladen.', 'success');
  });

  $('btnPrintReport').addEventListener('click', () => {
    window.print();
  });

  $('btnExportJson').addEventListener('click', () => handleFullBackupExport());
  $('btnModalFullBackup').addEventListener('click', () => handleFullBackupExport());

  $('importJsonInput').addEventListener('change', (e) => handleBackupImport(e));
  $('modalImportJsonInput').addEventListener('change', (e) => handleBackupImport(e));

  // Storage safety modal
  $('storageBadge').addEventListener('click', () => openStorageModal());
  $('btnLinkLocalFile').addEventListener('click', async () => {
    try {
      const name = await storage.linkLocalFile(state);
      showToast(`Automatische Sicherung in „${name}“ aktiv!`, 'success');
      updateStorageBadgeUI();
      await openStorageModal();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showToast(err.message || 'Dateiverknüpfung nicht möglich.', 'error');
    }
  });
  $('btnSyncLocalFileNow').addEventListener('click', async () => {
    const ok = await storage.syncToLinkedFile(state, true);
    if (ok) {
      state.lastBackupAt = new Date().toISOString();
      await persist();
      showToast('In lokale Datei gesichert.', 'success');
    } else {
      showToast(storage.lastFileSyncError || 'Sicherung fehlgeschlagen.', 'error');
    }
    await openStorageModal();
  });
  $('btnUnlinkLocalFile').addEventListener('click', async () => {
    await storage.unlinkLocalFile();
    updateStorageBadgeUI();
    await openStorageModal();
    showToast('Dateiverknüpfung getrennt.');
  });

  // Quick receipt upload on Today tab
  const quickZone = $('quickDropZone');
  $('btnQuickBrowse').addEventListener('click', (e) => {
    e.stopPropagation();
    $('quickReceiptFile').click();
  });
  quickZone.addEventListener('click', () => $('quickReceiptFile').click());
  quickZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    quickZone.classList.add('drag-over');
  });
  quickZone.addEventListener('dragleave', () => quickZone.classList.remove('drag-over'));
  quickZone.addEventListener('drop', (e) => {
    e.preventDefault();
    quickZone.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      setPendingReceiptFile(file);
      switchTab('receipts');
      $('receiptHotel').focus();
      showToast('Datei übernommen – bitte noch Hotel & Betrag ergänzen und speichern.');
    }
  });
  $('quickReceiptFile').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) {
      setPendingReceiptFile(file);
      switchTab('receipts');
      $('receiptHotel').focus();
      e.target.value = '';
    }
  });

  // Main receipt dropzone
  const mainZone = $('receiptDropZone');
  $('btnBrowseReceipt').addEventListener('click', (e) => {
    e.stopPropagation();
    $('receiptFileInput').click();
  });
  mainZone.addEventListener('click', (e) => {
    if (e.target.closest('#btnClearReceiptFile')) return;
    $('receiptFileInput').click();
  });
  mainZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    mainZone.classList.add('drag-over');
  });
  mainZone.addEventListener('dragleave', () => mainZone.classList.remove('drag-over'));
  mainZone.addEventListener('drop', (e) => {
    e.preventDefault();
    mainZone.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) setPendingReceiptFile(file);
  });
  $('receiptFileInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) setPendingReceiptFile(file);
  });
  $('btnClearReceiptFile').addEventListener('click', (e) => {
    e.stopPropagation();
    clearPendingReceiptFile();
  });
  $('receiptForm').addEventListener('submit', handleReceiptSubmit);
  $('receiptSearch').addEventListener('input', (e) => {
    ui.receiptSearch = e.target.value;
    renderReceiptsGrid();
  });

  // Delegated click actions (table rows, preview buttons, delete buttons)
  document.addEventListener('click', async (e) => {
    const previewBtn = e.target.closest('[data-preview-receipt]');
    if (previewBtn) {
      await openReceiptPreview(previewBtn.dataset.previewReceipt);
      return;
    }

    const delReceiptBtn = e.target.closest('[data-delete-receipt]');
    if (delReceiptBtn) {
      await deleteReceipt(delReceiptBtn.dataset.deleteReceipt);
      return;
    }

    const editWorkBtn = e.target.closest('[data-edit-work]');
    if (editWorkBtn) {
      const entry = state.workEntries.find((w) => w.id === editWorkBtn.dataset.editWork);
      if (entry) openWorkModal(entry);
      return;
    }

    const delWorkBtn = e.target.closest('[data-delete-work]');
    if (delWorkBtn) {
      const id = delWorkBtn.dataset.deleteWork;
      if (!confirm('Diesen Arbeitszeiteintrag wirklich löschen?')) return;
      state.workEntries = state.workEntries.filter((w) => w.id !== id);
      await persist();
      renderAll();
      showToast('Arbeitszeit gelöscht');
      return;
    }

    const editTravelBtn = e.target.closest('[data-edit-travel]');
    if (editTravelBtn) {
      const entry = state.travelEntries.find((t) => t.id === editTravelBtn.dataset.editTravel);
      if (entry) openTravelModal(entry);
      return;
    }

    const delTravelBtn = e.target.closest('[data-delete-travel]');
    if (delTravelBtn) {
      const id = delTravelBtn.dataset.deleteTravel;
      if (!confirm('Diesen Arbeitsweg wirklich löschen?')) return;
      state.travelEntries = state.travelEntries.filter((t) => t.id !== id);
      await persist();
      renderAll();
      showToast('Arbeitsweg gelöscht');
      return;
    }

    const returnTripBtn = e.target.closest('[data-return-trip]');
    if (returnTripBtn) {
      const orig = state.travelEntries.find((t) => t.id === returnTripBtn.dataset.returnTrip);
      if (!orig) return;
      state.travelEntries.push({
        id: uid('trip'),
        date: orig.date,
        from: orig.to,
        to: orig.from,
        type: 'Rückfahrt',
        vehicle: orig.vehicle,
        startTime: '',
        endTime: '',
        durationMin: orig.durationMin,
        distanceKm: orig.distanceKm,
        note: `Rückfahrt zu ${orig.from}`,
        createdAt: new Date().toISOString(),
      });
      await persist();
      renderAll();
      showToast(`Rückfahrt (${orig.to} → ${orig.from}) angelegt.`, 'success');
    }
  });
}

// ==================== PWA / OFFLINE REGISTRATION ====================
function initPwa() {
  // Service Worker nur unter http/https registrieren (nicht bei file://)
  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  let deferredPrompt = null;
  const installBtn = $('btnInstallPwa');
  if (!installBtn) return;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBtn.classList.remove('hidden');
  });

  installBtn.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    deferredPrompt = null;
    installBtn.classList.add('hidden');
    if (outcome === 'accepted') {
      showToast('ZeitTrack wurde als Offline-App installiert!', 'success');
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installBtn.classList.add('hidden');
  });
}

// ==================== SPEICHERSCHUTZ & VOLL-BACKUP ====================
function updateStorageBadgeUI() {
  const badge = $('storageBadge');
  if (!badge) return;
  if (storage.mode === 'server') {
    badge.textContent = '● Lokal (Festplatte)';
    badge.title = 'Daten & Belege werden dauerhaft lokal im Ordner data/ gespeichert.';
  } else if (storage.linkedFileName) {
    badge.textContent = `● Datei-Sync aktiv`;
    badge.title = `Automatisch verknüpft mit ${storage.linkedFileName} (klicken für Details)`;
  } else if (storage.isPersisted) {
    badge.textContent = '● Geschützt (Offline)';
    badge.title = 'IndexedDB mit Browser-Schutz aktiv (keine Cookies). Klicken für Backup & Dateisicherung.';
  } else {
    badge.textContent = '● Offline · Backup';
    badge.title = 'Klicken für Speicherschutz & Voll-Backup inkl. Belege.';
  }
}

async function openStorageModal() {
  await storage.requestPersistentStorage();
  updateStorageBadgeUI();

  $('stInfoTech').textContent =
    storage.mode === 'server'
      ? 'Lokale Festplatte (data/)'
      : 'IndexedDB (keine Cookies)';

  $('stInfoPersist').textContent =
    storage.mode === 'server'
      ? '✓ Auf Festplatte'
      : storage.isPersisted
      ? '✓ Aktiv (vor Auto-Löschung geschützt)'
      : '⚠ Standard (Backup empfohlen)';

  if (storage.storageEstimate && Number.isFinite(storage.storageEstimate.usage)) {
    const used = formatBytes(storage.storageEstimate.usage);
    const quota = storage.storageEstimate.quota ? formatBytes(storage.storageEstimate.quota) : '—';
    $('stInfoUsage').textContent = `${used} von ${quota}`;
  } else {
    $('stInfoUsage').textContent = '—';
  }

  if (state.lastBackupAt) {
    const d = new Date(state.lastBackupAt);
    $('stInfoLastBackup').textContent = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()} · ${formatTimeHM(d)} Uhr`;
  } else {
    $('stInfoLastBackup').textContent = 'Noch kein Backup';
  }

  const card = $('localFileSyncCard');
  const statusEl = $('localFileSyncStatus');
  if (!storage.supportsFileSync()) {
    card.classList.remove('hidden');
    statusEl.textContent =
      'Dieser Browser (z. B. Handy-Browser oder Firefox) erlaubt kein direktes automatisches Überschreiben lokaler Dateien. Nutze unten das „Voll-Backup speichern“ — das enthält alle Zeiten, Wege und Belege.';
    $('btnLinkLocalFile').classList.add('hidden');
    $('btnSyncLocalFileNow').classList.add('hidden');
    $('btnUnlinkLocalFile').classList.add('hidden');
  } else if (storage.linkedFileName) {
    const syncInfo = storage.lastFileSyncError
      ? `Hinweis: ${storage.lastFileSyncError}`
      : storage.lastFileSyncAt
      ? `Zuletzt gesichert: ${formatTimeHM(new Date(storage.lastFileSyncAt))} Uhr`
      : 'Bei jeder Änderung wird automatisch gesichert.';
    statusEl.textContent = `Verknüpft mit: ${storage.linkedFileName} · ${syncInfo}`;
    $('btnLinkLocalFile').textContent = 'Andere Datei wählen';
    $('btnLinkLocalFile').classList.remove('hidden');
    $('btnSyncLocalFileNow').classList.remove('hidden');
    $('btnUnlinkLocalFile').classList.remove('hidden');
  } else {
    statusEl.textContent =
      'Verknüpfe eine echte JSON-Datei (z. B. in „Dokumente“). Jede Änderung wird automatisch dort gespeichert — selbst wenn du alle Cookies & Browserdaten löschst.';
    $('btnLinkLocalFile').textContent = '💾 Lokale Datei verknüpfen';
    $('btnLinkLocalFile').classList.remove('hidden');
    $('btnSyncLocalFileNow').classList.add('hidden');
    $('btnUnlinkLocalFile').classList.add('hidden');
  }

  $('storageModal').classList.remove('hidden');
}

async function handleFullBackupExport() {
  try {
    showToast('Erstelle Voll-Backup inkl. aller Belege…');
    const snapshot = await storage.buildFullBackupSnapshot(state);
    exportJsonBackup(snapshot);
    state.lastBackupAt = new Date().toISOString();
    await persist();
    const countFiles = Object.keys(snapshot.receiptFiles || {}).length;
    showToast(
      countFiles > 0
        ? `Voll-Backup gespeichert (inkl. ${countFiles} Beleg-Datei${countFiles === 1 ? '' : 'en'}).`
        : 'Voll-Backup erfolgreich gespeichert.',
      'success'
    );
    if (!$('storageModal').classList.contains('hidden')) {
      await openStorageModal();
    }
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Backup fehlgeschlagen.', 'error');
  }
}

async function handleBackupImport(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed.workEntries) || !Array.isArray(parsed.travelEntries)) {
      throw new Error('Ungültige Backup-Datei.');
    }
    if (!confirm('Vorhandene Einträge mit dem Backup überschreiben?')) return;
    state.workEntries = parsed.workEntries;
    state.travelEntries = parsed.travelEntries;
    const rawReceipts = Array.isArray(parsed.receipts) ? parsed.receipts : [];
    state.receipts = parsed.receiptFiles
      ? await storage.restoreReceiptFiles(rawReceipts, parsed.receiptFiles)
      : rawReceipts;
    state.savedPlaces = Array.isArray(parsed.savedPlaces) ? parsed.savedPlaces : ['Zuhause', 'Betriebshof'];
    state.activeSession = parsed.activeSession || null;
    state.activeTrip = parsed.activeTrip || null;
    await persist();
    updateWorkTimerUI();
    updateTripTimerUI();
    renderAll();
    const restoredCount = parsed.receiptFiles ? Object.keys(parsed.receiptFiles).length : 0;
    showToast(
      restoredCount > 0
        ? `Backup wiederhergestellt (inkl. ${restoredCount} Beleg-Datei${restoredCount === 1 ? '' : 'en'}).`
        : 'Backup erfolgreich importiert.',
      'success'
    );
    if (!$('storageModal').classList.contains('hidden')) {
      await openStorageModal();
    }
  } catch (err) {
    showToast(err.message || 'Import fehlgeschlagen.', 'error');
  } finally {
    e.target.value = '';
  }
}

// ==================== BOOTSTRAP ====================
async function init() {
  initTheme();
  initPwa();
  enhanceGermanDateTimeInputs();
  const today = getTodayIso();
  setDateInputIso($('travelDate'), today);
  setDateInputIso($('receiptDate'), today);

  await storage.init();
  updateStorageBadgeUI();

  const loaded = await storage.loadState();
  Object.assign(state, loaded);

  setupEvents();
  renderMonthFilterOptions();
  updateWorkTimerUI();
  updateTripTimerUI();
  renderAll();

  // Live clock tick every second
  ui.tickInterval = setInterval(() => {
    if (state.activeSession) updateWorkTimerUI();
    if (state.activeTrip) updateTripTimerUI();
    updateTodayClockLabel();
  }, 1000);
}

init();
