// renderer.js — логика интерфейса для Telegram Mini App
// С нормализацией данных при загрузке

// ============ Данные ============
let filters = [];
let history = [];
let editId = null;
let replaceTarget = null;
let notifSettings = { telegram: { enabled: true, token: '', chatId: '' }, reminders: [] };
let columnVisibility = {
    name: true, installDate: true, days: true, dueDate: true,
    daysLeft: true, status: true, note: true
};

const COLUMNS = [
    { key: 'name', label: 'Название', always: true },
    { key: 'installDate', label: 'Дата установки' },
    { key: 'days', label: 'Срок (дней)' },
    { key: 'dueDate', label: 'Дата замены' },
    { key: 'daysLeft', label: 'Осталось дней' },
    { key: 'status', label: 'Статус' },
    { key: 'note', label: 'Примечание' }
];

const DEFAULT_FILTERS = [
    { name: 'Магистральный ХВС', category: 'Магистральный ХВС', installDate: today(), days: 180, note: '' },
    { name: 'Магистральный ГВС', category: 'Магистральный ГВС', installDate: today(), days: 180, note: '' },
    { name: 'Аквафор — KP5',  category: 'Аквафор — KP5',  installDate: today(), days: 180, note: '' },
    { name: 'Аквафор — K2',   category: 'Аквафор — K2',   installDate: today(), days: 180, note: '' },
    { name: 'Аквафор — K7M',  category: 'Аквафор — K7M',  installDate: today(), days: 180, note: '' },
    { name: 'Аквафор — K050', category: 'Аквафор — K050', installDate: today(), days: 180, note: '' }
];

