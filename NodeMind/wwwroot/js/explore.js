import { applyI18n, getLang, setLang, onLangChange, t } from './i18n.js';
import { apiRequest, showToast } from './api.js';
import { ModalManager } from './modals.js';
import { exportDiagramToPng, exportDiagramSvg, exportDiagramJson } from './exporter.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PAGE_SIZE = 12;

const publicThumbnailCache = new Map();
let portalEl = null;
let activeKebabBtn = null;
let publicChromeBound = false;

function ensureKebabPortal() {
    if (portalEl && document.body.contains(portalEl)) {
        return portalEl;
    }
    portalEl = document.getElementById('nm-public-kebab-portal');
    if (!portalEl) {
        portalEl = document.createElement('div');
        portalEl.id = 'nm-public-kebab-portal';
        portalEl.className = 'nm-dropdown-menu nm-kebab-portal';
        portalEl.setAttribute('role', 'menu');
        portalEl.hidden = true;
        portalEl.addEventListener('click', (e) => e.stopPropagation());
        document.body.appendChild(portalEl);
    }
    return portalEl;
}

export function formatPublicDate(iso) {
    if (!iso) return '-';
    try {
        return new Date(iso).toLocaleString(getLang() === 'en-US' ? 'en-US' : 'zh-TW', {
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
        });
    } catch {
        return iso;
    }
}

export function closePublicMenus() {
    if (portalEl) {
        portalEl.hidden = true;
        portalEl.replaceChildren();
    }
    if (activeKebabBtn) {
        activeKebabBtn.setAttribute('aria-expanded', 'false');
        activeKebabBtn = null;
    }
    document.querySelectorAll('.nm-dropdown-menu').forEach(m => { m.hidden = true; });
    document.querySelectorAll('[aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
}

function positionKebabPortal(triggerBtn, menuEl) {
    const pad = 8;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const btnRect = triggerBtn.getBoundingClientRect();

    menuEl.style.maxHeight = `${Math.max(140, vh - pad * 2)}px`;
    menuEl.style.left = '0px';
    menuEl.style.top = '0px';
    menuEl.style.visibility = 'hidden';
    menuEl.hidden = false;

    const menuRect = menuEl.getBoundingClientRect();
    const menuW = menuRect.width || 190;
    const menuH = Math.min(menuRect.height || 220, vh - pad * 2);

    // Align right edge with trigger button, then clamp safely inside viewport
    let left = btnRect.right - menuW;
    if (left < pad) left = pad;
    if (left + menuW > vw - pad) left = Math.max(pad, vw - menuW - pad);

    const spaceBelow = vh - btnRect.bottom - pad - gap;
    const spaceAbove = btnRect.top - pad - gap;
    let top;
    if (spaceBelow >= menuH || spaceBelow >= spaceAbove) {
        top = btnRect.bottom + gap;
        if (top + menuH > vh - pad) {
            top = Math.max(pad, vh - menuH - pad);
        }
    } else {
        top = btnRect.top - menuH - gap;
        if (top < pad) {
            top = pad;
        }
    }

    menuEl.style.left = `${Math.round(left)}px`;
    menuEl.style.top = `${Math.round(top)}px`;
    menuEl.style.visibility = '';
}

function openKebabPortal(triggerBtn, item, { modals, onChanged }) {
    const shareUrl = `/share/${encodeURIComponent(item.shareToken)}`;
    const menu = ensureKebabPortal();
    menu.replaceChildren();

    const addMenuItem = (label, onClick, extraClass = '') => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `nm-menu-item ${extraClass}`.trim();
        btn.setAttribute('role', 'menuitem');
        btn.textContent = label;
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            closePublicMenus();
            await onClick();
        });
        menu.appendChild(btn);
    };

    const addMenuLink = (label, href) => {
        const a = document.createElement('a');
        a.className = 'nm-menu-item';
        a.setAttribute('role', 'menuitem');
        a.href = href;
        a.textContent = label;
        a.addEventListener('click', (e) => {
            e.stopPropagation();
            closePublicMenus();
        });
        menu.appendChild(a);
    };

    addMenuLink(t('explore.menuView'), shareUrl);
    if (item.author?.slug) {
        addMenuLink(t('explore.menuAuthorProfile'), `/u/${encodeURIComponent(item.author.slug)}`);
    }

    const sep1 = document.createElement('div');
    sep1.className = 'nm-menu-sep';
    menu.appendChild(sep1);

    if (item.allowPublicDownload) {
        addMenuItem(t('nav.downloadPng'), () => runPublicDownload(item, 'png'));
        addMenuItem(t('nav.downloadSvg'), () => runPublicDownload(item, 'svg'));
        addMenuItem(t('nav.downloadJson'), () => runPublicDownload(item, 'json'));
    }

    addMenuItem(t('explore.menuFork'), () => runPublicFork(item));
    addMenuItem(t('explore.menuCopyLink'), async () => {
        const fullUrl = `${window.location.origin}${shareUrl}`;
        try {
            await navigator.clipboard.writeText(fullUrl);
            showToast(t('share.copiedLink'), 'success');
        } catch {
            showToast(fullUrl, 'info');
        }
    });

    if (item.isOwner) {
        const sep2 = document.createElement('div');
        sep2.className = 'nm-menu-sep';
        menu.appendChild(sep2);

        addMenuLink(t('explore.menuEdit'), `/editor/${item.id}`);
        addMenuItem(t('explore.menuUnlist'), () => {
            if (modals) {
                modals.openConfirm({
                    title: t('explore.menuUnlist'),
                    message: t('explore.unlistConfirm', { title: item.title }),
                    confirmText: t('explore.menuUnlist'),
                    danger: true,
                    onConfirm: async () => {
                        try {
                            await apiRequest(`/api/public/diagrams/${item.id}/unlist`, { method: 'POST' });
                            publicThumbnailCache.delete(item.id);
                            showToast(t('explore.unlistSuccess'), 'success');
                            await onChanged?.();
                        } catch (err) {
                            showToast(err.message || t('err.UNKNOWN'), 'error');
                        }
                    }
                });
            }
        }, 'nm-menu-danger');
    }

    activeKebabBtn = triggerBtn;
    triggerBtn.setAttribute('aria-expanded', 'true');
    positionKebabPortal(triggerBtn, menu);
}

