import { applyI18n, getLang, setLang, onLangChange, t } from './i18n.js';
import { apiRequest } from './api.js';

const ACTS = [
    { duration: 4300, captionKey: 'landing.demoStep1', toolIdx: 1 }, // 1. Grid Snap & Ghost Nodes
    { duration: 4600, captionKey: 'landing.demoStep2', toolIdx: 3 }, // 2. Edges + Orthogonal Segment Drag
    { duration: 4200, captionKey: 'landing.demoStep3', toolIdx: 2 }, // 3. Container Collapsed -> Expanded
    { duration: 4500, captionKey: 'landing.demoStep4', toolIdx: 0 }, // 4. Zoom Drill-Down into Subflow
    { duration: 4200, captionKey: 'landing.demoStep5', toolIdx: 4 }, // 5. Sticky Note & Font A+
    { duration: 4800, captionKey: 'landing.demoStep6', toolIdx: 0 }  // 6. Outline, Theme Flip & Export
];

let activeAct = 0;
let playing = true;
let actElapsed = 0;
let lastFrameTs = null;
let rafId = null;
let cursorPos = { x: 180, y: 142 };
let cursorAnim = null;
let scheduledTimers = [];

function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function applyTheme(next) {
    const clean = next === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', clean);
    localStorage.setItem('nodemind_theme', clean);
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', clean === 'light' ? '#ffffff' : '#0f172a');
}

function clearActTimers() {
    for (const id of scheduledTimers) clearTimeout(id);
    scheduledTimers = [];
}

function scheduleInAct(delayMs, fn) {
    const id = setTimeout(() => {
        scheduledTimers = scheduledTimers.filter(x => x !== id);
        fn();
    }, delayMs);
    scheduledTimers.push(id);
}

function setVisible(id, visible) {
    document.getElementById(id)?.classList.toggle('is-visible', Boolean(visible));
}

function moveCursor(toX, toY, duration = 520, clickOnArrive = false) {
    const cursorEl = document.getElementById('demo-cursor');
    if (!cursorEl) return;
    if (prefersReducedMotion() || duration <= 0) {
        cursorPos = { x: toX, y: toY };
        cursorEl.setAttribute('transform', `translate(${toX}, ${toY})`);
        return;
    }
    const fromX = cursorPos.x;
    const fromY = cursorPos.y;
    const ctrlX = (fromX + toX) / 2 + (toY - fromY) * 0.14;
    const ctrlY = (fromY + toY) / 2 - (toX - fromX) * 0.12;
    cursorAnim = {
        fromX, fromY, ctrlX, ctrlY, toX, toY,
        startTs: performance.now(),
        duration,
        clickOnArrive
    };
}

function triggerClickRipple(x, y) {
    const ripple = document.getElementById('demo-ripple');
    if (!ripple || prefersReducedMotion()) return;
    ripple.setAttribute('cx', String(x));
    ripple.setAttribute('cy', String(y));
    ripple.classList.remove('is-pulsing');
    // Force reflow to restart animation cleanly
    void ripple.getBoundingClientRect();
    ripple.classList.add('is-pulsing');
}

function setToolHighlight(toolIdx) {
    const hl = document.getElementById('demo-tool-highlight');
    if (hl) hl.setAttribute('y', String(6 + toolIdx * 36));
}

function setOrthoEdgeY(midY) {
    const path = document.getElementById('demo-edge-order');
    const lbl = document.getElementById('demo-edge-order-label');
    const hdl = document.getElementById('demo-ortho-handle');
    const guide = document.getElementById('demo-align-guide');
    if (path) path.setAttribute('d', `M 438 180 L 438 ${midY} L 486 ${midY} L 486 312`);
    if (lbl) lbl.setAttribute('transform', `translate(462, ${midY})`);
    if (hdl) hdl.setAttribute('transform', `translate(462, ${midY})`);
    if (guide) {
        guide.setAttribute('y1', String(midY));
        guide.setAttribute('y2', String(midY));
    }
}

function animateOrthoDrag(fromY, toY, duration = 700) {
    if (prefersReducedMotion()) {
        setOrthoEdgeY(toY);
        return;
    }
    const start = performance.now();
    const step = (now) => {
        const p = Math.min(1, (now - start) / duration);
        const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        const y = Math.round(fromY + (toY - fromY) * ease);
        setOrthoEdgeY(y);
        if (p < 1 && activeAct === 1) {
            requestAnimationFrame(step);
        }
    };
    requestAnimationFrame(step);
}

