import { applyI18n, getLang, setLang, onLangChange, t } from './i18n.js';
import { apiRequest } from './api.js';

const STEPS = [
    { captionKey: 'landing.demoStep1', cursor: [140, 140] },
    { captionKey: 'landing.demoStep2', cursor: [430, 140] },
    { captionKey: 'landing.demoStep3', cursor: [715, 170] },
    { captionKey: 'landing.demoStep4', cursor: [160, 295] }
];

let activeStep = 0;
let playing = true;
let timerId = null;

function applyTheme(next) {
    const clean = next === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', clean);
    localStorage.setItem('nodemind_theme', clean);
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', clean === 'light' ? '#ffffff' : '#0f172a');
}

function updateDemoTexts() {
    const isEn = getLang() === 'en-US';
    const map = isEn ? {
        'demo-txt-1': 'Web Frontend',
        'demo-txt-2': 'API Gateway & Auth',
        'demo-txt-3': 'SQL Server Data',
        'demo-txt-4': 'Checkout Subflow',
        'demo-sticky-badge': '📌 Sticky Marker',
        'demo-sticky-line1': 'TODO: Payment retry policy',
        'demo-sticky-line2': '(Excluded from PNG / SVG)',
        'demo-export-txt': '⬇ PNG · SVG · JSON'
    } : {
        'demo-txt-1': 'Web 前端介面',
        'demo-txt-2': 'API 閘道與授權',
        'demo-txt-3': 'SQL Server 資料層',
        'demo-txt-4': '結帳微服務',
        'demo-sticky-badge': '📌 便利貼標記',
        'demo-sticky-line1': '待確認：金流逾時重試',
        'demo-sticky-line2': '（不輸出至 PNG / SVG）',
        'demo-export-txt': '⬇ PNG · SVG · JSON'
    };
    for (const [id, text] of Object.entries(map)) {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    }
    const caption = document.getElementById('demo-step-caption');
    if (caption) caption.textContent = t(STEPS[activeStep].captionKey);
    const toggleBtn = document.getElementById('btn-demo-toggle');
    if (toggleBtn) toggleBtn.textContent = playing ? t('landing.demoPause') : t('landing.demoPlay');
}

function setStep(idx) {
    activeStep = ((idx % STEPS.length) + STEPS.length) % STEPS.length;

    const nodesLayer = document.getElementById('demo-nodes');
    const edgesLayer = document.getElementById('demo-edges');
    const containerLayer = document.getElementById('demo-container');
    const stickyLayer = document.getElementById('demo-sticky');
    const exportLayer = document.getElementById('demo-export-pill');
    const cursor = document.getElementById('demo-cursor');

    nodesLayer?.classList.toggle('is-visible', activeStep >= 0);
    edgesLayer?.classList.toggle('is-visible', activeStep >= 1);
    containerLayer?.classList.toggle('is-visible', activeStep >= 2);
    stickyLayer?.classList.toggle('is-visible', activeStep >= 3);
    exportLayer?.classList.toggle('is-visible', activeStep >= 3);

    if (cursor) {
        const [cx, cy] = STEPS[activeStep].cursor;
        cursor.setAttribute('transform', `translate(${cx}, ${cy})`);
    }

    document.querySelectorAll('#demo-step-dots .nm-demo-step-btn').forEach((btn, i) => {
        btn.classList.toggle('active', i === activeStep);
    });

    updateDemoTexts();
}

function startLoop() {
    if (timerId) clearInterval(timerId);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
        playing = false;
        setStep(3);
        return;
    }
    playing = true;
    timerId = setInterval(() => {
        if (playing) setStep(activeStep + 1);
    }, 2800);
    updateDemoTexts();
}

async function hydrateAccountIfSignedIn() {
    if (document.body?.dataset.authenticated !== 'true') return;
    try {
        const me = await apiRequest('/api/auth/me', { skipAuthRedirect: true });
        if (!me?.authenticated || !me.user) return;
        const u = me.user;
        const shown = u.displayName || u.username;
        const av = document.getElementById('account-avatar');
        const un = document.getElementById('account-username');
        const em = document.getElementById('account-email');
        if (av) {
            av.replaceChildren();
            const imgSrc = u.avatarFileName
                ? `/api/auth/avatar/${encodeURIComponent(u.avatarFileName)}`
                : (u.googlePictureUrl || null);
            if (imgSrc) {
                const img = document.createElement('img');
                img.src = imgSrc;
                img.alt = shown;
                img.referrerPolicy = 'no-referrer';
                img.className = 'nm-avatar-img';
                img.addEventListener('error', () => { av.textContent = (shown || '?')[0].toUpperCase(); });
                av.appendChild(img);
            } else {
                av.textContent = (shown || '?')[0].toUpperCase();
            }
        }
        if (un) un.textContent = shown;
        if (em) em.textContent = u.email;
    } catch {}
}

document.addEventListener('DOMContentLoaded', () => {
    applyI18n(document);
    onLangChange(() => updateDemoTexts());

    document.getElementById('btn-landing-theme')?.addEventListener('click', () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        applyTheme(curr === 'dark' ? 'light' : 'dark');
    });
    document.getElementById('btn-landing-lang')?.addEventListener('click', () => {
        setLang(getLang() === 'zh-TW' ? 'en-US' : 'zh-TW');
    });

    document.querySelectorAll('#demo-step-dots .nm-demo-step-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            setStep(Number(btn.dataset.step) || 0);
        });
    });

    document.getElementById('btn-demo-toggle')?.addEventListener('click', () => {
        playing = !playing;
        if (playing && !timerId) {
            timerId = setInterval(() => {
                if (playing) setStep(activeStep + 1);
            }, 2800);
        }
        updateDemoTexts();
    });

    setStep(0);
    startLoop();
    hydrateAccountIfSignedIn();
});