// ============ Утилиты ============
function $(id) { return document.getElementById(id); }
function today() { return new Date().toISOString().slice(0, 10); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function formatDate(d) { return d.toLocaleDateString('ru-RU'); }

// Нормализация данных (очистка пробелов из ключей и значений)
function normalizeObject(obj) {
    if (obj === null || obj === undefined) return obj;
    if (typeof obj === 'string') return obj.trim();
    if (Array.isArray(obj)) return obj.map(normalizeObject);
    if (typeof obj === 'object') {
        const normalized = {};
        for (const [key, value] of Object.entries(obj)) {
            const cleanKey = key.trim();
            normalized[cleanKey] = normalizeObject(value);
        }
        return normalized;
    }
    return obj;
}

// ============ Видимость колонок ============
function applyColumnVisibility() {
    document.querySelectorAll('#filters-table [data-col]').forEach(el => {
        const col = el.dataset.col;
        if (col === 'name' || col === 'actions') {
            el.classList.remove('hidden-col');
            return;
        }
        if (columnVisibility[col] === false) {
            el.classList.add('hidden-col');
        } else {
            el.classList.remove('hidden-col');
        }
    });
}

async function loadColumnVisibility() {
    const res = await window.api.getColumnVisibility();
    columnVisibility = { ...columnVisibility, ...normalizeObject(res) };
}

async function saveColumnVisibility() {
    await window.api.saveColumnVisibility(columnVisibility);
}

function renderColumnsList() {
    const list = $('columns-list');
    if (!list) return;
    list.innerHTML = '';
    for (const col of COLUMNS) {
        const checked = col.always ? true : (columnVisibility[col.key] !== false);
        const item = document.createElement('label');
        item.className = 'column-item' + (col.always ? ' locked' : '');
        item.innerHTML = `
      <input type="checkbox" data-col-key="${col.key}" ${checked ? 'checked' : ''} ${col.always ? 'disabled' : ''}>
      <span>${col.label}${col.always ? ' <small>(всегда)</small>' : ''}</span>
    `;
        list.appendChild(item);
    }
}

// ============ Сортировка ============
const sortState = {
    filters: { field: 'daysLeft', dir: 1 },
    history: { field: 'date', dir: -1 }
};

function sortArray(arr, field, dir, computeFn) {
    return [...arr].sort((a, b) => {
        let valA = a[field], valB = b[field];
        if (computeFn) {
            const sa = computeFn(a), sb = computeFn(b);
            if (field === 'status') {
                const o = { danger: 0, warn: 1, ok: 2 };
                valA = o[sa.status]; valB = o[sb.status];
            } else if (field === 'daysLeft') {
                valA = sa.daysLeft; valB = sb.daysLeft;
            } else if (field === 'dueDate') {
                valA = sa.dueDate.getTime(); valB = sb.dueDate.getTime();
            }
        } else if (field === 'date' || field === 'installDate' || field === 'prevInstallDate') {
            valA = parseDate(a[field]).getTime();
            valB = parseDate(b[field]).getTime();
        } else if (typeof valA === 'string') {
            valA = (valA || '').toLowerCase();
            valB = (valB || '').toLowerCase();
        }
        if (valA < valB) return -1 * dir;
        if (valA > valB) return 1 * dir;
        return 0;
    });
}

function updateSortIndicators(which) {
    const tableId = which === 'filters' ? 'filters-table' : 'history-table';
    const table = $(tableId);
    if (!table) return;
    const state = sortState[which];
    table.querySelectorAll('th.sortable').forEach(th => {
        const ind = th.querySelector('.sort-ind');
        th.classList.remove('sort-asc', 'sort-desc');
        if (ind) ind.textContent = '';
        if (th.dataset.sort === state.field) {
            th.classList.add(state.dir === 1 ? 'sort-asc' : 'sort-desc');
            if (ind) ind.textContent = state.dir === 1 ? ' ▲' : ' ▼';
        }
    });
}

function setupSortHandlers(which, tableId) {
    const table = $(tableId);
    if (!table) return;
    table.querySelectorAll('th.sortable').forEach(th => {
        th.addEventListener('click', () => {
            const field = th.dataset.sort;
            const state = sortState[which];
            if (state.field === field) state.dir = -state.dir;
            else { state.field = field; state.dir = 1; }
            if (which === 'filters') render(); else renderHistory();
        });
    });
}

// ============ Сохранение / загрузка ============
async function autoSave() {
    await window.api.autosave(JSON.stringify({ filters }, null, 2));
}

async function autoLoad() {
    const res = await window.api.autoload();
    if (res.success) {
        try {
            const raw = JSON.parse(res.content);
            const data = normalizeObject(raw);
            filters = (data.filters || []).map(f => ({
                id: f.id || uid(),
                note: (f.note || '').trim(),
                name: (f.name || '').trim(),
                category: (f.category || '').trim(),
                installDate: (f.installDate || '').trim(),
                days: Number(f.days) || 180,
                ...f
            }));
            return true;
        } catch (e) { console.error('Ошибка автозагрузки', e); }
    }
    return false;
}

// ============ Рендер таблицы фильтров ============
function render() {
    const tbody = $('filters-body');
    if (!tbody) return;
    tbody.innerHTML = '';
    const sorted = sortArray(filters, sortState.filters.field, sortState.filters.dir, computeStatus);

    for (const f of sorted) {
        const s = computeStatus(f);
        const tr = document.createElement('tr');
        let statusText = 'В норме', statusClass = 'ok';
        if (s.status === 'danger') { statusText = 'Просрочен!'; statusClass = 'danger'; }
        else if (s.status === 'warn') { statusText = 'Скоро'; statusClass = 'warn'; }
        let daysText = s.daysLeft < 0 ? `${Math.abs(s.daysLeft)} дн. проср.` : `${s.daysLeft} дн.`;
        const noteText = (f.note || '').trim();

        tr.innerHTML = `
      <td data-col="name"><strong>${escapeHtml(f.name)}</strong><br><small>${escapeHtml(f.category)}</small></td>
      <td data-col="installDate">${formatDate(parseDate(f.installDate))}</td>
      <td data-col="days">${f.days} дн.</td>
      <td data-col="dueDate">${formatDate(s.dueDate)}</td>
      <td data-col="daysLeft">${daysText}</td>
      <td data-col="status"><span class="badge ${statusClass}">${statusText}</span></td>
      <td data-col="note" class="note-cell" data-id="${f.id}" title="Редактировать">${escapeHtml(noteText || '—')}</td>
      <td data-col="actions" class="actions">
        <button data-action="replace" data-id="${f.id}">🔄</button>
        <button data-action="edit" data-id="${f.id}">✏️</button>
        <button data-action="delete" data-id="${f.id}">🗑️</button>
      </td>
    `;
        tbody.appendChild(tr);
    }
    renderSummary();
    updateSortIndicators('filters');
    applyColumnVisibility();
}

function renderSummary() {
    const el = $('summary');
    if (!el) return;
    let ok = 0, warn = 0, danger = 0;
    for (const f of filters) {
        const s = computeStatus(f);
        if (s.status === 'ok') ok++;
        else if (s.status === 'warn') warn++;
        else danger++;
    }
    el.innerHTML = `
    <div class="card ok"><div class="num">${ok}</div>Норма</div>
    <div class="card warn"><div class="num">${warn}</div>Скоро</div>
    <div class="card danger"><div class="num">${danger}</div>Просрочено</div>
  `;
}

// ============ Рендер истории ============
function renderHistory() {
    const tbody = $('history-body');
    const emptyMsg = $('history-empty');
    const summary = $('history-summary');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (history.length === 0) {
        if (emptyMsg) emptyMsg.classList.remove('hidden');
        if (summary) summary.innerHTML = '';
        updateSortIndicators('history');
        return;
    }
    if (emptyMsg) emptyMsg.classList.add('hidden');
    const sorted = sortArray(history, sortState.history.field, sortState.history.dir, null);
    for (const h of sorted) {
        const tr = document.createElement('tr');
        const noteText = (h.note || '').trim();
        tr.innerHTML = `
      <td>${formatDate(parseDate(h.date))}</td>
      <td><strong>${escapeHtml(h.name)}</strong></td>
      <td>${escapeHtml(noteText || '—')}</td>
    `;
        tbody.appendChild(tr);
    }
    if (summary) summary.innerHTML = `<div class="card"><div class="num">${history.length}</div>Замен</div>`;
    updateSortIndicators('history');
}

// ============ Inline-редактирование примечания ============
$('filters-body')?.addEventListener('click', async (e) => {
    const noteCell = e.target.closest('.note-cell');
    if (noteCell && e.target === noteCell) {
        const id = noteCell.dataset.id;
        const f = filters.find(x => x.id === id);
        if (!f) return;
        const currentText = (f.note || '').trim();
        const input = document.createElement('input');
        input.type = 'text';
        input.value = currentText;
        input.className = 'inline-edit-input';
        noteCell.textContent = '';
        noteCell.appendChild(input);
        input.focus();
        const save = async () => { f.note = input.value.trim(); render(); await autoSave(); };
        input.addEventListener('blur', save);
        input.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); }
            else if (ev.key === 'Escape') { noteCell.textContent = escapeHtml(currentText || '—'); }
        });
        return;
    }
    const btn = e.target.closest('button');
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    const f = filters.find(x => x.id === id);
    if (!f) return;
    if (action === 'edit') openModal(f);
    else if (action === 'delete') {
        if (confirm(`Удалить «${f.name}»?`)) { filters = filters.filter(x => x.id !== id); render(); autoSave(); }
    } else if (action === 'replace') openReplaceModal(f);
});