function updateDemoTexts() {
    const textMap = {
        'demo-doc-title': t('landing.demoDocTitle'),
        'demo-txt-shop': t('landing.demoNodeShop'),
        'demo-txt-api': t('landing.demoNodeApi'),
        'demo-txt-db': t('landing.demoNodeDb'),
        'demo-lbl-order': t('landing.demoEdgeOrder'),
        'demo-lbl-retry': t('landing.demoEdgeRetry'),
        'demo-txt-container-col': t('landing.demoContainerTitle'),
        'demo-txt-container-exp': t('landing.demoContainerTitle'),
        'demo-mini-sub1': t('landing.demoSub1'),
        'demo-mini-sub2': t('landing.demoSub2'),
        'demo-mini-sub3': t('landing.demoSub3'),
        'demo-sub-n1': t('landing.demoSub1'),
        'demo-sub-n2': t('landing.demoSub2'),
        'demo-sub-n3': t('landing.demoSub3'),
        'demo-subflow-heading': t('landing.demoSubflowHeading'),
        'demo-crumb-container': t('landing.demoContainerTitle'),
        'demo-sticky-tag': t('landing.demoStickyTag'),
        'demo-sticky-line1': t('landing.demoStickyLine1'),
        'demo-sticky-line2': t('landing.demoStickyLine2'),
        'demo-export-notice-txt': t('landing.demoExportExclude'),
        'demo-out-tab-nodes': t('landing.demoOutNodes'),
        'demo-out-tab-edges': t('landing.demoOutEdges'),
        'demo-out-edge-1': t('landing.demoOutEdge1'),
        'demo-out-edge-2': t('landing.demoOutEdge2'),
        'demo-out-edge-3': t('landing.demoOutEdge3'),
        'demo-dl-png': t('landing.demoDlPng'),
        'demo-dl-svg': t('nav.downloadSvg'),
        'demo-dl-json': t('nav.downloadJson')
    };

    for (const [id, val] of Object.entries(textMap)) {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    }

    const caption = document.getElementById('demo-step-caption');
    if (caption) caption.textContent = t(ACTS[activeAct].captionKey);

    const toggleBtn = document.getElementById('btn-demo-toggle');
    if (toggleBtn) toggleBtn.textContent = playing ? t('landing.demoPause') : t('landing.demoPlay');
}

function resetStageVisuals() {
    const stage = document.getElementById('demo-stage');
    stage?.removeAttribute('data-demo-theme');

    const rootScene = document.getElementById('demo-scene-root');
    const subScene = document.getElementById('demo-scene-subflow');
    rootScene?.classList.add('is-active');
    rootScene?.classList.remove('is-zoomed-out');
    subScene?.classList.remove('is-active');

    const crumbSub = document.getElementById('demo-crumb-sub');
    const crumbBadge = document.getElementById('demo-crumb-badge');
    if (crumbSub) crumbSub.hidden = true;
    if (crumbBadge) crumbBadge.hidden = true;

    const apiText = document.getElementById('demo-txt-api');
    if (apiText) {
        apiText.setAttribute('font-size', '14');
        apiText.setAttribute('y', '148');
    }

    const sticky = document.getElementById('demo-sticky');
    sticky?.classList.remove('is-excluded-preview');

    const httpsGlow = document.getElementById('demo-edge-https-glow');
    if (httpsGlow) httpsGlow.setAttribute('opacity', '0');

    document.getElementById('demo-outline-pop')?.classList.remove('is-open');
    document.getElementById('demo-dl-pop')?.classList.remove('is-open');
    document.getElementById('demo-chrome-outline')?.classList.remove('is-active');
    document.getElementById('demo-chrome-theme')?.classList.remove('is-active');
    document.getElementById('demo-chrome-dl')?.classList.remove('is-active');
    const themeChrome = document.getElementById('demo-chrome-theme');
    if (themeChrome) themeChrome.textContent = document.documentElement.getAttribute('data-theme') === 'light' ? '☀' : '☾';

    setVisible('demo-ghost', false);
    setVisible('demo-ports', false);
    setVisible('demo-ortho-handle', false);
    setVisible('demo-align-guide', false);
    setVisible('demo-font-badge', false);
    setVisible('demo-export-notice', false);
}

function setGhostAt(x, y, label) {
    const r = document.getElementById('demo-ghost-rect');
    const c = document.getElementById('demo-ghost-coord');
    const txt = document.getElementById('demo-ghost-coord-txt');
    if (r) {
        r.setAttribute('x', String(x));
        r.setAttribute('y', String(y));
    }
    if (c) c.setAttribute('transform', `translate(${x + 78}, ${y + 82})`);
    if (txt) txt.textContent = label;
}

