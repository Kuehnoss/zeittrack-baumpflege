/**
 * Deutsches Zeit- & Datumslayout (unabhängig von der Browser-/OS-Sprache):
 * - 24-Stunden-Zeitformat (HH:MM Uhr, 00:00 – 23:59) mit eigenem 24h-Auswahl-Popover
 * - Deutsches Datumsformat (TT.MM.JJJJ) mit deutschem Kalender (Wochenstart Montag: Mo–So)
 * - Deutsche Monatsnamen (Januar – Dezember)
 */

export const DE_MONTHS = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

export const DE_WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

export function isoToGermanDate(iso) {
  if (!iso) return '';
  const m = String(iso).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function germanDateToIso(input) {
  const s = String(input || '').trim();
  if (!s) return '';

  // Already ISO YYYY-MM-DD
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const mo = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidYMD(y, mo, d)) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }

  // German DD.MM.YYYY or D.M.YY
  const deMatch = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
  if (deMatch) {
    const d = Number(deMatch[1]);
    const mo = Number(deMatch[2]);
    let y = Number(deMatch[3]);
    if (deMatch[3].length === 2) y += 2000;
    if (isValidYMD(y, mo, d)) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }

  // Compact DDMMYYYY
  const compact = s.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (compact) {
    const d = Number(compact[1]);
    const mo = Number(compact[2]);
    const y = Number(compact[3]);
    if (isValidYMD(y, mo, d)) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return '';
}