export function buildPublicThumbnailSvg(thumbData, uniqueKey = 'pub') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'nm-thumb-svg');
    svg.setAttribute('xmlns', SVG_NS);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

    const nodes = thumbData?.nodes || [];
    const edges = thumbData?.edges || [];

    if (nodes.length === 0) {
        svg.setAttribute('viewBox', '0 0 240 120');
        const txt = document.createElementNS(SVG_NS, 'text');
        txt.setAttribute('x', '120');
        txt.setAttribute('y', '64');
        txt.setAttribute('text-anchor', 'middle');
        txt.setAttribute('fill', 'currentColor');
        txt.setAttribute('opacity', '0.35');
        txt.setAttribute('font-size', '12');
        txt.textContent = t('diagrams.emptyThumb');
        svg.appendChild(txt);
        return svg;
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const nodeById = new Map();
    for (const n of nodes) {
        nodeById.set(n.id, n);
        minX = Math.min(minX, n.posX);
        minY = Math.min(minY, n.posY);
        maxX = Math.max(maxX, n.posX + n.width);
        maxY = Math.max(maxY, n.posY + n.height);
    }

    const pad = 28;
    const w = Math.max(120, (maxX - minX) + pad * 2);
    const h = Math.max(80, (maxY - minY) + pad * 2);
    svg.setAttribute('viewBox', `${minX - pad} ${minY - pad} ${w} ${h}`);

    const defs = document.createElementNS(SVG_NS, 'defs');
    svg.appendChild(defs);

    if (thumbData.backgroundColor && thumbData.backgroundColor !== 'transparent' && thumbData.backgroundColor !== 'none') {
        const bg = document.createElementNS(SVG_NS, 'rect');
        bg.setAttribute('x', String(minX - pad));
        bg.setAttribute('y', String(minY - pad));
        bg.setAttribute('width', String(w));
        bg.setAttribute('height', String(h));
        bg.setAttribute('fill', thumbData.backgroundColor);
        svg.appendChild(bg);
    }

    for (const e of edges) {
        const s = nodeById.get(e.sourceNodeId);
        const tg = nodeById.get(e.targetNodeId);
        if (!s || !tg) continue;
        const sx = s.posX + s.width / 2;
        const sy = s.posY + s.height / 2;
        const tx = tg.posX + tg.width / 2;
        const ty = tg.posY + tg.height / 2;
        const path = document.createElementNS(SVG_NS, 'path');
        let dStr = `M ${sx} ${sy} L ${tx} ${ty}`;
        if (e.waypointsJson) {
            try {
                const pts = JSON.parse(e.waypointsJson);
                if (Array.isArray(pts) && pts.length > 0) {
                    dStr = `M ${sx} ${sy} ` + pts.map(p => `L ${p.x} ${p.y}`).join(' ') + ` L ${tx} ${ty}`;
                }
            } catch {}
        }
        path.setAttribute('d', dStr);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', e.color || '#94a3b8');
        path.setAttribute('stroke-width', '3');
        path.setAttribute('stroke-linecap', 'round');
        svg.appendChild(path);
    }

    const safePrefix = String(uniqueKey).replace(/[^a-zA-Z0-9_-]/g, '');
    nodes.forEach((n, idx) => {
        const shape = n.shape || 'rounded';
        let el;
        if (shape === 'ellipse') {
            el = document.createElementNS(SVG_NS, 'ellipse');
            el.setAttribute('cx', String(n.posX + n.width / 2));
            el.setAttribute('cy', String(n.posY + n.height / 2));
            el.setAttribute('rx', String(n.width / 2));
            el.setAttribute('ry', String(n.height / 2));
        } else if (shape === 'diamond') {
            el = document.createElementNS(SVG_NS, 'polygon');
            const cx = n.posX + n.width / 2;
            const cy = n.posY + n.height / 2;
            el.setAttribute('points', `${cx},${n.posY} ${n.posX + n.width},${cy} ${cx},${n.posY + n.height} ${n.posX},${cy}`);
        } else {
            el = document.createElementNS(SVG_NS, 'rect');
            el.setAttribute('x', String(n.posX));
            el.setAttribute('y', String(n.posY));
            el.setAttribute('width', String(n.width));
            el.setAttribute('height', String(n.height));
            const r = shape === 'pill' ? Math.min(n.width, n.height) / 2 : (shape === 'rect' ? 0 : (n.borderRadius ?? 8));
            el.setAttribute('rx', String(r));
        }
        const fill = (!n.fillColor || n.fillColor === 'transparent' || n.fillColor === 'none') ? 'none' : n.fillColor;
        el.setAttribute('fill', fill);
        el.setAttribute('stroke', n.borderColor || '#38bdf8');
        el.setAttribute('stroke-width', '3');
        svg.appendChild(el);

        const rawTitle = (n.title || '').trim();
        if (rawTitle && n.width >= 30 && n.height >= 20) {
            const clipId = `nm-pub-th-${safePrefix}-${idx}`;
            const cp = document.createElementNS(SVG_NS, 'clipPath');
            cp.setAttribute('id', clipId);
            const cr = document.createElementNS(SVG_NS, 'rect');
            cr.setAttribute('x', String(n.posX + 5));
            cr.setAttribute('y', String(n.posY + 3));
            cr.setAttribute('width', String(Math.max(10, n.width - 10)));
            cr.setAttribute('height', String(Math.max(10, n.height - 6)));
            cp.appendChild(cr);
            defs.appendChild(cp);

            const fs = Math.max(11, Math.min(34, Number(n.fontSize) || 14, n.height * 0.48));
            const txt = document.createElementNS(SVG_NS, 'text');
            txt.setAttribute('x', String(n.posX + n.width / 2));
            txt.setAttribute('y', String(n.posY + n.height / 2 + fs * 0.35));
            txt.setAttribute('text-anchor', 'middle');
            txt.setAttribute('fill', n.textColor || '#f1f5f9');
            txt.setAttribute('font-size', String(fs));
            txt.setAttribute('font-weight', '600');
            txt.setAttribute('clip-path', `url(#${clipId})`);
            txt.textContent = rawTitle;
            svg.appendChild(txt);
        }
    });

    return svg;
}