function enterAct(idx) {
    clearActTimers();
    activeAct = ((idx % ACTS.length) + ACTS.length) % ACTS.length;
    actElapsed = 0;
    resetStageVisuals();

    const act = ACTS[activeAct];
    setToolHighlight(act.toolIdx);

    document.querySelectorAll('#demo-step-dots .nm-demo-step-btn').forEach((btn, i) => {
        btn.classList.toggle('active', i === activeAct);
        btn.setAttribute('aria-selected', String(i === activeAct));
    });

    const fill = document.getElementById('demo-progress-fill');
    if (fill) fill.style.width = '0%';

    // Base visibility across acts
    setVisible('demo-node-shop', activeAct >= 1);
    setVisible('demo-node-api', activeAct >= 1);
    setVisible('demo-node-db', activeAct >= 1);
    setVisible('demo-edges', activeAct >= 1);
    setVisible('demo-edge-pay', activeAct >= 2);
    setVisible('demo-container', activeAct >= 2);
    setVisible('demo-sticky', activeAct >= 4);

    const col = document.getElementById('demo-container-collapsed');
    const exp = document.getElementById('demo-container-expanded');
    if (col) col.style.opacity = activeAct >= 3 ? '0' : '1';
    if (exp) exp.classList.toggle('is-visible', activeAct >= 3);

    setOrthoEdgeY(activeAct >= 2 ? 254 : 226);

    if (activeAct === 0) {
        // ACT 1: Grid Snap + Ghost Preview + Placing 3 Nodes
        setVisible('demo-node-shop', false);
        setVisible('demo-node-api', false);
        setVisible('demo-node-db', false);
        setGhostAt(96, 106, '100, 100');
        setVisible('demo-ghost', true);
        moveCursor(180, 142, 420, true);

        scheduleInAct(520, () => {
            setVisible('demo-node-shop', true);
            setGhostAt(348, 106, '340, 100');
            moveCursor(438, 142, 560, true);
        });
        scheduleInAct(1300, () => {
            setVisible('demo-node-api', true);
            setGhostAt(392, 312, '390, 310');
            moveCursor(486, 346, 620, true);
        });
        scheduleInAct(2150, () => {
            setVisible('demo-node-db', true);
            setVisible('demo-ghost', false);
            moveCursor(300, 210, 480, false);
        });
    } else if (activeAct === 1) {
        // ACT 2: Edges + Ports + Direct Orthogonal Segment Dragging + Alignment Guide
        setOrthoEdgeY(226);
        setVisible('demo-ports', true);
        setVisible('demo-ortho-handle', true);
        moveCursor(462, 226, 480, true);

        scheduleInAct(760, () => {
            setVisible('demo-align-guide', true);
            animateOrthoDrag(226, 254, 820);
            moveCursor(462, 254, 820, false);
        });
        scheduleInAct(2100, () => {
            setVisible('demo-align-guide', false);
            setVisible('demo-ports', false);
        });
    } else if (activeAct === 2) {
        // ACT 3: Container Collapsed (Looks like normal node + badge 3) -> Click -> Expanded Scaled SVG Preview
        if (col) col.style.opacity = '1';
        if (exp) exp.classList.remove('is-visible');
        moveCursor(815, 268, 620, true);

        scheduleInAct(1100, () => {
            if (col) col.style.opacity = '0';
            if (exp) exp.classList.add('is-visible');
            moveCursor(730, 190, 520, false);
        });
    } else if (activeAct === 3) {
        // ACT 4: Ctrl + Wheel Zoom Dive-In -> Local Scope Subflow -> Smooth Return
        const crumbSub = document.getElementById('demo-crumb-sub');
        const crumbBadge = document.getElementById('demo-crumb-badge');
        const rootScene = document.getElementById('demo-scene-root');
        const subScene = document.getElementById('demo-scene-subflow');

        if (crumbBadge) crumbBadge.hidden = false;
        moveCursor(730, 190, 420, true);

        scheduleInAct(650, () => {
            rootScene?.classList.remove('is-active');
            rootScene?.classList.add('is-zoomed-out');
            subScene?.classList.add('is-active');
            if (crumbSub) crumbSub.hidden = false;
            moveCursor(466, 218, 620, false);
        });
        scheduleInAct(3150, () => {
            subScene?.classList.remove('is-active');
            rootScene?.classList.remove('is-zoomed-out');
            rootScene?.classList.add('is-active');
            if (crumbSub) crumbSub.hidden = true;
            if (crumbBadge) crumbBadge.hidden = true;
        });
    } else if (activeAct === 4) {
        // ACT 5: Sticky Note Marker + Font Size A+ Enlargement
        setVisible('demo-sticky', false);
        moveCursor(184, 300, 480, true);

        scheduleInAct(600, () => {
            setVisible('demo-sticky', true);
            moveCursor(438, 128, 640, true);
        });
        scheduleInAct(1480, () => {
            setVisible('demo-font-badge', true);
            const apiText = document.getElementById('demo-txt-api');
            if (apiText) {
                apiText.setAttribute('font-size', '20');
                apiText.setAttribute('y', '151');
            }
        });
    } else if (activeAct === 5) {
        // ACT 6: Dual-Tab Outline Highlight + Brief Theme Preview + Unified Download (PNG excludes sticky)
        const apiText = document.getElementById('demo-txt-api');
        if (apiText) {
            apiText.setAttribute('font-size', '18');
            apiText.setAttribute('y', '150');
        }
        const outlinePop = document.getElementById('demo-outline-pop');
        const dlPop = document.getElementById('demo-dl-pop');
        const httpsGlow = document.getElementById('demo-edge-https-glow');
        const stage = document.getElementById('demo-stage');
        const sticky = document.getElementById('demo-sticky');

        document.getElementById('demo-chrome-outline')?.classList.add('is-active');
        outlinePop?.classList.add('is-open');
        if (httpsGlow) httpsGlow.setAttribute('opacity', '0.5');
        moveCursor(780, 124, 520, false);

        scheduleInAct(1350, () => {
            outlinePop?.classList.remove('is-open');
            document.getElementById('demo-chrome-outline')?.classList.remove('is-active');
            if (httpsGlow) httpsGlow.setAttribute('opacity', '0');

            // Flip demo stage theme briefly for dark <-> light preview
            const globalTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
            const previewTheme = globalTheme === 'dark' ? 'light' : 'dark';
            stage?.setAttribute('data-demo-theme', previewTheme);
            const tc = document.getElementById('demo-chrome-theme');
            tc?.classList.add('is-active');
            if (tc) tc.textContent = previewTheme === 'light' ? '☀' : '☾';
        });

        scheduleInAct(2550, () => {
            stage?.removeAttribute('data-demo-theme');
            document.getElementById('demo-chrome-theme')?.classList.remove('is-active');
            document.getElementById('demo-chrome-dl')?.classList.add('is-active');
            dlPop?.classList.add('is-open');
            sticky?.classList.add('is-excluded-preview');
            setVisible('demo-export-notice', true);
            moveCursor(200, 310, 560, false);
        });
    }

    updateDemoTexts();
}

