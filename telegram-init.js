// telegram-init.js
const tg = window.Telegram?.WebApp;

if (tg) {
    // Разворачиваем на весь экран
    tg.ready();
    tg.expand();

    // Применяем тему Telegram (светлая/тёмная)
    document.body.classList.add(tg.colorScheme); // 'light' или 'dark'

    // Меняем тему при переключении
    tg.onEvent('themeChanged', () => {
        document.body.classList.remove('light', 'dark');
        document.body.classList.add(tg.colorScheme);
    });

    // Показываем кнопку "Закрыть"
    tg.enableClosingConfirmation();

    console.log('Telegram WebApp initialized. User:', tg.initDataUnsafe?.user);
} else {
    console.warn('Telegram WebApp SDK not found. Running in browser mode.');
}