// ============ Модальные окна ============
function openModal(filter = null) {
    editId = filter ? filter.id : null;
    $('modal-title').textContent = filter ? 'Редактировать' : 'Добавить фильтр';
    $('name').value = filter ? (filter.name || '') : '';
    $('category').value = filter ? filter.category : 'Магистральный ХВС';
    $('install-date').value = filter ? filter.installDate : today();
    $('days').value = filter ? filter.days : 180;
    $('note').value = filter ? (filter.note || '') : '';
    $('modal').classList.remove('hidden');
}

function closeModal() { $('modal').classList.add('hidden'); editId = null; }

function openReplaceModal(filter) {
    replaceTarget = filter;
    $('replace-filter-name').textContent = `${filter.name} · ${filter.category} · ${filter.days} дн.`;
    $('replace-date').value = today();
    $('replace-note').value = '';
    $('replace-modal').classList.remove('hidden');
}

function closeReplaceModal() { $('replace-modal').classList.add('hidden'); replaceTarget = null; }

$('filter-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
        name: $('name').value.trim(),
        category: $('category').value,
        installDate: $('install-date').value,
        days: parseInt($('days').value, 10),
        note: $('note').value.trim()
    };
    if (editId) {
        const idx = filters.findIndex(f => f.id === editId);
        if (idx >= 0) filters[idx] = { id: editId, ...data };
    } else filters.push({ id: uid(), ...data });
    closeModal(); render(); await autoSave();
});