function tick(now) {
    if (lastFrameTs == null) lastFrameTs = now;
    const dt = Math.min(100, now - lastFrameTs);
    lastFrameTs = now;

    // Smooth quadratic Bezier cursor interpolation
    if (cursorAnim) {
        const p = Math.min(1, (now - cursorAnim.startTs) / cursorAnim.duration);
        const e = 1 - Math.pow(1 - p, 3);
        const inv = 1 - e;
        const x = inv * inv * cursorAnim.fromX + 2 * inv * e * cursorAnim.ctrlX + e * e * cursorAnim.toX;
        const y = inv * inv * cursorAnim.fromY + 2 * inv * e * cursorAnim.ctrlY + e * e * cursorAnim.toY;
        cursorPos = { x, y };
        const cursorEl = document.getElementById('demo-cursor');
        if (cursorEl) cursorEl.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)})`);
        if (p >= 1) {
            if (cursorAnim.clickOnArrive) triggerClickRipple(cursorAnim.toX, cursorAnim.toY);
            cursorAnim = null;
        }
    }

    if (playing) {
        actElapsed += dt;
        const dur = ACTS[activeAct].duration;
        const pct = Math.min(100, (actElapsed / dur) * 100);
        const fill = document.getElementById('demo-progress-fill');
        if (fill) fill.style.width = `${pct.toFixed(1)}%`;

        if (actElapsed >= dur) {
            enterAct(activeAct + 1);
        }
    }

    rafId = requestAnimationFrame(tick);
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
            enterAct(Number(btn.dataset.step) || 0);
        });
    });

    document.getElementById('btn-demo-prev')?.addEventListener('click', () => enterAct(activeAct - 1));
    document.getElementById('btn-demo-next')?.addEventListener('click', () => enterAct(activeAct + 1));

    document.getElementById('btn-demo-toggle')?.addEventListener('click', () => {
        playing = !playing;
        lastFrameTs = performance.now();
        updateDemoTexts();
    });

    if (prefersReducedMotion()) {
        playing = false;
        enterAct(2); // Complete architecture overview with expanded container
        const fill = document.getElementById('demo-progress-fill');
        if (fill) fill.style.width = '100%';
    } else {
        playing = true;
        enterAct(0);
    }

    rafId = requestAnimationFrame(tick);
    hydrateAccountIfSignedIn();
});