async function loadPublicThumbnailInto(diagramId, containerEl) {
    if (publicThumbnailCache.has(diagramId)) {
        containerEl.replaceChildren(buildPublicThumbnailSvg(publicThumbnailCache.get(diagramId), diagramId));
        return;
    }
    try {
        const data = await apiRequest(`/api/public/diagrams/${diagramId}/thumbnail`, { skipAuthRedirect: true });
        publicThumbnailCache.set(diagramId, data);
        containerEl.replaceChildren(buildPublicThumbnailSvg(data, diagramId));
    } catch {
        // Ignore thumbnail error silently
    }
}

async function runPublicDownload(item, format) {
    if (!item.allowPublicDownload) {
        showToast(t('explore.downloadDisabled'), 'warning');
        return;
    }
    try {
        const detail = await apiRequest(`/api/share/${encodeURIComponent(item.shareToken)}`, { skipAuthRedirect: true });
        if (format === 'svg') {
            await exportDiagramSvg(detail);
        } else if (format === 'json') {
            exportDiagramJson(detail);
        } else {
            await exportDiagramToPng(detail);
        }
    } catch (err) {
        showToast(err.message || t('err.UNKNOWN'), 'error');
    }
}

async function runPublicFork(item) {
    const isAuth = document.body.dataset.authenticated === 'true';
    if (!isAuth) {
        const ret = encodeURIComponent(`/share/${item.shareToken}`);
        window.location.href = `/login?returnUrl=${ret}`;
        return;
    }
    try {
        const suffix = t('diagram.copySuffix');
        const created = await apiRequest(`/api/public/diagrams/${item.id}/fork?copySuffix=${encodeURIComponent(suffix)}`, {
            method: 'POST'
        });
        showToast(t('explore.forkSuccess'), 'success');
        window.location.href = `/editor/${created.id}`;
    } catch (err) {
        if (err.status === 401) {
            const ret = encodeURIComponent(`/share/${item.shareToken}`);
            window.location.href = `/login?returnUrl=${ret}`;
            return;
        }
        showToast(err.message || t('err.UNKNOWN'), 'error');
    }
}