$('replace-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!replaceTarget) return;
    const date = $('replace-date').value;
    const note = $('replace-note').value.trim();
    if (!date) { alert('Укажите дату'); return; }
    const f = replaceTarget;
    await window.api.historyAppend({
        id: uid(), date, name: f.name, category: f.category,
        prevInstallDate: f.installDate, days: f.days, note
    });
    f.installDate = date;
    closeReplaceModal(); render(); await loadHistory(); await autoSave();
    showToast(`Фильтр «${f.name}» заменён`);
    const tgRes = await window.api.sendCurrentList();
    if (tgRes.success) console.log('Список отправлен в Telegram');
});

$('btn-cancel')?.addEventListener('click', closeModal);
$('btn-replace-cancel')?.addEventListener('click', closeReplaceModal);
$('btn-replace-today')?.addEventListener('click', () => {
    $('replace-date').value = today();
    $('replace-form')?.requestSubmit();
});

// ============ Модалка колонок ============
function openColumnsModal() {
    renderColumnsList();
    $('columns-modal').classList.remove('hidden');
}
function closeColumnsModal() {
    $('columns-modal').classList.add('hidden');
}

$('btn-columns')?.addEventListener('click', openColumnsModal);
$('btn-columns-close')?.addEventListener('click', closeColumnsModal);

$('columns-list')?.addEventListener('change', async (e) => {
    const cb = e.target;
    if (!cb.matches('input[type="checkbox"]')) return;
    const key = cb.dataset.colKey;
    if (!key) return;
    columnVisibility[key] = cb.checked;
    await saveColumnVisibility();
    applyColumnVisibility();
});

$('btn-columns-reset')?.addEventListener('click', async () => {
    for (const col of COLUMNS) columnVisibility[col.key] = true;
    await saveColumnVisibility();
    renderColumnsList();
    applyColumnVisibility();
    showToast('Показаны все колонки');
});

// ============ Вкладки ============
document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        $(`tab-${tab.dataset.tab}`)?.classList.add('active');
    });
});

// ============ Кнопки панели ============
$('btn-add')?.addEventListener('click', () => openModal());

$('btn-send-list')?.addEventListener('click', async () => {
    const res = await window.api.sendCurrentList();
    if (res.success) showToast('✅ Список отправлен в Telegram');
    else if (res.reason === 'not-configured') showToast('⚠️ Telegram не настроен');
    else if (res.reason === 'empty') showToast('Список пуст');
    else if (res.reason === 'no-telegram') showToast('⚠️ Откройте приложение через Telegram');
    else showToast('❌ Ошибка: ' + (res.error || ''));
});

$('btn-check')?.addEventListener('click', async () => {
    const res = await window.api.checkNow();
    showToast(`Проверено: ${res.checked}, требуют внимания: ${res.notified}`);
});

// ============ Импорт/Экспорт JSON ============
$('btn-import-json')?.addEventListener('click', () => {
    $('file-import')?.click();
});

$('file-import')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const statusEl = $('import-status');
    if (statusEl) {
        statusEl.textContent = '⏳ Чтение файла...';
        statusEl.style.color = '#475569';
    }
    try {
        const text = await file.text();
        const res = await window.api.importFromJson(text);
        if (res.success) {
            if (statusEl) {
                statusEl.textContent = `✅ Импортировано фильтров: ${res.count}. Перезагрузка...`;
                statusEl.style.color = '#166534';
            }
            filters = [];
            history = [];
            await autoLoad();
            await loadHistory();
            await loadNotifSettings();
            render();
            renderHistory();
            renderReminders();
            showToast(`✅ Импортировано ${res.count} фильтров`);
        } else {
            if (statusEl) {
                statusEl.textContent = '❌ ' + res.error;
                statusEl.style.color = '#991b1b';
            }
            showToast('❌ Ошибка импорта: ' + res.error);
        }
    } catch (err) {
        if (statusEl) {
            statusEl.textContent = '❌ Ошибка чтения файла';
            statusEl.style.color = '#991b1b';
        }
        showToast('❌ Ошибка: ' + err.message);
    }
    e.target.value = '';
});