function isValidYMD(y, m, d) {
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function normalizeGermanTime(input) {
  const s = String(input || '').trim().replace(/\s*uhr$/i, '');
  if (!s) return '';

  // HH:MM or H:MM or HH.MM
  const sep = s.match(/^(\d{1,2})[:.,](\d{1,2})$/);
  if (sep) {
    const h = Number(sep[1]);
    const m = Number(sep[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    return '';
  }

  // 4 digits HHMM (e.g. 0730 -> 07:30) or 3 digits HMM (e.g. 730 -> 07:30)
  const digits = s.replace(/\D/g, '');
  if (digits.length === 4) {
    const h = Number(digits.slice(0, 2));
    const m = Number(digits.slice(2, 4));
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  } else if (digits.length === 3) {
    const h = Number(digits.slice(0, 1));
    const m = Number(digits.slice(1, 3));
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  } else if (digits.length === 1 || digits.length === 2) {
    const h = Number(digits);
    if (h >= 0 && h <= 23) {
      return `${String(h).padStart(2, '0')}:00`;
    }
  }

  return '';
}

export function formatGermanMonthYear(ym) {
  if (!ym) return 'Alle Monate';
  const m = String(ym).match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  return `${DE_MONTHS[idx] || m[2]} ${m[1]}`;
}

export function getDateInputIso(el) {
  if (!el) return '';
  return germanDateToIso(el.value);
}

export function setDateInputIso(el, iso) {
  if (!el) return;
  el.value = iso ? isoToGermanDate(iso) : '';
}

export function getTimeInputValue(el) {
  if (!el) return '';
  return normalizeGermanTime(el.value);
}

export function setTimeInputValue(el, hhmm) {
  if (!el) return;
  el.value = hhmm ? normalizeGermanTime(hhmm) : '';
}

// ==================== SHARED POPOVER MANAGER ====================
let activePopover = null;

function closeActivePopover() {
  if (activePopover) {
    activePopover.remove();
    activePopover = null;
  }
}

document.addEventListener('mousedown', (e) => {
  if (activePopover && !activePopover.contains(e.target) && !e.target.closest('.de-picker-trigger')) {
    closeActivePopover();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeActivePopover();
});

function positionPopover(popover, anchor) {
  document.body.appendChild(popover);
  const rect = anchor.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();

  let top = rect.bottom + 6;
  let left = rect.left;

  if (left + popRect.width > window.innerWidth - 12) {
    left = Math.max(12, window.innerWidth - popRect.width - 12);
  }
  if (top + popRect.height > window.innerHeight - 12) {
    top = Math.max(12, rect.top - popRect.height - 6);
  }

  popover.style.top = `${top}px`;
  popover.style.left = `${left}px`;
}

// ==================== GERMAN 24H TIME PICKER ====================
function openTimePopover(input, anchor) {
  closeActivePopover();

  const current = normalizeGermanTime(input.value);
  const now = new Date();
  let selH = current ? Number(current.slice(0, 2)) : now.getHours();
  let selM = current ? Number(current.slice(3, 5)) : Math.floor(now.getMinutes() / 5) * 5;

  const pop = document.createElement('div');
  pop.className = 'de-popover de-time-popover';

  function applySelection(h, m, closeAfter = false) {
    selH = h;
    selM = m;
    input.value = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (closeAfter) {
      closeActivePopover();
    } else {
      render();
    }
  }

  function render() {
    const hoursHtml = Array.from({ length: 24 }, (_, h) => {
      const label = String(h).padStart(2, '0');
      return `<button type="button" class="de-time-cell ${h === selH ? 'selected' : ''}" data-h="${h}">${label}</button>`;
    }).join('');

    const mins = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
    const minsHtml = mins
      .map((m) => {
        const label = String(m).padStart(2, '0');
        return `<button type="button" class="de-time-cell ${m === selM ? 'selected' : ''}" data-m="${m}">${label}</button>`;
      })
      .join('');

    pop.innerHTML = `
      <div class="de-popover-head">
        <strong>${String(selH).padStart(2, '0')}:${String(selM).padStart(2, '0')} Uhr</strong>
        <span class="muted small">24-Std.-Format</span>
      </div>
      <div class="de-time-columns">
        <div>
          <div class="de-time-col-label">Stunde</div>
          <div class="de-time-grid hours">${hoursHtml}</div>
        </div>
        <div>
          <div class="de-time-col-label">Minute</div>
          <div class="de-time-grid mins">${minsHtml}</div>
        </div>
      </div>
      <div class="de-popover-foot">
        <button type="button" class="btn btn-secondary btn-sm" data-action="now">Jetzt</button>
        ${!input.required ? '<button type="button" class="btn btn-secondary btn-sm" data-action="clear">Leeren</button>' : ''}
        <button type="button" class="btn btn-primary btn-sm" data-action="done">Übernehmen</button>
      </div>
    `;

    pop.querySelectorAll('[data-h]').forEach((btn) => {
      btn.addEventListener('click', () => applySelection(Number(btn.dataset.h), selM, false));
    });
    pop.querySelectorAll('[data-m]').forEach((btn) => {
      btn.addEventListener('click', () => applySelection(selH, Number(btn.dataset.m), true));
    });
    pop.querySelector('[data-action="now"]')?.addEventListener('click', () => {
      const n = new Date();
      applySelection(n.getHours(), n.getMinutes(), true);
    });
    pop.querySelector('[data-action="clear"]')?.addEventListener('click', () => {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      closeActivePopover();
    });
    pop.querySelector('[data-action="done"]')?.addEventListener('click', () => {
      applySelection(selH, selM, true);
    });
  }

  render();
  activePopover = pop;
  positionPopover(pop, anchor);
}

// ==================== GERMAN CALENDAR PICKER (MO–SO) ====================
function openDatePopover(input, anchor) {
  closeActivePopover();

  const currentIso = germanDateToIso(input.value);
  const now = new Date();
  let viewYear = currentIso ? Number(currentIso.slice(0, 4)) : now.getFullYear();
  let viewMonth = currentIso ? Number(currentIso.slice(5, 7)) - 1 : now.getMonth();

  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const pop = document.createElement('div');
  pop.className = 'de-popover de-date-popover';

  function selectIso(iso) {
    input.value = iso ? isoToGermanDate(iso) : '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    closeActivePopover();
  }

  function render() {
    const firstDay = new Date(viewYear, viewMonth, 1);
    // Monday = 0 ... Sunday = 6
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

    const weekdayHeaders = DE_WEEKDAYS_SHORT.map((w) => `<div class="de-cal-wd">${w}</div>`).join('');

    const cells = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push('<div class="de-cal-empty"></div>');
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const cls = [
        'de-cal-day',
        iso === currentIso ? 'selected' : '',
        iso === todayIso ? 'today' : '',
      ]
        .filter(Boolean)
        .join(' ');
      cells.push(`<button type="button" class="${cls}" data-iso="${iso}">${d}</button>`);
    }

    pop.innerHTML = `
      <div class="de-cal-head">
        <button type="button" class="de-cal-nav" data-nav="-1" aria-label="Vorheriger Monat">‹</button>
        <strong>${DE_MONTHS[viewMonth]} ${viewYear}</strong>
        <button type="button" class="de-cal-nav" data-nav="1" aria-label="Nächster Monat">›</button>
      </div>
      <div class="de-cal-grid">
        ${weekdayHeaders}
        ${cells.join('')}
      </div>
      <div class="de-popover-foot">
        <button type="button" class="btn btn-secondary btn-sm" data-action="today">Heute</button>
        ${!input.required ? '<button type="button" class="btn btn-secondary btn-sm" data-action="clear">Leeren</button>' : ''}
      </div>
    `;

    pop.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.nav);
        viewMonth += delta;
        if (viewMonth < 0) {
          viewMonth = 11;
          viewYear -= 1;
        } else if (viewMonth > 11) {
          viewMonth = 0;
          viewYear += 1;
        }
        render();
      });
    });

    pop.querySelectorAll('[data-iso]').forEach((btn) => {
      btn.addEventListener('click', () => selectIso(btn.dataset.iso));
    });
    pop.querySelector('[data-action="today"]')?.addEventListener('click', () => selectIso(todayIso));
    pop.querySelector('[data-action="clear"]')?.addEventListener('click', () => selectIso(''));
  }

  render();
  activePopover = pop;
  positionPopover(pop, anchor);
}