export function renderPublicDiagramCard(item, { modals, onChanged, showAuthor = true } = {}) {
    const card = document.createElement('article');
    card.className = 'nm-diagram-card nm-explore-card';

    const shareUrl = `/share/${encodeURIComponent(item.shareToken)}`;
    card.addEventListener('click', () => {
        window.location.href = shareUrl;
    });

    const thumbBox = document.createElement('div');
    thumbBox.className = 'nm-card-thumb nm-explore-card-thumb';
    loadPublicThumbnailInto(item.id, thumbBox);

    const body = document.createElement('div');
    body.className = 'nm-card-body nm-explore-card-body';

    const topRow = document.createElement('div');
    topRow.className = 'nm-explore-card-head';

    const titleEl = document.createElement('h3');
    titleEl.className = 'nm-explore-card-title';
    titleEl.textContent = item.title || 'NodeMind';
    titleEl.title = item.title || '';

    // Trigger-only 3-dot button; actual menu renders in document.body Portal (zero clipping / zero stacking conflict)
    const kebabBtn = document.createElement('button');
    kebabBtn.type = 'button';
    kebabBtn.className = 'nm-icon-btn nm-kebab-btn';
    kebabBtn.dataset.kebabDiagramId = String(item.id);
    kebabBtn.setAttribute('aria-haspopup', 'menu');
    kebabBtn.setAttribute('aria-expanded', 'false');
    kebabBtn.setAttribute('aria-label', t('explore.moreActions'));
    kebabBtn.title = t('explore.moreActions');
    kebabBtn.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="4.5" r="1.6" fill="currentColor"/><circle cx="10" cy="10" r="1.6" fill="currentColor"/><circle cx="10" cy="15.5" r="1.6" fill="currentColor"/></svg>';

    kebabBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isSameOpen = activeKebabBtn === kebabBtn && portalEl && !portalEl.hidden;
        closePublicMenus();
        if (!isSameOpen) {
            openKebabPortal(kebabBtn, item, { modals, onChanged });
        }
    });

    topRow.append(titleEl, kebabBtn);

    const desc = document.createElement('p');
    desc.className = 'nm-card-desc';
    desc.textContent = item.description || t('diagrams.noDescription');
    if (item.description) desc.title = item.description;

    const meta = document.createElement('div');
    meta.className = 'nm-card-meta';
    const timeVal = item.publishedAt || item.updatedAt;
    meta.textContent = `${t('diagrams.countsSummary', { nodes: item.nodeCount, edges: item.edgeCount })} · ${t('share.viewsCompact', { total: item.shareViewCount ?? 0, unique: item.shareUniqueUserViewCount ?? 0 })} · ${formatPublicDate(timeVal)}`;

    body.append(topRow, desc, meta);

    if (showAuthor && item.author) {
        const footer = document.createElement('div');
        footer.className = 'nm-explore-card-footer';

        const authorLink = document.createElement('a');
        authorLink.className = 'nm-author-chip';
        authorLink.href = `/u/${encodeURIComponent(item.author.slug || '')}`;
        authorLink.addEventListener('click', (e) => e.stopPropagation());

        const avatar = document.createElement('span');
        avatar.className = 'nm-avatar nm-avatar-xs';
        const displayName = item.author.displayName || 'NodeMind';
        const setInitial = () => {
            avatar.replaceChildren();
            avatar.textContent = displayName[0].toUpperCase();
        };
        if (item.author.avatarUrl) {
            const img = document.createElement('img');
            img.src = item.author.avatarUrl;
            img.alt = displayName;
            img.className = 'nm-avatar-img';
            img.referrerPolicy = 'no-referrer';
            img.addEventListener('error', setInitial);
            avatar.appendChild(img);
        } else {
            setInitial();
        }

        const nameSpan = document.createElement('span');
        nameSpan.className = 'nm-author-chip-name';
        nameSpan.textContent = displayName;

        authorLink.append(avatar, nameSpan);
        footer.appendChild(authorLink);
        body.appendChild(footer);
    }

    card.append(thumbBox, body);
    return card;
}

