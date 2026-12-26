import { applyI18n, getLang, setLang, onLangChange } from './i18n.js';

function syncLanguageArticles(lang) {
    const active = lang === 'en-US' ? 'en-US' : 'zh-TW';
    document.querySelectorAll('[data-legal-lang]').forEach(el => {
        el.hidden = el.getAttribute('data-legal-lang') !== active;
    });
}

function initThemeToggle() {
    const btn = document.getElementById('btn-legal-theme') || document.getElementById('btn-toggle-theme');
    if (!btn) return;
    btn.addEventListener('click', () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        const next = curr === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('nodemind_theme', next);
        const meta = document.getElementById('meta-theme-color');
        if (meta) meta.setAttribute('content', next === 'light' ? '#ffffff' : '#0f172a');
    });
}

function initLangToggle() {
    const btn = document.getElementById('btn-legal-lang') || document.getElementById('btn-toggle-lang');
    if (!btn) return;
    btn.addEventListener('click', () => {
        setLang(getLang() === 'zh-TW' ? 'en-US' : 'zh-TW');
    });
}

document.addEventListener('DOMContentLoaded', () => {
    applyI18n(document);
    syncLanguageArticles(getLang());
    initThemeToggle();
    initLangToggle();

    onLangChange((lang) => {
        syncLanguageArticles(lang);
    });

    document.getElementById('btn-legal-print')?.addEventListener('click', () => {
        window.print();
    });
});