$('btn-export-json')?.addEventListener('click', async () => {
    const res = await window.api.exportToJson();
    if (res.success) {
        const jsonStr = JSON.stringify(res.data, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `filters-backup-${today()}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('📤 Экспорт завершён');
    } else {
        showToast('❌ Ошибка экспорта: ' + res.error);
    }
});

// ============ История ============
async function loadHistory() {
    const res = await window.api.historyLoad();
    if (res.success) { history = res.history || []; renderHistory(); }
}
$('btn-history-clear')?.addEventListener('click', async () => {
    if (confirm('Очистить историю?')) { await window.api.historyClear(); await loadHistory(); showToast('Очищено'); }
});

// ============ Настройки ============
async function loadNotifSettings() {
    const res = await window.api.notifSettingsGet();
    if (res.success) { notifSettings = normalizeObject(res.settings); renderReminders(); }
}

function renderReminders() {
    const list = $('reminders-list');
    if (!list) return;
    list.innerHTML = '';
    if (!notifSettings.reminders?.length) {
        list.innerHTML = '<div class="empty-reminders">Нет напоминаний</div>';
        return;
    }
    for (const rem of notifSettings.reminders) {
        const daysText = rem.daysBefore > 0 ? `за ${rem.daysBefore} дн.` :
                         (rem.daysBefore === 0 ? 'в день замены' : `через ${Math.abs(rem.daysBefore)} дн.`);
        const item = document.createElement('div');
        item.className = 'reminder-item' + (rem.enabled ? '' : ' disabled');
        item.innerHTML = `
      <input type="checkbox" ${rem.enabled ? 'checked' : ''} data-rem-toggle="${rem.id}">
      <div class="rem-info">
        <div class="rem-name">${escapeHtml(rem.name)}</div>
        <div class="rem-days">${daysText}</div>
      </div>
      <button class="icon-btn" data-rem-del="${rem.id}">🗑️</button>
    `;
        list.appendChild(item);
    }
}

$('btn-add-reminder')?.addEventListener('click', async () => {
    const name = $('new-reminder-name')?.value.trim();
    const days = parseInt($('new-reminder-days')?.value, 10);
    if (!name || Number.isNaN(days)) { alert('Введите название и число дней'); return; }
    notifSettings.reminders.push({
        id: Math.random().toString(36).slice(2, 8),
        name, daysBefore: days, enabled: true, lastSentAt: null
    });
    await window.api.notifSettingsSave(notifSettings);
    $('new-reminder-name').value = '';
    renderReminders();
    showToast('Напоминание добавлено');
});

$('reminders-list')?.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.matches('[data-rem-toggle]')) {
        const id = t.dataset.remToggle;
        const rem = notifSettings.reminders.find(r => r.id === id);
        if (rem) { rem.enabled = t.checked; await window.api.notifSettingsSave(notifSettings); }
        return;
    }
    const delId = t.getAttribute('data-rem-del');
    if (delId) {
        if (!confirm('Удалить?')) return;
        notifSettings.reminders = notifSettings.reminders.filter(r => r.id !== delId);
        await window.api.notifSettingsSave(notifSettings);
        renderReminders();
    }
});

// ============ Тост-уведомление ============
function showToast(msg) {
    const tg = window.Telegram?.WebApp;
    if (tg?.showPopup) {
        tg.showPopup({ title: 'Уведомление', message: msg, buttons: [{ type: 'ok' }] });
        return;
    }
    const t = document.createElement('div');
    t.textContent = msg;
    Object.assign(t.style, {
        position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)',
        background: '#1e293b', color: '#fff', padding: '12px 18px',
        borderRadius: '8px', zIndex: 1000, fontSize: '14px', maxWidth: '90vw'
    });
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3000);
}

// ============ Инициализация ============
(async function init() {
    try {
        if (!window.api) { console.error('window.api не определён'); return; }
        await loadColumnVisibility();
        const loaded = await autoLoad();
        if (!loaded || filters.length === 0) {
            filters = DEFAULT_FILTERS.map(f => ({ id: uid(), ...f }));
            await autoSave();
        }
        render();
        await loadHistory();
        await loadNotifSettings();
        setupSortHandlers('filters', 'filters-table');
        setupSortHandlers('history', 'history-table');
        console.log('Mini App инициализирован. Фильтров:', filters.length);
    } catch (err) {
        console.error('Ошибка инициализации:', err);
    }
})();