export function renderPaginationBar(navEl, { page, totalPages, totalCount, onPageChange }) {
    if (!navEl) return;
    navEl.replaceChildren();
    if (totalCount === 0 || totalPages <= 1) {
        navEl.hidden = true;
        return;
    }

    navEl.hidden = false;

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'nm-btn nm-btn-sm';
    prevBtn.textContent = t('explore.prevPage');
    prevBtn.disabled = page <= 1;
    prevBtn.addEventListener('click', () => onPageChange(page - 1));

    const pagesWrap = document.createElement('div');
    pagesWrap.className = 'nm-pagination-pages';

    const pageNumbers = [];
    const pushNum = (p) => { if (!pageNumbers.includes(p)) pageNumbers.push(p); };
    pushNum(1);
    for (let p = Math.max(2, page - 1); p <= Math.min(totalPages - 1, page + 1); p++) {
        pushNum(p);
    }
    if (totalPages > 1) pushNum(totalPages);
    pageNumbers.sort((a, b) => a - b);

    let prev = 0;
    for (const p of pageNumbers) {
        if (prev && p - prev > 1) {
            const dots = document.createElement('span');
            dots.className = 'nm-pagination-ellipsis';
            dots.textContent = '…';
            pagesWrap.appendChild(dots);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nm-btn nm-btn-sm nm-page-num-btn' + (p === page ? ' active' : '');
        btn.textContent = String(p);
        btn.setAttribute('aria-current', p === page ? 'page' : 'false');
        btn.disabled = p === page;
        btn.addEventListener('click', () => onPageChange(p));
        pagesWrap.appendChild(btn);
        prev = p;
    }

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'nm-btn nm-btn-sm';
    nextBtn.textContent = t('explore.nextPage');
    nextBtn.disabled = page >= totalPages;
    nextBtn.addEventListener('click', () => onPageChange(page + 1));

    const info = document.createElement('span');
    info.className = 'nm-pagination-info';
    info.textContent = t('explore.pageSummary', { page, totalPages, total: totalCount });

    navEl.append(prevBtn, pagesWrap, nextBtn, info);
}

export async function initPublicNavChrome() {
    if (!publicChromeBound) {
        publicChromeBound = true;
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.nm-dropdown') &&
                !e.target.closest('.nm-kebab-btn') &&
                !e.target.closest('#nm-public-kebab-portal')) {
                closePublicMenus();
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                closePublicMenus();
            }
        });

        window.addEventListener('scroll', (e) => {
            // Allow scrolling inside the portal itself on ultra-short viewports
            if (portalEl && (e.target === portalEl || portalEl.contains(e.target))) return;
            if (portalEl && !portalEl.hidden) {
                closePublicMenus();
            }
        }, { capture: true, passive: true });

        window.addEventListener('resize', () => {
            if (portalEl && !portalEl.hidden) {
                closePublicMenus();
            }
        });
    }

    const isAuth = document.body.dataset.authenticated === 'true';

    document.getElementById('btn-toggle-theme')?.addEventListener('click', async () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        const next = curr === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('nodemind_theme', next);
        const metaTheme = document.querySelector('meta[name="theme-color"]');
        if (metaTheme) metaTheme.setAttribute('content', next === 'light' ? '#ffffff' : '#0f172a');
        if (isAuth) {
            try { await apiRequest('/api/auth/preferences', { method: 'PATCH', body: { preferredTheme: next }, skipAuthRedirect: true }); } catch {}
        }
    });

    document.getElementById('btn-toggle-lang')?.addEventListener('click', async () => {
        const next = getLang() === 'zh-TW' ? 'en-US' : 'zh-TW';
        setLang(next);
        if (isAuth) {
            try { await apiRequest('/api/auth/preferences', { method: 'PATCH', body: { preferredLanguage: next }, skipAuthRedirect: true }); } catch {}
        }
    });

    if (isAuth) {
        try {
            const me = await apiRequest('/api/auth/me', { skipAuthRedirect: true });
            if (me?.authenticated && me.user) {
                const u = me.user;
                const shown = u.displayName || u.username || '?';
                const av = document.getElementById('account-avatar');
                const un = document.getElementById('account-username');
                const em = document.getElementById('account-email');
                if (un) un.textContent = shown;
                if (em) em.textContent = u.email || '';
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
                        img.addEventListener('error', () => {
                            av.replaceChildren();
                            av.textContent = shown[0].toUpperCase();
                        });
                        av.appendChild(img);
                    } else {
                        av.textContent = shown[0].toUpperCase();
                    }
                }
            }
        } catch {
            // Ignore nav user hydrate error on public pages
        }
    }
}

