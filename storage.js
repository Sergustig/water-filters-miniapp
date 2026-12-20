// storage.js — эмуляция window.api для Telegram Mini App
// С АВТОМАТИЧЕСКОЙ НОРМАЛИЗАЦИЕЙ ДАННЫХ (очистка пробелов в ключах)

const Storage = {
    save(key, data) {
        try {
            localStorage.setItem(key, JSON.stringify(data));
            return { success: true };
        } catch (e) {
            console.error('Storage error:', e);
            return { success: false, error: e.message };
        }
    },
    load(key, fallback = null) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    },
    remove(key) { localStorage.removeItem(key); }
};

// ============ НОРМАЛИЗАЦИЯ ДАННЫХ ============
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

// Утилиты для работы с датами
const MS_PER_DAY = 1000 * 60 * 60 * 24;

function parseDate(s) {
    if (!s || typeof s !== 'string') return new Date();
    const match = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return new Date();
    const [, y, m, d] = match;
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    return isNaN(date.getTime()) ? new Date() : date;
}

function computeStatus(f) {
    const install = parseDate(f.installDate);
    const dueDate = new Date(install.getTime() + f.days * MS_PER_DAY);
    const todayMid = new Date(); todayMid.setHours(0, 0, 0, 0);
    const daysLeft = Math.ceil((dueDate - todayMid) / MS_PER_DAY);
    let status = 'ok';
    if (daysLeft < 0) status = 'danger';
    else if (daysLeft <= 7) status = 'warn';
    return { dueDate, daysLeft, status };
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// Формирование текста для Telegram
function buildFullListText(filters) {
    const sorted = [...filters].sort((a, b) => computeStatus(a).daysLeft - computeStatus(b).daysLeft);
    const parts = [];
    parts.push(`💧 <b>Текущий список фильтров</b>`);
    parts.push(`Всего: ${filters.length}\n`);
    for (const f of sorted) {
        const s = computeStatus(f);
        const installStr = parseDate(f.installDate).toLocaleDateString('ru-RU');
        const dueStr = s.dueDate.toLocaleDateString('ru-RU');
        let daysStr;
        if (s.daysLeft < 0) daysStr = `❌ просрочен на ${Math.abs(s.daysLeft)} дн.`;
        else if (s.daysLeft === 0) daysStr = `⚠️ замена сегодня`;
        else daysStr = `✅ осталось ${s.daysLeft} дн.`;
        parts.push(`• <b>${escapeHtml(f.name)}</b> (${escapeHtml(f.category)})`);
        parts.push(`  📅 Установлен: ${installStr} | Замена: ${dueStr}`);
        parts.push(`  ⏳ ${daysStr}`);
        if (f.note) parts.push(`  📝 ${escapeHtml(f.note)}`);
        parts.push('');
    }
    return parts.join('\n');
}

// Отправка сообщения в Telegram через fetch
async function sendTelegramMessage(text) {
    const tg = window.Telegram?.WebApp;
    if (!tg) return { success: false, reason: 'no-telegram' };

    const urlParams = new URLSearchParams(window.location.search);
    const token = urlParams.get('bot_token');
    const chatId = urlParams.get('chat_id') || tg.initDataUnsafe?.user?.id;

    if (!token || !chatId) {
        return { success: false, reason: 'not-configured' };
    }

    try {
        const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text,
                parse_mode: 'HTML'
            })
        });
        const result = await response.json();
        return result.ok ? { success: true } : { success: false, reason: 'error', error: result.description };
    } catch (e) {
        return { success: false, reason: 'error', error: e.message };
    }
}

