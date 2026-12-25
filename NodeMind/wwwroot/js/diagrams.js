import { applyI18n, getLang, setLang, onLangChange, t } from './i18n.js';
import { apiRequest, showToast } from './api.js';
import { ModalManager } from './modals.js';
import { exportDiagramJson } from './exporter.js';
import { computeNodesBoundingBox, parseWaypoints } from './geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const modals = new ModalManager();

let user = null;
let allDiagrams = [];
let activeTab = 'all';
let searchQuery = '';
let sortMode = 'updatedDesc';
let viewMode = 'grid'; // 'grid' | 'table'
const thumbnailCache = new Map();

function formatDateTime(iso) {
    if (!iso) return '-';
    try {
        return new Date(iso).toLocaleString(getLang() === 'en-US' ? 'en-US' : 'zh-TW', {
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
        });
    } catch {
        return iso;
    }
}

function renderNavAccount(u) {
    const av = document.getElementById('account-avatar');
    const un = document.getElementById('account-username');
    const em = document.getElementById('account-email');
    const shown = u.displayName || u.username;
    if (av) {
        if (u.avatarFileName) {
            av.textContent = '';
            const img = document.createElement('img');
            img.src = `/api/auth/avatar/${encodeURIComponent(u.avatarFileName)}`;
            img.alt = shown;
            img.className = 'nm-avatar-img';
            av.appendChild(img);
        } else {
            av.textContent = (shown || '?')[0].toUpperCase();
        }
    }
    if (un) un.textContent = shown;
    if (em) em.textContent = u.email;
}

function buildMiniThumbnailSvg(thumb) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'nm-thumb-svg');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

    if (!thumb || !thumb.nodes || thumb.nodes.length === 0) {
        svg.setAttribute('viewBox', '0 0 240 130');
        const txt = document.createElementNS(SVG_NS, 'text');
        txt.setAttribute('x', '120');
        txt.setAttribute('y', '69');
        txt.setAttribute('text-anchor', 'middle');
        txt.setAttribute('fill', 'var(--text-muted)');
        txt.setAttribute('font-size', '12');
        txt.textContent = t('diagrams.emptyThumb');
        svg.appendChild(txt);
        return svg;
    }

    const bbox = computeNodesBoundingBox(thumb.nodes, thumb.edges || []);
    svg.setAttribute('viewBox', `${bbox.x} ${bbox.y} ${bbox.w} ${bbox.h}`);

    if (thumb.backgroundColor) {
        const bg = document.createElementNS(SVG_NS, 'rect');
        bg.setAttribute('x', String(bbox.x));
        bg.setAttribute('y', String(bbox.y));
        bg.setAttribute('width', String(bbox.w));
        bg.setAttribute('height', String(bbox.h));
        bg.setAttribute('fill', thumb.backgroundColor);
        svg.appendChild(bg);
    }

    const byId = new Map(thumb.nodes.map(n => [n.id, n]));
    for (const e of thumb.edges || []) {
        const s = byId.get(e.sourceNodeId);
        const tg = byId.get(e.targetNodeId);
        if (!s || !tg) continue;
        const x1 = s.posX + s.width / 2;
        const y1 = s.posY + s.height / 2;
        const x2 = tg.posX + tg.width / 2;
        const y2 = tg.posY + tg.height / 2;
        const wps = parseWaypoints(e);
        const pts = [{ x: x1, y: y1 }, ...wps, { x: x2, y: y2 }];
        const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', e.color || '#94a3b8');
        path.setAttribute('stroke-width', '3');
        svg.appendChild(path);
    }

    const sorted = thumb.nodes.slice().sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    for (const n of sorted) {
        const shape = n.shape === 'container' ? 'rounded' : n.shape;
        let el;
        if (shape === 'ellipse') {
            el = document.createElementNS(SVG_NS, 'ellipse');
            el.setAttribute('cx', String(n.posX + n.width / 2));
            el.setAttribute('cy', String(n.posY + n.height / 2));
            el.setAttribute('rx', String(n.width / 2));
            el.setAttribute('ry', String(n.height / 2));
        } else if (shape === 'diamond') {
            el = document.createElementNS(SVG_NS, 'polygon');
            el.setAttribute('points', `${n.posX + n.width / 2},${n.posY} ${n.posX + n.width},${n.posY + n.height / 2} ${n.posX + n.width / 2},${n.posY + n.height} ${n.posX},${n.posY + n.height / 2}`);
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
    }

    return svg;
}