// =============================================================================
// Explore Page Controller (runs only when data-page="explore")
// =============================================================================
function initExplorePage() {
    const shell = document.querySelector('[data-page="explore"]');
    if (!shell) return;

    const modals = new ModalManager();
    const searchInput = document.getElementById('explore-search');
    const sortSelect = document.getElementById('explore-sort');
    const clearBtn = document.getElementById('btn-explore-clear');
    const statusEl = document.getElementById('explore-status-summary');
    const gridEl = document.getElementById('explore-grid');
    const paginationEl = document.getElementById('explore-pagination');

    let state = {
        q: '',
        sort: 'published',
        page: 1
    };
    let lastResponse = null;
    let searchTimer = null;
    let reqSeq = 0;

    function readStateFromUrl() {
        const params = new URLSearchParams(window.location.search);
        const q = (params.get('q') || '').trim();
        const rawSort = (params.get('sort') || 'published').trim().toLowerCase();
        const sort = ['published', 'updated', 'title'].includes(rawSort) ? rawSort : 'published';
        const rawPage = parseInt(params.get('page') || '1', 10);
        const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
        state = { q, sort, page };
        if (searchInput) searchInput.value = q;
        if (sortSelect) sortSelect.value = sort;
        updateClearButton();
    }

    function writeStateToUrl() {
        const params = new URLSearchParams();
        if (state.q) params.set('q', state.q);
        if (state.sort && state.sort !== 'published') params.set('sort', state.sort);
        if (state.page > 1) params.set('page', String(state.page));
        const qs = params.toString();
        const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
        window.history.replaceState(null, '', nextUrl);
        updateClearButton();
    }

    function updateClearButton() {
        if (!clearBtn) return;
        clearBtn.hidden = !(state.q || state.sort !== 'published');
    }

    function renderResponse(data) {
        closePublicMenus();
        lastResponse = data;
        if (!gridEl) return;
        gridEl.replaceChildren();

        if (statusEl) {
            statusEl.textContent = data.totalCount > 0
                ? t('explore.resultCount', { count: data.totalCount })
                : '';
        }

        if (!data.items || data.items.length === 0) {
            gridEl.className = 'nm-mgr-empty-wrap';
            const empty = document.createElement('div');
            empty.className = 'nm-empty-state';
            const h = document.createElement('h3');
            h.textContent = state.q ? t('explore.noResults') : t('explore.emptyGallery');
            const p = document.createElement('p');
            p.textContent = state.q ? t('explore.noResultsDesc') : t('explore.emptyGalleryDesc');
            empty.append(h, p);
            gridEl.appendChild(empty);
            renderPaginationBar(paginationEl, { page: 1, totalPages: 1, totalCount: 0, onPageChange: () => {} });
            return;
        }

        gridEl.className = 'nm-mgr-grid nm-explore-grid';
        for (const item of data.items) {
            gridEl.appendChild(renderPublicDiagramCard(item, {
                modals,
                showAuthor: true,
                onChanged: () => fetchGallery()
            }));
        }

        renderPaginationBar(paginationEl, {
            page: data.page,
            totalPages: data.totalPages,
            totalCount: data.totalCount,
            onPageChange: (nextPage) => {
                closePublicMenus();
                state.page = nextPage;
                writeStateToUrl();
                fetchGallery();
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        });
    }

    async function fetchGallery() {
        closePublicMenus();
        const mySeq = ++reqSeq;
        if (gridEl && !lastResponse) {
            gridEl.className = 'nm-mgr-empty-wrap';
            const loading = document.createElement('div');
            loading.className = 'nm-empty-state';
            loading.textContent = t('nav.loading');
            gridEl.replaceChildren(loading);
        }

        const params = new URLSearchParams();
        if (state.q) params.set('q', state.q);
        params.set('sort', state.sort);
        params.set('page', String(state.page));
        params.set('pageSize', String(PAGE_SIZE));

        try {
            const data = await apiRequest(`/api/public/diagrams?${params.toString()}`, { skipAuthRedirect: true });
            if (mySeq !== reqSeq) return;
            state.page = data.page;
            writeStateToUrl();
            renderResponse(data);
        } catch (err) {
            if (mySeq !== reqSeq) return;
            showToast(err.message || t('err.UNKNOWN'), 'error');
        }
    }

    searchInput?.addEventListener('input', (e) => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            state.q = e.target.value.trim();
            state.page = 1;
            writeStateToUrl();
            fetchGallery();
        }, 300);
    });

    sortSelect?.addEventListener('change', (e) => {
        state.sort = e.target.value;
        state.page = 1;
        writeStateToUrl();
        fetchGallery();
    });

    clearBtn?.addEventListener('click', () => {
        state = { q: '', sort: 'published', page: 1 };
        if (searchInput) searchInput.value = '';
        if (sortSelect) sortSelect.value = 'published';
        writeStateToUrl();
        fetchGallery();
    });

    window.addEventListener('popstate', () => {
        readStateFromUrl();
        fetchGallery();
    });

    onLangChange(() => {
        if (lastResponse) renderResponse(lastResponse);
    });

    applyI18n(document);
    initPublicNavChrome();
    readStateFromUrl();
    fetchGallery();
}

document.addEventListener('DOMContentLoaded', initExplorePage);