// ============ ЭМУЛЯЦИЯ window.api ============
window.api = {
    autosave: async (content) => {
        try {
            const raw = JSON.parse(content);
            const normalized = normalizeObject(raw);
            Storage.save('filters-data', normalized);
            return { success: true };
        } catch (e) { return { success: false, error: e.message }; }
    },

    autoload: async () => {
        const data = Storage.load('filters-data');
        if (data) {
            const normalized = normalizeObject(data);
            return { success: true, content: JSON.stringify(normalized) };
        }
        return { success: false };
    },

    historyLoad: async () => {
        const data = Storage.load('history-data', []);
        return { success: true, history: normalizeObject(data) };
    },

    historyAppend: async (entry) => {
        const history = Storage.load('history-data', []);
        history.push(normalizeObject(entry));
        Storage.save('history-data', history);
        return { success: true };
    },

    historyClear: async () => {
        Storage.save('history-data', []);
        return { success: true };
    },

    notifSettingsGet: async () => {
        const defaults = {
            telegram: { enabled: true, token: '', chatId: '' },
            reminders: [
                { id: 'r30', name: 'За 30 дней', daysBefore: 30, enabled: true, lastSentAt: null },
                { id: 'r7', name: 'За 7 дней', daysBefore: 7, enabled: true, lastSentAt: null }
            ]
        };
        const data = Storage.load('notif-settings', defaults);
        return { success: true, settings: normalizeObject(data) };
    },

    notifSettingsSave: async (settings) => {
        Storage.save('notif-settings', normalizeObject(settings));
        return { success: true };
    },

    sendCurrentList: async () => {
        const data = Storage.load('filters-data', { filters: [] });
        const normalized = normalizeObject(data);
        const filters = normalized.filters || [];
        if (filters.length === 0) return { success: false, reason: 'empty' };
        const text = buildFullListText(filters);
        return await sendTelegramMessage(text);
    },

    telegramTest: async () => {
        return await sendTelegramMessage('✅ Тест из Mini App «Учёт фильтров»');
    },

    checkNow: async () => {
        const data = Storage.load('filters-data', { filters: [] });
        const normalized = normalizeObject(data);
        const filters = normalized.filters || [];
        let warn = 0, danger = 0;
        for (const f of filters) {
            const s = computeStatus(f);
            if (s.status === 'warn') warn++;
            else if (s.status === 'danger') danger++;
        }
        return { checked: filters.length, notified: warn + danger };
    },

    importFromJson: async (jsonData) => {
        try {
            const raw = JSON.parse(jsonData);
            const data = normalizeObject(raw);

            if (!data.filters || !Array.isArray(data.filters)) {
                return { success: false, error: 'Неверный формат: отсутствует массив filters' };
            }

            data.filters = data.filters.map(f => ({
                ...f,
                note: (f.note || '').trim(),
                id: f.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
                days: Number(f.days) || 180
            }));

            Storage.save('filters-data', data);

            if (data.history && Array.isArray(data.history)) {
                Storage.save('history-data', data.history.map(h => ({ ...h, note: (h.note || '').trim() })));
            }

            if (data.notifSettings) {
                Storage.save('notif-settings', normalizeObject(data.notifSettings));
            }

            return { success: true, count: data.filters.length };
        } catch (e) {
            return { success: false, error: 'Ошибка парсинга JSON: ' + e.message };
        }
    },

    exportToJson: async () => {
        try {
            const filtersData = normalizeObject(Storage.load('filters-data', { filters: [] }));
            const historyData = normalizeObject(Storage.load('history-data', []));
            const notifData = normalizeObject(Storage.load('notif-settings', null));

            const exportData = {
                filters: filtersData.filters || [],
                history: historyData,
                notifSettings: notifData,
                exportDate: new Date().toISOString(),
                version: '1.1.0'
            };

            return { success: true, data: exportData };
        } catch (e) {
            return { success: false, error: e.message };
        }
    },

    getColumnVisibility: async () => {
        const defaults = {
            name: true, installDate: true, days: true, dueDate: true,
            daysLeft: true, status: true, note: true
        };
        return normalizeObject(Storage.load('column-visibility', defaults));
    },

    saveColumnVisibility: async (visibility) => {
        Storage.save('column-visibility', normalizeObject(visibility));
        return { success: true };
    }
};