async function loadThumbnailInto(diagramId, containerEl) {
    if (thumbnailCache.has(diagramId)) {
        containerEl.replaceChildren(buildMiniThumbnailSvg(thumbnailCache.get(diagramId)));
        return;
    }
    try {
        const data = await apiRequest(`/api/diagrams/${diagramId}/thumbnail`);
        thumbnailCache.set(diagramId, data);
        containerEl.replaceChildren(buildMiniThumbnailSvg(data));
    } catch {
        // Ignore thumbnail error silently
    }
}

function getFilteredDiagrams() {
    const q = searchQuery.trim().toLowerCase();
    let list = allDiagrams.filter(d => {
        if (activeTab === 'owned' && d.role !== 'owner') return false;
        if (activeTab === 'shared' && d.role === 'owner') return false;
        if (activeTab === 'public' && !d.isPublic) return false;
        if (q) {
            const hay = `${d.title || ''} ${d.description || ''} ${d.ownerUsername || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    list = list.slice().sort((a, b) => {
        if (sortMode === 'titleAsc') return (a.title || '').localeCompare(b.title || '');
        if (sortMode === 'createdDesc') return new Date(b.createdAt) - new Date(a.createdAt);
        return new Date(b.updatedAt) - new Date(a.updatedAt);
    });
    return list;
}

function openRenameModal(item) {
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'nm-input';
    titleInput.value = item.title || '';
    titleInput.maxLength = 120;

    const descInput = document.createElement('textarea');
    descInput.className = 'nm-textarea';
    descInput.style.minHeight = '76px';
    descInput.maxLength = 500;
    descInput.value = item.description || '';

    const f1 = document.createElement('div');
    f1.className = 'nm-field';
    const l1 = document.createElement('label');
    l1.textContent = t('diagram.titleLabel');
    f1.append(l1, titleInput);

    const f2 = document.createElement('div');
    f2.className = 'nm-field';
    const l2 = document.createElement('label');
    l2.textContent = t('diagram.descLabel');
    f2.append(l2, descInput);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'nm-btn';
    cancelBtn.textContent = t('common.cancel');
    cancelBtn.addEventListener('click', () => modals.close());

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'nm-btn nm-btn-primary';
    saveBtn.textContent = t('common.save');
    saveBtn.addEventListener('click', async () => {
        const title = titleInput.value.trim();
        if (!title) return;
        try {
            const detail = await apiRequest(`/api/diagrams/${item.id}`);
            await apiRequest(`/api/diagrams/${item.id}/meta`, {
                method: 'PUT',
                body: {
                    title,
                    description: descInput.value.trim() || null,
                    backgroundColor: detail.backgroundColor,
                    gridEnabled: detail.gridEnabled,
                    gridSnapEnabled: detail.gridSnapEnabled,
                    gridSize: detail.gridSize,
                    gridStyle: detail.gridStyle,
                    defaultEdgeCurve: detail.defaultEdgeCurve,
                    defaultEdgeLineStyle: detail.defaultEdgeLineStyle,
                    defaultEdgeArrowType: detail.defaultEdgeArrowType,
                    allowPublicDownload: detail.allowPublicDownload
                }
            });
            modals.close();
            showToast(t('diagrams.updated'), 'success');
            await reloadList();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    modals.open(t('diagrams.renameAction'), [f1, f2], [cancelBtn, saveBtn]);
    setTimeout(() => { titleInput.focus(); titleInput.select(); }, 30);
}

function buildActionButtons(item) {
    const wrap = document.createElement('div');
    wrap.className = 'nm-mgr-actions';

    const addAction = (label, onClick, isDanger = false) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = isDanger ? 'nm-btn nm-btn-sm nm-btn-danger' : 'nm-btn nm-btn-sm';
        b.textContent = label;
        b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
        wrap.appendChild(b);
    };

    if (item.role === 'owner' || item.role === 'editor') {
        addAction(t('diagrams.renameShort'), () => openRenameModal(item));
    }
    if (item.role === 'owner') {
        addAction(t('diagrams.shareShort'), () => {
            modals.openSharePermissions(item.id, { onUpdated: () => reloadList() });
        });
    }
    addAction(t('ring.duplicate'), async () => {
        try {
            await apiRequest(`/api/diagrams/${item.id}/duplicate?suffix=${encodeURIComponent(t('diagram.copySuffix'))}`, { method: 'POST' });
            showToast(t('diagram.duplicated'), 'success');
            await reloadList();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
    addAction('JSON', async () => {
        try {
            const detail = await apiRequest(`/api/diagrams/${item.id}`);
            exportDiagramJson(detail);
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
    if (item.role === 'owner') {
        addAction(t('common.delete'), () => {
            modals.openConfirm({
                title: t('nav.deleteDiagram'),
                message: t('diagram.deleteConfirm', { title: item.title }),
                confirmText: t('common.delete'),
                danger: true,
                onConfirm: async () => {
                    try {
                        await apiRequest(`/api/diagrams/${item.id}`, { method: 'DELETE' });
                        thumbnailCache.delete(item.id);
                        showToast(t('diagram.deleted'), 'success');
                        await reloadList();
                    } catch (err) {
                        showToast(err.message, 'error');
                    }
                }
            });
        }, true);
    }

    return wrap;
}

function roleLabel(role) {
    if (role === 'owner') return t('nav.roleOwner');
    if (role === 'editor') return t('nav.roleEditor');
    return t('nav.roleViewer');
}

function renderList() {
    const container = document.getElementById('mgr-list-container');
    if (!container) return;
    container.replaceChildren();

    const items = getFilteredDiagrams();
    if (items.length === 0) {
        container.className = 'nm-mgr-empty-wrap';
        const empty = document.createElement('div');
        empty.className = 'nm-empty-state';
        const h = document.createElement('h3');
        h.textContent = t('nav.noDiagramsFound');
        empty.appendChild(h);
        container.appendChild(empty);
        return;
    }

    if (viewMode === 'table') {
        container.className = 'nm-mgr-table-wrap';
        const table = document.createElement('table');
        table.className = 'nm-table';

        const thead = document.createElement('thead');
        const hr = document.createElement('tr');
        [
            t('diagram.titleLabel'),
            t('diagrams.colRole'),
            t('diagrams.colCounts'),
            t('diagrams.colUpdated'),
            t('diagrams.colActions')
        ].forEach(col => {
            const th = document.createElement('th');
            th.textContent = col;
            hr.appendChild(th);
        });
        thead.appendChild(hr);
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        for (const item of items) {
            const tr = document.createElement('tr');
            tr.className = 'nm-table-row';
            tr.addEventListener('click', () => { window.location.href = `/editor/${item.id}`; });

            const tdTitle = document.createElement('td');
            const strong = document.createElement('strong');
            strong.textContent = item.title;
            tdTitle.appendChild(strong);
            if (item.isPublic) {
                const pub = document.createElement('span');
                pub.className = 'nm-role-badge nm-role-public';
                pub.style.marginLeft = '8px';
                pub.textContent = t('diagrams.publicBadge');
                tdTitle.appendChild(pub);
            }
            if (item.description) {
                const sub = document.createElement('div');
                sub.className = 'nm-help-text';
                sub.textContent = item.description;
                tdTitle.appendChild(sub);
            }

            const tdRole = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = 'nm-role-badge' + (item.role === 'viewer' ? ' nm-role-viewer' : '');
            badge.textContent = item.role === 'owner' ? roleLabel('owner') : `${roleLabel(item.role)} · ${item.ownerUsername}`;
            tdRole.appendChild(badge);

            const tdCounts = document.createElement('td');
            tdCounts.textContent = t('diagrams.countsSummary', { nodes: item.nodeCount, edges: item.edgeCount });

            const tdUpdated = document.createElement('td');
            tdUpdated.textContent = formatDateTime(item.updatedAt);

            const tdAct = document.createElement('td');
            tdAct.appendChild(buildActionButtons(item));

            tr.append(tdTitle, tdRole, tdCounts, tdUpdated, tdAct);
            tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        container.appendChild(table);
        return;
    }

    // Card Grid View with Dynamic Root SVG Mini-Thumbnails
    container.className = 'nm-mgr-grid';
    for (const item of items) {
        const card = document.createElement('article');
        card.className = 'nm-diagram-card';
        card.addEventListener('click', () => { window.location.href = `/editor/${item.id}`; });

        const thumbBox = document.createElement('div');
        thumbBox.className = 'nm-card-thumb';
        loadThumbnailInto(item.id, thumbBox);

        const body = document.createElement('div');
        body.className = 'nm-card-body';

        const topRow = document.createElement('div');
        topRow.className = 'nm-card-title-row';
        const titleEl = document.createElement('h3');
        titleEl.textContent = item.title;

        const badges = document.createElement('div');
        badges.className = 'nm-card-badges';
        const roleBadge = document.createElement('span');
        roleBadge.className = 'nm-role-badge' + (item.role === 'viewer' ? ' nm-role-viewer' : '');
        roleBadge.textContent = roleLabel(item.role);
        badges.appendChild(roleBadge);
        if (item.isPublic) {
            const pub = document.createElement('span');
            pub.className = 'nm-role-badge nm-role-public';
            pub.textContent = t('diagrams.publicBadge');
            badges.appendChild(pub);
        }
        topRow.append(titleEl, badges);

        const desc = document.createElement('p');
        desc.className = 'nm-card-desc';
        desc.textContent = item.description || t('diagrams.noDescription');

        const meta = document.createElement('div');
        meta.className = 'nm-card-meta';
        meta.textContent = `${t('diagrams.countsSummary', { nodes: item.nodeCount, edges: item.edgeCount })} · ${formatDateTime(item.updatedAt)}`;

        body.append(topRow, desc, meta, buildActionButtons(item));
        card.append(thumbBox, body);
        container.appendChild(card);
    }
}

async function reloadList() {
    allDiagrams = await apiRequest('/api/diagrams');
    renderList();
}

function bindEvents() {
    onLangChange(() => renderList());

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.nm-dropdown')) {
            document.querySelectorAll('.nm-dropdown-menu').forEach(m => { m.hidden = true; });
        }
    });

    // Account menu & Logout are handled by decoupled session-heartbeat.js

    document.getElementById('btn-toggle-theme')?.addEventListener('click', async () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        const next = curr === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('nodemind_theme', next);
        try { await apiRequest('/api/auth/preferences', { method: 'PATCH', body: { preferredTheme: next } }); } catch {}
    });

    document.getElementById('btn-toggle-lang')?.addEventListener('click', async () => {
        const next = getLang() === 'zh-TW' ? 'en-US' : 'zh-TW';
        setLang(next);
        try { await apiRequest('/api/auth/preferences', { method: 'PATCH', body: { preferredLanguage: next } }); } catch {}
    });

    document.querySelectorAll('#mgr-tabs .nm-tab').forEach(btn => {
        btn.addEventListener('click', () => {
            activeTab = btn.dataset.tab;
            document.querySelectorAll('#mgr-tabs .nm-tab').forEach(b => b.classList.toggle('active', b === btn));
            renderList();
        });
    });

    document.getElementById('mgr-search')?.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        renderList();
    });

    document.getElementById('mgr-sort')?.addEventListener('change', (e) => {
        sortMode = e.target.value;
        renderList();
    });

    document.getElementById('btn-view-grid')?.addEventListener('click', () => {
        viewMode = 'grid';
        document.getElementById('btn-view-grid')?.classList.add('active');
        document.getElementById('btn-view-table')?.classList.remove('active');
        renderList();
    });
    document.getElementById('btn-view-table')?.addEventListener('click', () => {
        viewMode = 'table';
        document.getElementById('btn-view-table')?.classList.add('active');
        document.getElementById('btn-view-grid')?.classList.remove('active');
        renderList();
    });

    document.getElementById('btn-mgr-create')?.addEventListener('click', () => {
        modals.openNewDiagram({
            onCreate: async (title, description, gridStyle, gridSize) => {
                try {
                    const created = await apiRequest('/api/diagrams', {
                        method: 'POST',
                        body: { title, description, gridStyle, gridSize }
                    });
                    showToast(t('diagram.created'), 'success');
                    window.location.href = `/editor/${created.id}`;
                } catch (err) {
                    showToast(err.message, 'error');
                }
            }
        });
    });

    document.getElementById('btn-mgr-import')?.addEventListener('click', () => {
        modals.openImportJson({
            canOverwrite: false,
            onImportNew: async (parsed) => {
                try {
                    const created = await apiRequest('/api/diagrams/import', { method: 'POST', body: parsed });
                    showToast(t('import.successNew'), 'success');
                    window.location.href = `/editor/${created.id}`;
                } catch (err) {
                    showToast(err.message, 'error');
                }
            }
        });
    });
}

async function init() {
    applyI18n(document);
    bindEvents();

    try {
        const me = await apiRequest('/api/auth/me');
        if (!me?.authenticated || !me.user) {
            window.location.href = '/login';
            return;
        }
        user = me.user;
        document.documentElement.setAttribute('data-theme', user.preferredTheme === 'light' ? 'light' : 'dark');
        localStorage.setItem('nodemind_theme', user.preferredTheme === 'light' ? 'light' : 'dark');
        setLang(user.preferredLanguage || 'zh-TW');
        renderNavAccount(user);
        await reloadList();
    } catch (err) {
        showToast(err.message || t('err.UNKNOWN'), 'error');
    }
}

document.addEventListener('DOMContentLoaded', init);
