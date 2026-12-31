import { applyI18n, getLang, setLang, onLangChange, t } from './i18n.js';
import { apiRequest, showToast } from './api.js';
import { ModalManager } from './modals.js';
import { exportDiagramJson, exportDiagramSvg, exportDiagramToPng } from './exporter.js';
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
        const setInitial = () => { av.textContent = (shown || '?')[0].toUpperCase(); };
        if (u.avatarFileName) {
            av.textContent = '';
            const img = document.createElement('img');
            img.src = `/api/auth/avatar/${encodeURIComponent(u.avatarFileName)}`;
            img.alt = shown;
            img.className = 'nm-avatar-img';
            img.onerror = setInitial;
            av.appendChild(img);
        } else if (u.googlePictureUrl) {
            av.textContent = '';
            const img = document.createElement('img');
            img.src = u.googlePictureUrl;
            img.alt = shown;
            img.className = 'nm-avatar-img';
            img.referrerPolicy = 'no-referrer';
            img.onerror = setInitial;
            av.appendChild(img);
        } else {
            setInitial();
        }
    }
    if (un) un.textContent = shown;
    if (em) em.textContent = u.email;
}

function closeAllDropdownMenus() {
    document.querySelectorAll('.nm-dropdown-menu').forEach(m => { m.hidden = true; });
    document.querySelectorAll('[aria-haspopup="menu"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
}

// Req 10: Mini SVG thumbnail now renders top-level node text safely inside <clipPath> (stickies excluded!)
function buildMiniThumbnailSvg(thumb, diagramKey = 't') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'nm-thumb-svg');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

    const visibleNodes = (thumb?.nodes || []).filter(n => n.nodeType !== 'sticky');

    if (!thumb || visibleNodes.length === 0) {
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

    const byId = new Map(visibleNodes.map(n => [n.id, n]));
    const visibleEdges = (thumb.edges || []).filter(e => byId.has(e.sourceNodeId) && byId.has(e.targetNodeId));

    const bbox = computeNodesBoundingBox(visibleNodes, visibleEdges);
    svg.setAttribute('viewBox', `${bbox.x} ${bbox.y} ${bbox.w} ${bbox.h}`);

    const defs = document.createElementNS(SVG_NS, 'defs');
    svg.appendChild(defs);

    if (thumb.backgroundColor) {
        const bg = document.createElementNS(SVG_NS, 'rect');
        bg.setAttribute('x', String(bbox.x));
        bg.setAttribute('y', String(bbox.y));
        bg.setAttribute('width', String(bbox.w));
        bg.setAttribute('height', String(bbox.h));
        bg.setAttribute('fill', thumb.backgroundColor);
        svg.appendChild(bg);
    }

    for (const e of visibleEdges) {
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

    const safePrefix = String(diagramKey).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
    const sorted = visibleNodes.slice().sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    sorted.forEach((n, idx) => {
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

        // Render centered node text safely clipped to node box
        const rawTitle = (n.title || '').trim();
        if (rawTitle && n.width >= 30 && n.height >= 20) {
            const clipId = `nm-th-${safePrefix}-${idx}`;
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

        // Show crisp emerald check indicator on checked root nodes in thumbnails
        if (n.isChecked && n.width >= 30 && n.height >= 24) {
            const cSize = Math.min(16, Math.max(10, Math.min(n.width, n.height) * 0.24));
            const cx = n.posX + n.width - cSize - 6;
            const cy = n.posY + n.height - cSize - 6;
            const box = document.createElementNS(SVG_NS, 'rect');
            box.setAttribute('x', String(cx));
            box.setAttribute('y', String(cy));
            box.setAttribute('width', String(cSize));
            box.setAttribute('height', String(cSize));
            box.setAttribute('rx', '3.5');
            box.setAttribute('fill', '#10b981');
            svg.appendChild(box);
            const tick = document.createElementNS(SVG_NS, 'path');
            tick.setAttribute('d', `M ${cx + cSize * 0.22} ${cy + cSize * 0.52} L ${cx + cSize * 0.42} ${cy + cSize * 0.72} L ${cx + cSize * 0.78} ${cy + cSize * 0.3}`);
            tick.setAttribute('fill', 'none');
            tick.setAttribute('stroke', '#ffffff');
            tick.setAttribute('stroke-width', '2');
            tick.setAttribute('stroke-linecap', 'round');
            tick.setAttribute('stroke-linejoin', 'round');
            svg.appendChild(tick);
        }
    });

    return svg;
}

async function loadThumbnailInto(diagramId, containerEl) {
    if (thumbnailCache.has(diagramId)) {
        containerEl.replaceChildren(buildMiniThumbnailSvg(thumbnailCache.get(diagramId), diagramId));
        return;
    }
    try {
        const data = await apiRequest(`/api/diagrams/${diagramId}/thumbnail`);
        thumbnailCache.set(diagramId, data);
        containerEl.replaceChildren(buildMiniThumbnailSvg(data, diagramId));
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

async function runDiagramExport(item, format) {
    try {
        const detail = await apiRequest(`/api/diagrams/${item.id}`);
        if (format === 'png') {
            await exportDiagramToPng(detail);
        } else if (format === 'svg') {
            await exportDiagramSvg(detail);
        } else {
            exportDiagramJson(detail);
        }
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function runDuplicateDiagram(item) {
    try {
        await apiRequest(`/api/diagrams/${item.id}/duplicate?suffix=${encodeURIComponent(t('diagram.copySuffix'))}`, { method: 'POST' });
        showToast(t('diagram.duplicated'), 'success');
        await reloadList();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openDeleteDiagramConfirm(item) {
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
}

// Req 15 & 16: Visually unified single-body split download button (2 real <button>s, default = PNG, dropdown = PNG/SVG/JSON)
function buildSplitDownloadControl(item) {
    const wrap = document.createElement('div');
    wrap.className = 'nm-split-wrap nm-split-sm';

    const face = document.createElement('div');
    face.className = 'nm-split-face';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'nm-split-main nm-btn nm-btn-sm';
    mainBtn.title = t('nav.downloadPng');
    mainBtn.textContent = t('nav.download');
    mainBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAllDropdownMenus();
        runDiagramExport(item, 'png');
    });

    const caretBtn = document.createElement('button');
    caretBtn.type = 'button';
    caretBtn.className = 'nm-split-caret nm-btn nm-btn-sm';
    caretBtn.setAttribute('aria-haspopup', 'menu');
    caretBtn.setAttribute('aria-expanded', 'false');
    caretBtn.title = t('nav.downloadOptions');
    caretBtn.innerHTML = '<svg viewBox="0 0 12 12" width="10" height="10"><path d="M3 4.5l3 3.5 3-3.5z" fill="currentColor"/></svg>';

    const menu = document.createElement('div');
    menu.className = 'nm-dropdown-menu nm-dropdown-right nm-download-menu';
    menu.hidden = true;

    const addOption = (label, fmt) => {
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = 'nm-menu-item';
        opt.textContent = label;
        opt.addEventListener('click', (e) => {
            e.stopPropagation();
            closeAllDropdownMenus();
            runDiagramExport(item, fmt);
        });
        menu.appendChild(opt);
    };
    addOption(t('nav.downloadPng'), 'png');
    addOption(t('nav.downloadSvg'), 'svg');
    addOption(t('nav.downloadJson'), 'json');

    caretBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = menu.hidden;
        closeAllDropdownMenus();
        menu.hidden = !willOpen;
        caretBtn.setAttribute('aria-expanded', String(willOpen));
    });

    face.append(mainBtn, caretBtn);
    wrap.append(face, menu);
    return wrap;
}

function makeActionBtn(label, onClick, extraClass = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `nm-btn nm-btn-sm ${extraClass}`.trim();
    b.textContent = label;
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
}

// Req 16: Strict 2-row card button layout
// Row 1: Left [Rename] [Share]  |  Right [Download | ▾]
// Row 2: Left [⚠ Delete]       |  Right [Duplicate]
function buildCardActionRows(item) {
    const rows = document.createElement('div');
    rows.className = 'nm-card-actions-rows';

    // Row 1
    const row1 = document.createElement('div');
    row1.className = 'nm-card-actions-row';
    const row1Left = document.createElement('div');
    row1Left.className = 'nm-card-actions-group';

    if (item.role === 'owner' || item.role === 'editor') {
        row1Left.appendChild(makeActionBtn(t('diagrams.renameShort'), () => openRenameModal(item)));
    }
    if (item.role === 'owner') {
        row1Left.appendChild(makeActionBtn(t('diagrams.shareShort'), () => {
            modals.openSharePermissions(item.id, { onUpdated: () => reloadList() });
        }));
    }
    row1.append(row1Left, buildSplitDownloadControl(item));

    // Row 2
    const row2 = document.createElement('div');
    row2.className = 'nm-card-actions-row';
    const row2Left = document.createElement('div');
    row2Left.className = 'nm-card-actions-group';

    if (item.role === 'owner') {
        const delBtn = makeActionBtn(`⚠ ${t('common.delete')}`, () => openDeleteDiagramConfirm(item), 'nm-btn-danger-outline');
        row2Left.appendChild(delBtn);
    }

    const dupBtn = makeActionBtn(t('ring.duplicate'), () => runDuplicateDiagram(item));
    row2.append(row2Left, dupBtn);

    rows.append(row1, row2);
    return rows;
}

// v6 Item 4: List/Table actions split into 2 clean stacked rows matching card hierarchy (no horizontal scroll!)
function buildTableActions(item) {
    const rows = document.createElement('div');
    rows.className = 'nm-table-actions-rows';

    const row1 = document.createElement('div');
    row1.className = 'nm-table-actions-row';
    if (item.role === 'owner' || item.role === 'editor') {
        row1.appendChild(makeActionBtn(t('diagrams.renameShort'), () => openRenameModal(item)));
    }
    if (item.role === 'owner') {
        row1.appendChild(makeActionBtn(t('diagrams.shareShort'), () => {
            modals.openSharePermissions(item.id, { onUpdated: () => reloadList() });
        }));
    }
    row1.appendChild(buildSplitDownloadControl(item));

    const row2 = document.createElement('div');
    row2.className = 'nm-table-actions-row';
    if (item.role === 'owner') {
        row2.appendChild(makeActionBtn(`⚠ ${t('common.delete')}`, () => openDeleteDiagramConfirm(item), 'nm-btn-danger-outline'));
    }
    row2.appendChild(makeActionBtn(t('ring.duplicate'), () => runDuplicateDiagram(item)));

    rows.append(row1, row2);
    return rows;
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
        table.className = 'nm-table nm-table-fixed';

        const colgroup = document.createElement('colgroup');
        ['32%', '14%', '11%', '14%', '29%'].forEach(w => {
            const c = document.createElement('col');
            c.style.width = w;
            colgroup.appendChild(c);
        });
        table.appendChild(colgroup);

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
            tdTitle.className = 'nm-table-title-cell';
            const titleLine = document.createElement('div');
            titleLine.className = 'nm-table-title-line';
            const strong = document.createElement('strong');
            strong.className = 'nm-table-title-text';
            strong.textContent = item.title;
            strong.title = item.title;
            titleLine.appendChild(strong);
            if (item.isListedInGallery) {
                const gal = document.createElement('span');
                gal.className = 'nm-role-badge nm-role-gallery';
                gal.textContent = t('diagrams.galleryBadge');
                titleLine.appendChild(gal);
            } else if (item.isPublic) {
                const pub = document.createElement('span');
                pub.className = 'nm-role-badge nm-role-public';
                pub.textContent = t('diagrams.publicBadge');
                titleLine.appendChild(pub);
            }
            tdTitle.appendChild(titleLine);
            if (item.description) {
                const sub = document.createElement('div');
                sub.className = 'nm-table-desc';
                sub.textContent = item.description;
                sub.title = item.description;
                tdTitle.appendChild(sub);
            }

            const tdRole = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = 'nm-role-badge' + (item.role === 'viewer' ? ' nm-role-viewer' : '');
            badge.textContent = item.role === 'owner' ? roleLabel('owner') : `${roleLabel(item.role)} · ${item.ownerUsername}`;
            tdRole.appendChild(badge);

            const tdCounts = document.createElement('td');
            const countsText = t('diagrams.countsSummary', { nodes: item.nodeCount, edges: item.edgeCount });
            if (item.isPublic || (item.shareViewCount || 0) > 0) {
                const line1 = document.createElement('div');
                line1.textContent = countsText;
                const line2 = document.createElement('div');
                line2.className = 'nm-table-desc';
                line2.textContent = t('share.viewsCompact', { total: item.shareViewCount ?? 0, unique: item.shareUniqueUserViewCount ?? 0 });
                tdCounts.append(line1, line2);
            } else {
                tdCounts.textContent = countsText;
            }

            const tdUpdated = document.createElement('td');
            tdUpdated.textContent = formatDateTime(item.updatedAt);

            const tdAct = document.createElement('td');
            tdAct.appendChild(buildTableActions(item));

            tr.append(tdTitle, tdRole, tdCounts, tdUpdated, tdAct);
            tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        container.appendChild(table);
        return;
    }

    // Card Grid View with Dynamic Root SVG Mini-Thumbnails (with Node Text) & 2-Row Actions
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
        titleEl.title = item.title;

        const badges = document.createElement('div');
        badges.className = 'nm-card-badges';
        const roleBadge = document.createElement('span');
        roleBadge.className = 'nm-role-badge' + (item.role === 'viewer' ? ' nm-role-viewer' : '');
        roleBadge.textContent = roleLabel(item.role);
        badges.appendChild(roleBadge);
        if (item.isListedInGallery) {
            const gal = document.createElement('span');
            gal.className = 'nm-role-badge nm-role-gallery';
            gal.textContent = t('diagrams.galleryBadge');
            badges.appendChild(gal);
        } else if (item.isPublic) {
            const pub = document.createElement('span');
            pub.className = 'nm-role-badge nm-role-public';
            pub.textContent = t('diagrams.publicBadge');
            badges.appendChild(pub);
        }
        topRow.append(titleEl, badges);

        const desc = document.createElement('p');
        desc.className = 'nm-card-desc';
        desc.textContent = item.description || t('diagrams.noDescription');
        if (item.description) desc.title = item.description;

        const meta = document.createElement('div');
        meta.className = 'nm-card-meta';
        const baseMeta = `${t('diagrams.countsSummary', { nodes: item.nodeCount, edges: item.edgeCount })} · ${formatDateTime(item.updatedAt)}`;
        const viewPart = (item.isPublic || (item.shareViewCount || 0) > 0)
            ? ` · ${t('share.viewsCompact', { total: item.shareViewCount ?? 0, unique: item.shareUniqueUserViewCount ?? 0 })}`
            : '';
        meta.textContent = baseMeta + viewPart;

        body.append(topRow, desc, meta, buildCardActionRows(item));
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
        if (!e.target.closest('.nm-dropdown') && !e.target.closest('.nm-split-wrap')) {
            closeAllDropdownMenus();
        }
    });

    document.getElementById('btn-toggle-theme')?.addEventListener('click', async () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        const next = curr === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem('nodemind_theme', next);
        const metaTheme = document.querySelector('meta[name="theme-color"]');
        if (metaTheme) metaTheme.setAttribute('content', next === 'light' ? '#ffffff' : '#0f172a');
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

    document.getElementById('btn-mgr-import-opendata')?.addEventListener('click', () => {
        modals.openOpenDataImport({
            canInsertCurrent: false,
            onCreateNew: async (built) => {
                try {
                    const payload = {
                        title: built.title,
                        description: t('opendata.importedDesc'),
                        gridEnabled: true,
                        gridSnapEnabled: true,
                        gridSize: 20,
                        gridStyle: 'dots',
                        defaultEdgeCurve: 'bezier',
                        defaultEdgeLineStyle: 'solid',
                        defaultEdgeArrowType: 'forward',
                        viewportX: 0,
                        viewportY: 0,
                        viewportZoom: 1,
                        nodes: built.nodes,
                        edges: built.edges
                    };
                    const created = await apiRequest('/api/diagrams/import', { method: 'POST', body: payload });
                    showToast(t('opendata.successNew', { count: built.nodes.length }), 'success');
                    window.location.href = `/editor/${created.id}`;
                } catch (err) {
                    showToast(err.message || t('err.UNKNOWN'), 'error');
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
            window.location.href = me?.code === 'SESSION_REPLACED' ? '/login?reason=replaced' : '/login';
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