// ==================== INITIALIZE ALL GERMAN INPUTS ====================
export function enhanceGermanDateTimeInputs() {
  // 24h German time inputs
  document.querySelectorAll('input[data-de-time]').forEach((input) => {
    if (input.dataset.enhanced) return;
    input.dataset.enhanced = '1';
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.placeholder = input.placeholder || 'HH:MM';
    input.maxLength = 5;

    const wrap = document.createElement('div');
    wrap.className = 'de-input-wrap de-time-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const suffix = document.createElement('span');
    suffix.className = 'de-time-suffix';
    suffix.textContent = 'Uhr';
    wrap.appendChild(suffix);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'de-picker-trigger';
    btn.title = 'Uhrzeit auswählen (24-Stunden-Format)';
    btn.setAttribute('aria-label', 'Uhrzeit auswählen');
    btn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';
    wrap.appendChild(btn);

    btn.addEventListener('click', () => openTimePopover(input, wrap));

    input.addEventListener('blur', () => {
      const raw = input.value.trim();
      if (!raw) return;
      const norm = normalizeGermanTime(raw);
      if (norm) {
        input.value = norm;
        input.setCustomValidity('');
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        input.setCustomValidity('Bitte Uhrzeit im 24-Std.-Format eingeben (z. B. 07:30 oder 16:45).');
      }
    });

    input.addEventListener('input', () => {
      input.setCustomValidity('');
      // Auto-insert colon after 2 digits when typing
      const v = input.value;
      if (/^\d{4}$/.test(v)) {
        const norm = normalizeGermanTime(v);
        if (norm) input.value = norm;
      }
    });
  });

  // German DD.MM.YYYY date inputs
  document.querySelectorAll('input[data-de-date]').forEach((input) => {
    if (input.dataset.enhanced) return;
    input.dataset.enhanced = '1';
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.placeholder = input.placeholder || 'TT.MM.JJJJ';
    input.maxLength = 10;

    const wrap = document.createElement('div');
    wrap.className = 'de-input-wrap de-date-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'de-picker-trigger';
    btn.title = 'Datum im Kalender wählen';
    btn.setAttribute('aria-label', 'Datum im Kalender wählen');
    btn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
    wrap.appendChild(btn);

    btn.addEventListener('click', () => openDatePopover(input, wrap));

    input.addEventListener('blur', () => {
      const raw = input.value.trim();
      if (!raw) return;
      const iso = germanDateToIso(raw);
      if (iso) {
        input.value = isoToGermanDate(iso);
        input.setCustomValidity('');
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        input.setCustomValidity('Bitte deutsches Datum eingeben (TT.MM.JJJJ, z. B. 27.12.2026).');
      }
    });

    input.addEventListener('input', () => {
      input.setCustomValidity('');
    });
  });
}
