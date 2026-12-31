import { applyI18n, getLang, setLang, onLangChange, t } from './i18n.js';
import { apiRequest, showToast, setSessionReplacedContext, handleSessionReplaced } from './api.js';
import { DiagramStore, createUuid } from './state.js';
import { getAncestorIds, getDescendantIds, isCircularNesting, snapValue, computeNodesBoundingBox, parseWaypoints, serializeWaypoints } from './geometry.js';
import { CanvasEngine } from './canvas.js';
import { OutlinePanel } from './outline.js';
import { ModalManager } from './modals.js';
import { ContextMenuManager } from './contextmenu.js';
import { exportDiagramJson, exportDiagramSvg, exportDiagramToPng } from './exporter.js';
import { CollapsibleHintController } from './hints.js';

const shell = document.getElementById('app-shell');
const isSharePage = shell?.dataset.page === 'share';
const shareToken = shell?.dataset.shareToken || null;
const initialDiagramIdFromPage = shell?.dataset.initialDiagramId || new URLSearchParams(window.location.search).get('diagramId') || null;

const store = new DiagramStore();
store.isPublicShare = isSharePage;
store.shareToken = shareToken;

const modals = new ModalManager();

function cloneSelectionPayload(rootNodeIds) {
    const d = store.diagram;
    if (!d) return null;
    const rawIds = Array.isArray(rootNodeIds) ? rootNodeIds : [rootNodeIds];
    const idSet = new Set(rawIds.filter(Boolean));
    if (idSet.size === 0) return null;

    // Filter to top-level ancestors within the selection to prevent duplicate subtree copies
    const topIds = [];
    for (const id of idSet) {
        const ancestors = getAncestorIds(d.nodes, id);
        let hasSelectedAncestor = false;
        for (const aid of ancestors) {
            if (idSet.has(aid)) {
                hasSelectedAncestor = true;
                break;
            }
        }
        if (!hasSelectedAncestor && d.nodes.some(n => n.id === id)) {
            topIds.push(id);
        }
    }
    if (topIds.length === 0) return null;

    const copyIds = new Set(topIds);
    for (const tid of topIds) {
        const node = d.nodes.find(n => n.id === tid);
        if (node?.nodeType === 'container') {
            for (const did of getDescendantIds(d.nodes, tid)) {
                copyIds.add(did);
            }
        }
    }
    const nodes = d.nodes.filter(n => copyIds.has(n.id)).map(n => JSON.parse(JSON.stringify(n)));
    const edges = d.edges
        .filter(e => copyIds.has(e.sourceNodeId) && copyIds.has(e.targetNodeId))
        .map(e => JSON.parse(JSON.stringify(e)));
    return { rootIds: topIds, rootId: topIds[0], nodes, edges };
}

function pasteSelectionIntoScope(payload, targetWorldX = null, targetWorldY = null, addCopySuffix = false) {
    if (!store.isEditMode() || !store.diagram || !payload) return [];
    const d = store.diagram;
    const rootIds = Array.isArray(payload.rootIds) && payload.rootIds.length > 0
        ? payload.rootIds
        : (payload.rootId ? [payload.rootId] : []);
    const rootIdSet = new Set(rootIds);
    if (rootIdSet.size === 0) return [];

    const idMap = new Map();
    for (const n of payload.nodes) idMap.set(n.id, createUuid());

    const topOrigNodes = payload.nodes.filter(n => rootIdSet.has(n.id));
    const topBox = computeNodesBoundingBox(topOrigNodes);

    let dx = 28;
    let dy = 28;
    if (targetWorldX !== null && targetWorldY !== null) {
        const desiredLeft = snapValue(targetWorldX - topBox.w / 2, d.gridSize, d.gridSnapEnabled, false);
        const desiredTop = snapValue(targetWorldY - topBox.h / 2, d.gridSize, d.gridSnapEnabled, false);
        dx = desiredLeft - topBox.x;
        dy = desiredTop - topBox.y;
    }

    let nextZ = store.getNextZIndex();
    const newRootIds = rootIds.map(id => idMap.get(id)).filter(Boolean);

    store.mutate(diag => {
        const newNodes = [];
        for (const orig of payload.nodes) {
            const clone = JSON.parse(JSON.stringify(orig));
            clone.id = idMap.get(orig.id);
            if (rootIdSet.has(orig.id)) {
                clone.parentNodeId = store.currentScopeParentId || null;
                clone.zIndex = nextZ++;
                clone.posX = orig.posX + dx;
                clone.posY = orig.posY + dy;
                if (addCopySuffix && rootIds.length === 1) {
                    clone.title = `${orig.title || ''} ${t('node.copySuffix')}`.trim();
                }
            } else {
                // Nested children preserve their own local coordinates unchanged!
                clone.parentNodeId = idMap.get(orig.parentNodeId) || null;
            }
            newNodes.push(clone);
        }

        const newEdges = payload.edges.map(e => {
            const cloneEdge = {
                ...JSON.parse(JSON.stringify(e)),
                id: createUuid(),
                sourceNodeId: idMap.get(e.sourceNodeId),
                targetNodeId: idMap.get(e.targetNodeId)
            };
            // Shift waypoints for edges directly between top-level pasted nodes
            if (rootIdSet.has(e.sourceNodeId) && rootIdSet.has(e.targetNodeId) && cloneEdge.waypointsJson) {
                const wps = parseWaypoints(cloneEdge);
                if (wps.length > 0) {
                    cloneEdge.waypointsJson = serializeWaypoints(wps.map(p => ({ x: p.x + dx, y: p.y + dy })));
                }
            }
            return cloneEdge;
        });

        diag.nodes.push(...newNodes);
        diag.edges.push(...newEdges);
    });

    if (newRootIds.length === 1) {
        store.selectNode(newRootIds[0]);
    } else if (newRootIds.length > 1) {
        store.selectNodes(newRootIds);
    }
    return newRootIds;
}

function duplicateNodeSubtree(rootNodeId) {
    const payload = cloneSelectionPayload([rootNodeId]);
    if (!payload) return;
    pasteSelectionIntoScope(payload, null, null, true);
}

function duplicateSelectedNodes() {
    const ids = store.getSelectedNodeIds();
    if (ids.length === 0) return;
    const payload = cloneSelectionPayload(ids);
    if (!payload) return;
    pasteSelectionIntoScope(payload, null, null, ids.length === 1);
}

function copyNodesToClipboard(nodeIds) {
    const payload = cloneSelectionPayload(nodeIds);
    if (!payload) return;
    store.clipboard = { mode: 'copy', ...payload };
    showToast(t('ctx.copiedNode'), 'info');
}

function cutNodesToClipboard(nodeIds) {
    const payload = cloneSelectionPayload(nodeIds);
    if (!payload) return;
    store.clipboard = { mode: 'cut', ...payload };
    const toRemove = new Set(payload.nodes.map(n => n.id));
    store.mutate(diag => {
        diag.edges = diag.edges.filter(e => !toRemove.has(e.sourceNodeId) && !toRemove.has(e.targetNodeId));
        diag.nodes = diag.nodes.filter(n => !toRemove.has(n.id));
    });
    store.clearSelection();
    showToast(t('ctx.cutNode'), 'info');
}

function pasteClipboard(worldX = null, worldY = null) {
    if (!store.clipboard) return;
    pasteSelectionIntoScope(store.clipboard, worldX, worldY, store.clipboard.mode === 'copy');
    if (store.clipboard.mode === 'cut') {
        store.clipboard = null;
    }
}

function adjustNodeZOrder(nodeId, direction) {
    store.mutate(diag => {
        const scopeNodes = store.getScopeNodes().slice().sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
        const idx = scopeNodes.findIndex(n => n.id === nodeId);
        if (idx < 0) return;
        const target = diag.nodes.find(n => n.id === nodeId);
        if (!target) return;

        if (direction === 'front') {
            target.zIndex = store.getNextZIndex();
        } else if (direction === 'back') {
            target.zIndex = store.getMinZIndex();
        } else if (direction === 'up' && idx < scopeNodes.length - 1) {
            const above = diag.nodes.find(n => n.id === scopeNodes[idx + 1].id);
            if (above) {
                const tmp = target.zIndex;
                target.zIndex = (above.zIndex || 0) + 1;
                if (tmp === above.zIndex) above.zIndex = tmp;
            }
        } else if (direction === 'down' && idx > 0) {
            const below = diag.nodes.find(n => n.id === scopeNodes[idx - 1].id);
            if (below) {
                const tmp = target.zIndex;
                target.zIndex = (below.zIndex || 0) - 1;
                if (tmp === below.zIndex) below.zIndex = tmp;
            }
        }
    });
}

let contextMenu = null;
let hintController = null;

function toggleStickyNotesVisibility() {
    store.showStickyNotes = !store.showStickyNotes;
    if (!store.showStickyNotes && store.selectedNodeId) {
        const sel = store.diagram?.nodes.find(n => n.id === store.selectedNodeId);
        if (sel?.nodeType === 'sticky') {
            store.clearSelection();
        }
    }
    updateUiState();
    canvas.render();
    outline.render();
}

const canvas = new CanvasEngine(store, {
    onCanvasPointerDown: () => { closeAllDropdowns(); contextMenu?.close(); },
    onZoomChanged: (zoom) => updateZoomLabels(zoom),
    onViewCollapseToggle: () => outline.render(),
    isContextMenuOpen: () => contextMenu?.isOpen() || false,
    openContextMenuAt: (cx, cy, targetEl) => contextMenu?.openAtPoint(cx, cy, targetEl),
    openNodeContextMenu: (nodeId, cx, cy) => contextMenu?.openForNode(nodeId, cx, cy),
    openMultiContextMenu: (cx, cy) => contextMenu?.openForMultiSelection(cx, cy),
    openEdgeContextMenu: (edgeId, cx, cy) => contextMenu?.openForEdge(edgeId, cx, cy),
    openNodeModal: (nodeId, opts = {}) => {
        const node = store.diagram?.nodes.find(n => n.id === nodeId);
        if (!node) return;
        modals.openNodeEditor(node, {
            diagramId: store.diagram.id,
            focusImage: Boolean(opts.focusImage),
            focusContent: Boolean(opts.focusContent),
            onSave: (patch) => {
                store.mutate(diag => {
                    const target = diag.nodes.find(n => n.id === nodeId);
                    if (target) Object.assign(target, patch);
                });
            }
        });
    },
    openEdgeModal: (edgeId) => {
        const edge = store.diagram?.edges.find(e => e.id === edgeId);
        if (!edge) return;
        modals.openEdgeEditor(edge, {
            onSave: (patch) => {
                store.mutate(diag => {
                    const target = diag.edges.find(e => e.id === edgeId);
                    if (target) Object.assign(target, patch);
                });
            },
            onResetPath: () => canvas.resetEdgeWaypoints(edgeId)
        });
    },
    openNodeViewer: (nodeId) => {
        const node = store.diagram?.nodes.find(n => n.id === nodeId);
        if (!node) return;
        modals.openNodeViewer(node, { imageUrl: canvas.getImageUrl(node) });
    },
    confirmDeleteContainer: (descCount, onConfirm) => {
        modals.openConfirm({
            title: t('common.delete'),
            message: t('node.deleteContainerConfirm', { count: descCount }),
            confirmText: t('common.delete'),
            danger: true,
            onConfirm
        });
    },
    duplicateNodeTree: (nodeId) => duplicateNodeSubtree(nodeId),
    duplicateSelectedNodes: () => duplicateSelectedNodes()
});

const outline = new OutlinePanel(store, canvas, {
    duplicateNodeTree: (nodeId) => duplicateNodeSubtree(nodeId),
    openNodeModal: (nodeId) => canvas.callbacks.openNodeModal?.(nodeId),
    openNodeContextMenu: (nodeId, cx, cy) => contextMenu?.openForNode(nodeId, cx, cy),
    requestDeleteNode: (nodeId) => canvas.requestDeleteNode(nodeId),
    onRevealStickies: () => {
        if (!store.showStickyNotes) {
            store.showStickyNotes = true;
            updateUiState();
            canvas.render();
        }
    }
});

// Data-driven extensible configuration for the "Add Other" left-toolbar flyout menu
const EXTRA_ELEMENT_TOOLS = [
    {
        id: 'imageNode',
        tool: 'image',
        labelKey: 'tool.extraImageNode',
        shortcut: 'I',
        iconSvg: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="7.5" cy="8" r="1.4" fill="currentColor"/><path d="M4 14l4-4 3 3 2-2 3 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'
    }
];

let extraToolsPortalEl = null;
let extraToolsPinned = false;
let extraToolsCloseTimer = null;

function cancelExtraToolsClose() {
    if (extraToolsCloseTimer) {
        clearTimeout(extraToolsCloseTimer);
        extraToolsCloseTimer = null;
    }
}

function closeExtraToolsFlyout() {
    cancelExtraToolsClose();
    extraToolsPinned = false;
    if (extraToolsPortalEl) {
        extraToolsPortalEl.hidden = true;
        extraToolsPortalEl.replaceChildren();
    }
    document.getElementById('btn-extra-tools-trigger')?.setAttribute('aria-expanded', 'false');
}

function scheduleExtraToolsClose(delayMs = 220) {
    cancelExtraToolsClose();
    extraToolsCloseTimer = setTimeout(() => {
        extraToolsCloseTimer = null;
        if (!extraToolsPinned) {
            closeExtraToolsFlyout();
        }
    }, delayMs);
}

function openExtraToolsFlyout(triggerBtn, { pinned = false } = {}) {
    if (!triggerBtn || !store.isEditMode()) return;
    cancelExtraToolsClose();
    extraToolsPinned = Boolean(pinned || extraToolsPinned);

    if (!extraToolsPortalEl || !document.body.contains(extraToolsPortalEl)) {
        extraToolsPortalEl = document.createElement('div');
        extraToolsPortalEl.id = 'nm-extra-tools-portal';
        extraToolsPortalEl.className = 'nm-extra-tools-portal';
        extraToolsPortalEl.setAttribute('role', 'menu');
        extraToolsPortalEl.hidden = true;
        extraToolsPortalEl.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        extraToolsPortalEl.addEventListener('pointerenter', (ev) => {
            if (ev.pointerType === 'mouse') cancelExtraToolsClose();
        });
        extraToolsPortalEl.addEventListener('pointerleave', (ev) => {
            if (ev.pointerType === 'mouse' && !extraToolsPinned) {
                scheduleExtraToolsClose(220);
            }
        });
        document.body.appendChild(extraToolsPortalEl);
    }

    extraToolsPortalEl.replaceChildren();
    const header = document.createElement('div');
    header.className = 'nm-extra-tools-header';
    header.textContent = t('tool.addExtraTitle');
    extraToolsPortalEl.appendChild(header);

    for (const item of EXTRA_ELEMENT_TOOLS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nm-extra-tool-item' + (store.tool === item.tool ? ' is-active' : '');
        btn.setAttribute('role', 'menuitem');

        const iconSpan = document.createElement('span');
        iconSpan.className = 'nm-extra-tool-icon';
        iconSpan.innerHTML = item.iconSvg;

        const labelSpan = document.createElement('span');
        labelSpan.className = 'nm-extra-tool-label';
        labelSpan.textContent = t(item.labelKey);

        const keySpan = document.createElement('span');
        keySpan.className = 'nm-extra-tool-shortcut';
        keySpan.textContent = item.shortcut || '';

        btn.append(iconSpan, labelSpan, keySpan);
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            canvas.pendingEdgeSource = null;
            store.setTool(item.tool);
            closeExtraToolsFlyout();
        });
        extraToolsPortalEl.appendChild(btn);
    }

    const pad = 8;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const btnRect = triggerBtn.getBoundingClientRect();

    extraToolsPortalEl.style.left = '0px';
    extraToolsPortalEl.style.top = '0px';
    extraToolsPortalEl.style.visibility = 'hidden';
    extraToolsPortalEl.hidden = false;

    const popRect = extraToolsPortalEl.getBoundingClientRect();
    const popW = popRect.width || 196;
    const popH = popRect.height || 88;

    let left = btnRect.right + gap;
    if (left + popW > vw - pad) {
        left = Math.max(pad, vw - popW - pad);
    }
    let top = btnRect.top;
    if (top + popH > vh - pad) {
        top = Math.max(pad, vh - popH - pad);
    }
    if (top < pad) top = pad;

    extraToolsPortalEl.style.left = `${Math.round(left)}px`;
    extraToolsPortalEl.style.top = `${Math.round(top)}px`;
    extraToolsPortalEl.style.visibility = '';
    triggerBtn.setAttribute('aria-expanded', 'true');
}

contextMenu = new ContextMenuManager(store, canvas, {
    openNodeModal: (id, opts) => canvas.callbacks.openNodeModal(id, opts),
    openEdgeModal: (id) => canvas.callbacks.openEdgeModal(id),
    openNodeViewer: (id) => canvas.callbacks.openNodeViewer(id),
    viewEdgeInfo: (edge) => modals.openEdgeViewer(edge),
    locateInOutline: (id) => { outline.toggle(true); outline.locateNode(id); },
    copyNode: (id) => copyNodesToClipboard([id]),
    cutNode: (id) => cutNodesToClipboard([id]),
    duplicateNode: (id) => duplicateNodeSubtree(id),
    copySelected: () => copyNodesToClipboard(store.getSelectedNodeIds()),
    cutSelected: () => cutNodesToClipboard(store.getSelectedNodeIds()),
    duplicateSelected: () => duplicateSelectedNodes(),
    pasteAt: (wx, wy) => pasteClipboard(wx, wy),
    openMoveToContainerModal: (idOrIds) => {
        if (!store.diagram) return;
        const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
        const targets = ids
            .map(nid => store.diagram.nodes.find(n => n.id === nid))
            .filter(Boolean);
        if (targets.length === 0) return;
        modals.openMoveToContainer(targets, store.diagram.nodes, {
            onSelect: (targetParentId) => canvas.moveNodesToTargetScope(targets.map(n => n.id), targetParentId)
        });
    },
    adjustZOrder: (id, dir) => adjustNodeZOrder(id, dir),
    exitScope: () => canvas.exitScopeAnimated(),
    toggleOutline: () => outline.toggle(),
    toggleStickyVisibility: () => toggleStickyNotesVisibility(),
    saveDiagram: () => saveCurrentDiagram(),
    exportPng: () => exportDiagramToPng(store, getExportOptions()),
    exportSvg: () => exportDiagramSvg(store, getExportOptions()),
    exportJson: () => exportDiagramJson(store, getExportOptions())
});

const exportPrefs = {
    scope: 'all',          // 'all' | 'current'
    includeCollapsed: true
};

function getExportOptions() {
    return {
        scope: exportPrefs.scope,
        includeCollapsed: exportPrefs.scope === 'all' && exportPrefs.includeCollapsed
    };
}

function getActiveScopeDisplayName() {
    const sc = store.getScopeContainer();
    if (!sc) return t('breadcrumb.root');
    return (sc.title || '').trim() || t('node.defaultContainerTitle');
}

function syncExportScopeUi() {
    const isAll = exportPrefs.scope !== 'current';
    const scopeName = getActiveScopeDisplayName();

    document.querySelectorAll('[data-export-scope]').forEach(btn => {
        const active = btn.dataset.exportScope === exportPrefs.scope;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
    });

    const nameEl1 = document.getElementById('export-current-scope-name');
    const nameEl2 = document.getElementById('mobile-export-current-scope-name');
    if (nameEl1) { nameEl1.textContent = scopeName; nameEl1.title = scopeName; }
    if (nameEl2) { nameEl2.textContent = scopeName; nameEl2.title = scopeName; }

    const chk1 = document.getElementById('chk-export-expand-collapsed');
    const chk2 = document.getElementById('chk-mobile-export-expand-collapsed');
    if (chk1) { chk1.checked = exportPrefs.includeCollapsed; chk1.disabled = !isAll; }
    if (chk2) { chk2.checked = exportPrefs.includeCollapsed; chk2.disabled = !isAll; }

    document.getElementById('export-expand-collapsed-wrap')?.classList.toggle('is-disabled', !isAll);
    document.getElementById('mobile-export-expand-collapsed-wrap')?.classList.toggle('is-disabled', !isAll);

    const mainBtn = document.getElementById('btn-download-main');
    if (mainBtn) {
        mainBtn.title = isAll
            ? t('export.mainTooltipAll')
            : t('export.mainTooltipCurrent', { scope: scopeName });
    }
}

let focusBarResizeObserver = null;
function syncFocusBarHeightVar() {
    const bar = document.getElementById('scope-breadcrumb');
    const h = (bar && !bar.hidden)
        ? Math.ceil(bar.getBoundingClientRect().height || bar.offsetHeight || 0)
        : 0;
    const px = `${h}px`;
    document.documentElement?.style?.setProperty('--nm-focus-bar-height', px);
    shell?.style?.setProperty('--nm-focus-bar-height', px);
    hintController?.syncSafePosition?.();
}

function closeMobileMenu() {
    const overlay = document.getElementById('mobile-nav-overlay');
    if (overlay) overlay.hidden = true;
    document.getElementById('btn-mobile-menu')?.setAttribute('aria-expanded', 'false');
}

function openMobileMenu() {
    const overlay = document.getElementById('mobile-nav-overlay');
    if (!overlay) return;
    closeAllDropdowns();
    outline.toggle(false);
    overlay.hidden = false;
    document.getElementById('btn-mobile-menu')?.setAttribute('aria-expanded', 'true');
    const mSearch = document.getElementById('mobile-diagram-search');
    populateDiagramListElement(document.getElementById('mobile-diagram-list'), mSearch?.value || '', closeMobileMenu);
}

function setMobileToolbarExpanded(expanded) {
    const toolbar = document.getElementById('floating-toolbar');
    const fab = document.getElementById('btn-mobile-toolbar-toggle');
    if (toolbar) toolbar.classList.toggle('mobile-expanded', Boolean(expanded));
    if (fab) {
        fab.setAttribute('aria-expanded', String(Boolean(expanded)));
        const openIcon = fab.querySelector('.nm-fab-icon-open');
        const closeIcon = fab.querySelector('.nm-fab-icon-close');
        if (openIcon) openIcon.hidden = Boolean(expanded);
        if (closeIcon) closeIcon.hidden = !expanded;
    }
}

function closeAllDropdowns() {
    document.querySelectorAll('.nm-dropdown-menu').forEach(m => { m.hidden = true; });
    document.getElementById('btn-diagram-selector')?.setAttribute('aria-expanded', 'false');
    document.getElementById('btn-diagram-more')?.setAttribute('aria-expanded', 'false');
    document.getElementById('btn-download-menu')?.setAttribute('aria-expanded', 'false');
}

function updateZoomLabels(zoom) {
    const pct = `${Math.round((zoom || 1) * 100)}%`;
    const z1 = document.getElementById('zoom-percent-label');
    const z2 = document.getElementById('view-zoom-label');
    if (z1) z1.textContent = pct;
    if (z2) z2.textContent = pct;
}

function renderBreadcrumb() {
    const bar = document.getElementById('scope-breadcrumb');
    const workspace = document.getElementById('workspace-main');
    if (!bar) return;

    if (!focusBarResizeObserver && typeof ResizeObserver === 'function') {
        focusBarResizeObserver = new ResizeObserver(() => syncFocusBarHeightVar());
        focusBarResizeObserver.observe(bar);
    }

    if (!store.currentScopeParentId) {
        bar.hidden = true;
        bar.classList.remove('is-focus-edit');
        bar.replaceChildren();
        workspace?.classList.remove('is-focus-scope');
        syncFocusBarHeightVar();
        return;
    }

    const isEdit = store.isEditMode();
    bar.hidden = false;
    bar.classList.toggle('is-focus-edit', isEdit);
    workspace?.classList.toggle('is-focus-scope', isEdit);
    bar.replaceChildren();

    const topRow = document.createElement('div');
    topRow.className = 'nm-crumb-left nm-crumb-row-top';

    const pill = document.createElement('span');
    pill.className = isEdit ? 'nm-focus-pill' : 'nm-focus-pill is-view';
    pill.textContent = isEdit ? `${t('breadcrumb.focusEditing')}：` : `${t('breadcrumb.viewingScope')}：`;
    topRow.appendChild(pill);

    const trail = document.createElement('div');
    trail.className = 'nm-crumb-trail';

    const crumbs = store.getScopeBreadcrumb();
    crumbs.forEach((c, idx) => {
        if (idx > 0) {
            const slash = document.createElement('span');
            slash.className = 'nm-crumb-sep';
            slash.textContent = '/';
            trail.appendChild(slash);
        }
        const isLast = idx === crumbs.length - 1;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isLast ? 'nm-crumb-item active' : 'nm-crumb-item';
        btn.textContent = c.id === null ? t('breadcrumb.root') : (c.title || t('node.defaultContainerTitle'));
        if (!isLast) {
            btn.addEventListener('click', () => store.setScope(c.id));
        }
        trail.appendChild(btn);
    });
    topRow.appendChild(trail);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'nm-crumb-right';

    if (isEdit) {
        const settingsBtn = document.createElement('button');
        settingsBtn.type = 'button';
        settingsBtn.className = 'nm-crumb-settings';
        settingsBtn.textContent = `⚙ ${t('breadcrumb.containerSettings')}`;
        settingsBtn.addEventListener('click', () => {
            if (store.currentScopeParentId) {
                canvas.callbacks.openNodeModal?.(store.currentScopeParentId);
            }
        });
        rightGroup.appendChild(settingsBtn);
    }

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'nm-crumb-back';
    backBtn.title = `${t('breadcrumb.exitFocus')} (Alt+← / Esc)`;
    backBtn.textContent = `← ${isEdit ? t('breadcrumb.exitFocus') : t('ctx.backToParent')}`;
    backBtn.addEventListener('click', () => canvas.exitScopeAnimated());
    rightGroup.appendChild(backBtn);

    bar.append(topRow, rightGroup);

    // Auto-scroll breadcrumb trail to the rightmost active container
    trail.scrollLeft = trail.scrollWidth;
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
            trail.scrollLeft = trail.scrollWidth;
            syncFocusBarHeightVar();
        });
    } else {
        syncFocusBarHeightVar();
    }
}

function updateStatusPill() {
    const pill = document.getElementById('canvas-status-pill');
    if (!pill) return;
    let text = '';
    if (!store.isEditMode()) {
        text = t('status.viewHint');
    } else if (store.tool === 'node') {
        text = t('status.placeNode');
    } else if (store.tool === 'container') {
        text = t('status.placeContainer');
    } else if (store.tool === 'image') {
        text = t('status.placeImage');
    } else if (store.tool === 'sticky') {
        text = t('status.placeSticky');
    } else if (store.tool === 'edge') {
        text = t('status.drawEdge');
    } else {
        text = t('status.editHint');
    }

    if (hintController) {
        hintController.setText(text);
    } else {
        pill.textContent = text;
    }
}

function updateUiState() {
    const d = store.diagram;
    const isEdit = store.isEditMode();
    const canEdit = store.canEditDiagram();
    const isOwner = d?.role === 'owner';

    const workspace = document.getElementById('workspace-main');
    workspace?.classList.toggle('is-view-mode', !isEdit);

    const titleEl = document.getElementById('current-diagram-title');
    if (titleEl && d) titleEl.textContent = d.title;

    const mobileTitleEl = document.getElementById('mobile-current-diagram-title');
    if (mobileTitleEl && d) mobileTitleEl.textContent = d.title;

    const roleBadge = document.getElementById('current-diagram-role');
    const mobileRoleBadge = document.getElementById('mobile-current-diagram-role');
    if (d && !isSharePage) {
        const badgeCls = 'nm-role-badge' + (d.role === 'viewer' ? ' nm-role-viewer' : '');
        const badgeTxt = d.role === 'owner'
            ? t('nav.roleOwner')
            : (d.role === 'editor' ? t('nav.roleEditor') : t('nav.roleViewer'));
        if (roleBadge) {
            roleBadge.hidden = false;
            roleBadge.className = badgeCls;
            roleBadge.textContent = badgeTxt;
        }
        if (mobileRoleBadge) {
            mobileRoleBadge.hidden = false;
            mobileRoleBadge.className = badgeCls;
            mobileRoleBadge.textContent = badgeTxt;
        }
    }

    const modeWrap = document.getElementById('mode-switch-wrap');
    if (modeWrap) modeWrap.hidden = !canEdit;
    const mobileModeSec = document.getElementById('mobile-mode-section');
    if (mobileModeSec) mobileModeSec.hidden = !canEdit;

    const modeStr = isEdit ? 'edit' : 'view';
    const desktopModeBtn = document.getElementById('btn-mode-toggle');
    const mobileModeBtn = document.getElementById('btn-mobile-mode-toggle');
    if (desktopModeBtn) {
        desktopModeBtn.dataset.mode = modeStr;
        desktopModeBtn.setAttribute('aria-pressed', String(!isEdit));
        desktopModeBtn.setAttribute('aria-label', `${t('nav.toggleMode')} (${isEdit ? t('nav.editMode') : t('nav.viewMode')})`);
    }
    if (mobileModeBtn) {
        mobileModeBtn.dataset.mode = modeStr;
        mobileModeBtn.setAttribute('aria-pressed', String(!isEdit));
        mobileModeBtn.setAttribute('aria-label', `${t('nav.toggleMode')} (${isEdit ? t('nav.editMode') : t('nav.viewMode')})`);
    }
    document.getElementById('mode-label-edit')?.classList.toggle('is-active', isEdit);
    document.getElementById('mode-label-view')?.classList.toggle('is-active', !isEdit);
    document.getElementById('mobile-mode-label-edit')?.classList.toggle('is-active', isEdit);
    document.getElementById('mobile-mode-label-view')?.classList.toggle('is-active', !isEdit);
    document.getElementById('btn-sticky-toggle')?.classList.toggle('active', Boolean(store.showStickyNotes));
    hintController?.syncSafePosition?.();

    const toolbar = document.getElementById('floating-toolbar');
    if (toolbar) toolbar.hidden = !isEdit;
    if (!isEdit) setMobileToolbarExpanded(false);

    const viewZoomPill = document.getElementById('view-zoom-pill');
    if (viewZoomPill) viewZoomPill.hidden = isEdit;

    const btnSettings = document.getElementById('btn-diagram-settings');
    const btnSave = document.getElementById('btn-save-diagram');
    const btnMobileSave = document.getElementById('btn-mobile-save');
    const btnShare = document.getElementById('btn-share-diagram');
    const btnDelete = document.getElementById('btn-delete-diagram');
    const btnMobileSettings = document.getElementById('btn-mobile-settings');
    const btnMobileShare = document.getElementById('btn-mobile-share');
    const btnMobileDelete = document.getElementById('btn-mobile-delete');
    const btnMobileImport = document.getElementById('btn-mobile-import-unified');

    const settingsLabel = canEdit ? t('nav.diagramSettings') : t('nav.diagramInfo');
    if (btnSettings) {
        // Keep Settings button visible in cluster so right-side rounded border never breaks;
        // Viewers get a read-only Diagram Info view on click.
        btnSettings.disabled = !d;
        btnSettings.title = settingsLabel;
        btnSettings.setAttribute('aria-label', settingsLabel);
    }
    if (btnMobileSettings) {
        btnMobileSettings.disabled = !d;
        btnMobileSettings.textContent = settingsLabel;
    }
    if (btnSave) btnSave.hidden = !canEdit;
    if (btnMobileSave) btnMobileSave.hidden = !canEdit;
    if (btnShare) btnShare.hidden = !isOwner;
    if (btnDelete) btnDelete.hidden = !isOwner;
    if (btnMobileShare) btnMobileShare.hidden = !isOwner;
    if (btnMobileDelete) btnMobileDelete.hidden = !isOwner;
    if (btnMobileImport) btnMobileImport.hidden = !canEdit;

    const dirtyDot = document.getElementById('dirty-indicator');
    const mobileDirtyDot = document.getElementById('mobile-dirty-indicator');
    if (dirtyDot) dirtyDot.hidden = !store.isDirty;
    if (mobileDirtyDot) mobileDirtyDot.hidden = !store.isDirty;
    if (btnSave) btnSave.classList.toggle('is-dirty', store.isDirty);
    if (btnMobileSave) btnMobileSave.classList.toggle('is-dirty', store.isDirty);

    if (isSharePage && d) {
        const dlWrap = document.getElementById('download-split-wrap');
        if (dlWrap) dlWrap.hidden = !d.allowPublicDownload;
    }

    const btnUndo = document.getElementById('btn-undo');
    const btnRedo = document.getElementById('btn-redo');
    if (btnUndo) btnUndo.disabled = store.undoStack.length === 0;
    if (btnRedo) btnRedo.disabled = store.redoStack.length === 0;

    if (d) {
        document.getElementById('btn-grid-toggle')?.classList.toggle('active', Boolean(d.gridEnabled));
        document.getElementById('btn-snap-toggle')?.classList.toggle('active', Boolean(d.gridSnapEnabled));
        updateZoomLabels(store.getCurrentViewport().zoom);
    }

    document.querySelectorAll('.nm-tool-btn[data-tool]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tool === store.tool);
    });
    const extraActive = EXTRA_ELEMENT_TOOLS.some(item => item.tool === store.tool);
    document.getElementById('btn-extra-tools-trigger')?.classList.toggle('active', extraActive);
    if (!isEdit) closeExtraToolsFlyout();

    renderBreadcrumb();
    syncExportScopeUi();
    updateStatusPill();
}

function populateDiagramListElement(listEl, filter = '', onAfterPick = null) {
    if (!listEl) return;
    listEl.replaceChildren();

    const q = filter.trim().toLowerCase();
    const filtered = store.diagramList.filter(item =>
        !q || item.title.toLowerCase().includes(q) || (item.ownerUsername || '').toLowerCase().includes(q));

    const owned = filtered.filter(x => x.role === 'owner');
    const shared = filtered.filter(x => x.role !== 'owner');

    if (owned.length === 0 && shared.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'nm-outline-empty';
        empty.textContent = t('nav.noDiagramsFound');
        listEl.appendChild(empty);
        return;
    }

    const addGroup = (label, items) => {
        if (items.length === 0) return;
        const hdr = document.createElement('div');
        hdr.className = 'nm-selector-group-label';
        hdr.textContent = label;
        listEl.appendChild(hdr);

        for (const item of items) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nm-selector-item' + (store.diagram?.id === item.id ? ' active' : '');

            const titleSpan = document.createElement('span');
            titleSpan.className = 'nm-selector-item-title';
            titleSpan.textContent = item.title;

            const metaSpan = document.createElement('span');
            metaSpan.className = 'nm-selector-item-meta';
            metaSpan.textContent = item.role === 'owner'
                ? (item.isPublic ? '🌐' : '')
                : `${item.ownerUsername} · ${item.role === 'editor' ? t('nav.roleEditor') : t('nav.roleViewer')}`;

            btn.append(titleSpan, metaSpan);
            btn.addEventListener('click', () => {
                closeAllDropdowns();
                onAfterPick?.();
                if (store.diagram?.id === item.id) return;
                guardUnsavedChanges(() => openDiagramById(item.id));
            });
            listEl.appendChild(btn);
        }
    };

    addGroup(t('nav.myDiagrams'), owned);
    addGroup(t('nav.sharedDiagrams'), shared);
}

function renderDiagramSelectorList(filter = '') {
    populateDiagramListElement(document.getElementById('diagram-selector-list'), filter);
    const mSearch = document.getElementById('mobile-diagram-search');
    populateDiagramListElement(document.getElementById('mobile-diagram-list'), mSearch ? mSearch.value : filter, closeMobileMenu);
}

async function saveCurrentDiagram() {
    if (!store.canEditDiagram() || !store.diagram) return false;
    const btnSave = document.getElementById('btn-save-diagram');
    const btnMobileSave = document.getElementById('btn-mobile-save');
    if (btnSave) btnSave.disabled = true;
    if (btnMobileSave) btnMobileSave.disabled = true;

    try {
        const payload = store.buildSavePayload();
        const updated = await apiRequest(`/api/diagrams/${store.diagram.id}/snapshot`, {
            method: 'PUT',
            body: payload
        });
        store.markSaved(updated);
        const item = store.diagramList.find(x => x.id === updated.id);
        if (item) {
            item.title = updated.title;
            item.revision = updated.revision;
            item.updatedAt = updated.updatedAt;
        }
        renderDiagramSelectorList(document.getElementById('diagram-search-input')?.value || '');
        showToast(t('diagram.saved', { rev: updated.revision }), 'success');
        return true;
    } catch (err) {
        if (err.status === 401) {
            return false;
        }
        if (err.status === 409 && err.errorCode === 'REVISION_CONFLICT') {
            modals.openRevisionConflict(err.data?.serverRevision ?? '?', {
                onReload: () => openDiagramById(store.diagram.id)
            });
        } else {
            showToast(err.message, 'error');
        }
        return false;
    } finally {
        if (btnSave) btnSave.disabled = false;
        if (btnMobileSave) btnMobileSave.disabled = false;
    }
}

function guardUnsavedChanges(nextAction) {
    if (!store.isDirty) {
        nextAction();
        return;
    }
    modals.openUnsavedGuard({
        onSaveAndLeave: async () => {
            const ok = await saveCurrentDiagram();
            if (ok) nextAction();
        },
        onDiscardAndLeave: () => {
            store.isDirty = false;
            nextAction();
        }
    });
}

async function openDiagramById(diagramId) {
    try {
        const detail = await apiRequest(`/api/diagrams/${diagramId}`);
        store.loadDiagram(detail);
        localStorage.setItem('nodemind_last_diagram', diagramId);
        renderDiagramSelectorList(document.getElementById('diagram-search-input')?.value || '');
        if (detail.nodes.length > 0 && detail.viewportX === 0 && detail.viewportY === 0) {
            canvas.fitView();
        }
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function refreshDiagramList() {
    store.diagramList = await apiRequest('/api/diagrams');
    renderDiagramSelectorList(document.getElementById('diagram-search-input')?.value || '');
}

async function applyTheme(theme, persistServer = false) {
    const clean = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', clean);
    localStorage.setItem('nodemind_theme', clean);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', clean === 'light' ? '#ffffff' : '#0f172a');
    canvas.render();
    if (persistServer && !isSharePage && store.user) {
        try {
            await apiRequest('/api/auth/preferences', { method: 'PATCH', body: { preferredTheme: clean } });
        } catch {}
    }
}

async function applyLanguage(lang, persistServer = false) {
    setLang(lang);
    updateUiState();
    outline.render();
    canvas.render();
    renderDiagramSelectorList(document.getElementById('diagram-search-input')?.value || '');
    if (persistServer && !isSharePage && store.user) {
        try {
            await apiRequest('/api/auth/preferences', { method: 'PATCH', body: { preferredLanguage: getLang() } });
        } catch {}
    }
}

function remapImportedGraphLocally(parsed) {
    const idMap = new Map();
    for (const n of parsed.nodes) {
        if (!n.id || idMap.has(n.id)) return { ok: false, errorCode: 'IMPORT_DUPLICATE_OR_EMPTY_NODE_ID' };
        idMap.set(n.id, createUuid());
    }
    const nodes = parsed.nodes.map(n => ({
        ...n,
        id: idMap.get(n.id),
        parentNodeId: n.parentNodeId ? (idMap.get(n.parentNodeId) || null) : null
    }));
    for (const n of nodes) {
        if (n.parentNodeId && isCircularNesting(nodes, n.id, n.parentNodeId)) {
            return { ok: false, errorCode: 'NODE_CYCLE_DETECTED' };
        }
    }
    const byId = new Map(nodes.map(n => [n.id, n]));
    const edges = [];
    for (const e of parsed.edges) {
        const sId = idMap.get(e.sourceNodeId);
        const tId = idMap.get(e.targetNodeId);
        if (!sId || !tId) return { ok: false, errorCode: 'IMPORT_INVALID_EDGE_REF' };
        const s = byId.get(sId);
        const tg = byId.get(tId);
        if ((s.parentNodeId || null) !== (tg.parentNodeId || null)) {
            return { ok: false, errorCode: 'EDGE_CROSS_NESTING_FORBIDDEN' };
        }
        edges.push({ ...e, id: createUuid(), sourceNodeId: sId, targetNodeId: tId });
    }
    return { ok: true, nodes, edges };
}

function wrapRemappedNativeGraphAsSingleContainer(nodes, edges, title) {
    if (!nodes || nodes.length === 0) {
        return { nodes: [], edges: [], rootContainerId: null };
    }
    const topNodes = nodes.filter(n => !n.parentNodeId);
    if (topNodes.length === 1 && topNodes[0].nodeType === 'container') {
        const root = topNodes[0];
        if (title && title.trim()) {
            root.title = title.trim().slice(0, 120);
        }
        return { nodes, edges, rootContainerId: root.id };
    }

    const topIds = new Set(topNodes.map(n => n.id));
    const topEdges = edges.filter(e => topIds.has(e.sourceNodeId) && topIds.has(e.targetNodeId));
    const bbox = computeNodesBoundingBox(topNodes, topEdges);
    const pad = 36;
    const shiftX = pad - bbox.x;
    const shiftY = pad - bbox.y;
    const contentW = Math.max(180, bbox.w + pad * 2);
    const contentH = Math.max(120, bbox.h + pad * 2);

    const scale = Math.min(1, 660 / contentW, 480 / contentH);
    const wrapperW = Math.max(280, Math.round(contentW * scale) + 24);
    const wrapperH = Math.max(200, Math.round(contentH * scale) + 62);

    const wrapper = {
        id: createUuid(),
        parentNodeId: null,
        nodeType: 'container',
        shape: 'rounded',
        title: (title || t('diagram.defaultNewTitle')).trim().slice(0, 120),
        content: '',
        imageSourceType: 'none',
        imageFileName: null,
        imageExternalUrl: null,
        imageFit: 'contain',
        posX: 60,
        posY: 60,
        width: wrapperW,
        height: wrapperH,
        zIndex: 1,
        fillColor: '#0f172a',
        textColor: '#f8fafc',
        borderColor: '#38bdf8',
        borderWidth: 2.5,
        borderStyle: 'solid',
        borderRadius: 12,
        fontSize: 14,
        isCollapsed: false,
        collapsedWidth: null,
        collapsedHeight: null,
        innerViewX: 0,
        innerViewY: 0,
        innerViewZoom: 1.0,
        showChildBadge: true,
        isChecked: false
    };

    for (const n of topNodes) {
        n.parentNodeId = wrapper.id;
        n.posX = Math.round((Number(n.posX) || 0) + shiftX);
        n.posY = Math.round((Number(n.posY) || 0) + shiftY);
    }

    for (const e of topEdges) {
        if (e.waypointsJson) {
            const wps = parseWaypoints(e);
            if (wps.length > 0) {
                e.waypointsJson = serializeWaypoints(wps.map(p => ({
                    x: Math.round(p.x + shiftX),
                    y: Math.round(p.y + shiftY)
                })));
            }
        }
    }

    return {
        nodes: [wrapper, ...nodes],
        edges,
        rootContainerId: wrapper.id
    };
}

function insertSingleContainerGraphIntoScope(nodes, edges, rootContainerId) {
    if (!store.isEditMode() || !store.diagram || !nodes?.length) return;
    const scopeParentId = store.currentScopeParentId || null;
    const existingScopeNodes = store.getScopeNodes(scopeParentId);
    const topIncoming = nodes.filter(n => !n.parentNodeId);
    const rootNode = topIncoming[0];
    if (!rootNode) return;

    const center = canvas.getViewportCenterWorld();
    const d = store.diagram;
    const rootW = Number(rootNode.width) || 320;
    const rootH = Number(rootNode.height) || 220;
    let targetX = snapValue(center.x - rootW / 2, d.gridSize, d.gridSnapEnabled, false);
    let targetY = snapValue(center.y - rootH / 2, d.gridSize, d.gridSnapEnabled, false);

    const overlapsExisting = (x, y) => existingScopeNodes.some(n => {
        const nw = Number(n.width) || 180;
        const nh = Number(n.height) || 80;
        return !(x + rootW + 20 <= n.posX || x >= n.posX + nw + 20 || y + rootH + 20 <= n.posY || y >= n.posY + nh + 20);
    });

    let attempts = 0;
    while (overlapsExisting(targetX, targetY) && attempts < 12) {
        targetX += 40;
        targetY += 40;
        attempts++;
    }

    const dx = targetX - (Number(rootNode.posX) || 0);
    const dy = targetY - (Number(rootNode.posY) || 0);
    let nextZ = store.getNextZIndex(scopeParentId);

    store.mutate(diag => {
        for (const n of nodes) {
            const copy = JSON.parse(JSON.stringify(n));
            if (!copy.parentNodeId) {
                copy.parentNodeId = scopeParentId;
                copy.posX = Math.round((Number(copy.posX) || 0) + dx);
                copy.posY = Math.round((Number(copy.posY) || 0) + dy);
                copy.zIndex = nextZ++;
            }
            diag.nodes.push(copy);
        }
        for (const e of edges) {
            diag.edges.push(JSON.parse(JSON.stringify(e)));
        }
    });

    const finalRootId = rootContainerId || rootNode.id;
    store.selectNode(finalRootId);
    canvas.focusNode(finalRootId);
}

function bindWorkspaceEvents() {
    store.subscribe(() => {
        updateUiState();
        canvas.render();
        outline.render();
    });

    onLangChange(() => {
        hintController?.refreshLabels();
        updateUiState();
        outline.render();
        canvas.render();
    });

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.nm-dropdown') && !e.target.closest('.nm-split-btn') && !e.target.closest('.nm-split-wrap')) {
            closeAllDropdowns();
        }
    });

    window.addEventListener('beforeunload', (e) => {
        if (store.isDirty) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

    // Guard in-app navigation links (/diagrams, /profile, logo) when dirty
    document.querySelectorAll('[data-guard-nav]').forEach(link => {
        link.addEventListener('click', (e) => {
            if (!store.isDirty) return;
            e.preventDefault();
            const href = link.getAttribute('href');
            guardUnsavedChanges(() => { window.location.href = href; });
        });
    });

    const btnSelector = document.getElementById('btn-diagram-selector');
    const selectorMenu = document.getElementById('diagram-selector-menu');
    const searchInput = document.getElementById('diagram-search-input');
    btnSelector?.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = selectorMenu.hidden;
        closeAllDropdowns();
        selectorMenu.hidden = !willOpen;
        btnSelector.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) {
            renderDiagramSelectorList(searchInput?.value || '');
            setTimeout(() => searchInput?.focus(), 20);
        }
    });
    searchInput?.addEventListener('input', () => renderDiagramSelectorList(searchInput.value));

    document.getElementById('btn-new-diagram')?.addEventListener('click', () => {
        guardUnsavedChanges(() => {
            modals.openNewDiagram({
                onCreate: async (title, description, gridStyle, gridSize) => {
                    try {
                        const created = await apiRequest('/api/diagrams', {
                            method: 'POST',
                            body: { title, description, gridStyle, gridSize }
                        });
                        await refreshDiagramList();
                        store.loadDiagram(created);
                        localStorage.setItem('nodemind_last_diagram', created.id);
                        showToast(t('diagram.created'), 'success');
                    } catch (err) {
                        showToast(err.message, 'error');
                    }
                }
            });
        });
    });

    document.getElementById('btn-diagram-settings')?.addEventListener('click', () => {
        if (!store.diagram) return;
        if (!store.canEditDiagram()) {
            modals.openDiagramInfoViewer(store.diagram);
            return;
        }
        modals.openDiagramSettings(store.diagram, {
            onSave: (patch) => {
                store.mutate(diag => { Object.assign(diag, patch); });
                showToast(t('diagram.settingsUpdated'), 'info');
            }
        });
    });

    const btnMoreDiagram = document.getElementById('btn-diagram-more');
    const moreDiagramMenu = document.getElementById('diagram-more-menu');
    btnMoreDiagram?.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = moreDiagramMenu.hidden;
        closeAllDropdowns();
        moreDiagramMenu.hidden = !willOpen;
        btnMoreDiagram.setAttribute('aria-expanded', String(willOpen));
    });

    document.getElementById('btn-save-diagram')?.addEventListener('click', () => saveCurrentDiagram());

    document.getElementById('btn-duplicate-diagram')?.addEventListener('click', () => {
        closeAllDropdowns();
        if (!store.diagram) return;
        guardUnsavedChanges(async () => {
            try {
                const copy = await apiRequest(`/api/diagrams/${store.diagram.id}/duplicate?suffix=${encodeURIComponent(t('diagram.copySuffix'))}`, {
                    method: 'POST'
                });
                await refreshDiagramList();
                store.loadDiagram(copy);
                localStorage.setItem('nodemind_last_diagram', copy.id);
                showToast(t('diagram.duplicated'), 'success');
            } catch (err) {
                showToast(err.message, 'error');
            }
        });
    });

    document.getElementById('btn-share-diagram')?.addEventListener('click', () => {
        closeAllDropdowns();
        if (!store.diagram || store.diagram.role !== 'owner') return;
        modals.openSharePermissions(store.diagram.id, {
            onUpdated: (res) => {
                store.diagram.isPublic = res.isPublic;
                store.diagram.isListedInGallery = res.isListedInGallery;
                store.diagram.publishedAt = res.publishedAt;
                store.diagram.shareToken = res.shareToken;
                store.diagram.allowPublicDownload = res.allowPublicDownload;
                const item = store.diagramList.find(x => x.id === store.diagram.id);
                if (item) {
                    item.isPublic = res.isPublic;
                    item.isListedInGallery = res.isListedInGallery;
                    item.publishedAt = res.publishedAt;
                }
                renderDiagramSelectorList(searchInput?.value || '');
            }
        });
    });

    // Share page: Fork button ("建立副本") — authenticated forks directly, guest redirects to login with returnUrl
    document.getElementById('btn-share-fork')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const shell = document.getElementById('app-shell');
        const diagId = shell?.dataset.diagramId || store.diagram?.id;
        if (!diagId) return;

        const isAuth = document.body.dataset.authenticated === 'true';
        if (!isAuth) {
            const ret = encodeURIComponent(window.location.pathname + window.location.search);
            window.location.href = `/login?returnUrl=${ret}`;
            return;
        }

        btn.disabled = true;
        try {
            const copySuffix = t('diagram.copySuffix');
            const created = await apiRequest(`/api/public/diagrams/${diagId}/fork?copySuffix=${encodeURIComponent(copySuffix)}`, {
                method: 'POST'
            });
            showToast(t('explore.forkSuccess'), 'success');
            window.location.href = `/editor/${created.id}`;
        } catch (err) {
            if (err.status === 401) {
                const ret = encodeURIComponent(window.location.pathname + window.location.search);
                window.location.href = `/login?returnUrl=${ret}`;
                return;
            }
            showToast(err.message || t('err.UNKNOWN'), 'error');
            btn.disabled = false;
        }
    });

    document.getElementById('btn-delete-diagram')?.addEventListener('click', () => {
        closeAllDropdowns();
        if (!store.diagram || store.diagram.role !== 'owner') return;
        const target = store.diagram;
        modals.openConfirm({
            title: t('nav.deleteDiagram'),
            message: t('diagram.deleteConfirm', { title: target.title }),
            confirmText: t('common.delete'),
            danger: true,
            onConfirm: async () => {
                try {
                    await apiRequest(`/api/diagrams/${target.id}`, { method: 'DELETE' });
                    store.isDirty = false;
                    showToast(t('diagram.deleted'), 'success');
                    await refreshDiagramList();
                    if (store.diagramList.length > 0) {
                        await openDiagramById(store.diagramList[0].id);
                    } else {
                        const fresh = await apiRequest('/api/diagrams', {
                            method: 'POST',
                            body: { title: t('diagram.defaultNewTitle'), description: '' }
                        });
                        await refreshDiagramList();
                        store.loadDiagram(fresh);
                    }
                } catch (err) {
                    showToast(err.message, 'error');
                }
            }
        });
    });

    document.getElementById('btn-mode-toggle')?.addEventListener('click', () => {
        if (!store.canEditDiagram()) return;
        store.setMode(store.isEditMode() ? 'view' : 'edit');
    });

    document.getElementById('btn-download-main')?.addEventListener('click', () => exportDiagramToPng(store, getExportOptions()));
    const btnDlCaret = document.getElementById('btn-download-menu');
    const dlMenu = document.getElementById('download-dropdown-menu');
    btnDlCaret?.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = dlMenu.hidden;
        closeAllDropdowns();
        if (window.innerWidth <= 768) outline.toggle(false);
        if (willOpen) syncExportScopeUi();
        dlMenu.hidden = !willOpen;
        btnDlCaret.setAttribute('aria-expanded', String(willOpen));
    });
    document.getElementById('btn-account-menu')?.addEventListener('click', () => {
        if (window.innerWidth <= 768) outline.toggle(false);
    });
    // Prevent scope option clicks inside download dropdown from prematurely closing the menu
    document.getElementById('export-scope-box')?.addEventListener('click', (e) => e.stopPropagation());
    document.querySelectorAll('[data-export-scope]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            exportPrefs.scope = btn.dataset.exportScope === 'current' ? 'current' : 'all';
            syncExportScopeUi();
        });
    });
    const onExpandCollapsedChange = (e) => {
        exportPrefs.includeCollapsed = Boolean(e.target.checked);
        syncExportScopeUi();
    };
    document.getElementById('chk-export-expand-collapsed')?.addEventListener('change', onExpandCollapsedChange);
    document.getElementById('chk-mobile-export-expand-collapsed')?.addEventListener('change', onExpandCollapsedChange);

    document.getElementById('btn-export-png')?.addEventListener('click', () => { closeAllDropdowns(); exportDiagramToPng(store, getExportOptions()); });
    document.getElementById('btn-export-svg')?.addEventListener('click', () => { closeAllDropdowns(); exportDiagramSvg(store, getExportOptions()); });
    document.getElementById('btn-export-json')?.addEventListener('click', () => { closeAllDropdowns(); exportDiagramJson(store, getExportOptions()); });

    document.getElementById('btn-toggle-outline')?.addEventListener('click', () => outline.toggle());
    document.getElementById('btn-close-outline')?.addEventListener('click', () => outline.toggle(false));

    // Mobile Top Bar & Overlay Sheet Controls (<= 768px)
    document.getElementById('btn-mobile-save')?.addEventListener('click', () => saveCurrentDiagram());
    document.getElementById('btn-mobile-outline')?.addEventListener('click', () => {
        closeMobileMenu();
        outline.toggle();
    });
    document.getElementById('btn-mobile-menu')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const overlay = document.getElementById('mobile-nav-overlay');
        if (overlay?.hidden) openMobileMenu();
        else closeMobileMenu();
    });
    document.getElementById('btn-close-mobile-menu')?.addEventListener('click', () => closeMobileMenu());
    document.getElementById('mobile-nav-overlay')?.addEventListener('click', (e) => {
        if (e.target.id === 'mobile-nav-overlay') closeMobileMenu();
    });
    document.getElementById('mobile-diagram-search')?.addEventListener('input', (e) => {
        populateDiagramListElement(document.getElementById('mobile-diagram-list'), e.target.value, closeMobileMenu);
    });
    document.getElementById('btn-mobile-mode-toggle')?.addEventListener('click', () => {
        if (!store.canEditDiagram()) return;
        store.setMode(store.isEditMode() ? 'view' : 'edit');
        closeMobileMenu();
    });
    document.getElementById('btn-mobile-new')?.addEventListener('click', () => { closeMobileMenu(); document.getElementById('btn-new-diagram')?.click(); });
    document.getElementById('btn-mobile-settings')?.addEventListener('click', () => { closeMobileMenu(); document.getElementById('btn-diagram-settings')?.click(); });
    document.getElementById('btn-mobile-duplicate')?.addEventListener('click', () => { closeMobileMenu(); document.getElementById('btn-duplicate-diagram')?.click(); });
    document.getElementById('btn-mobile-share')?.addEventListener('click', () => { closeMobileMenu(); document.getElementById('btn-share-diagram')?.click(); });
    document.getElementById('btn-mobile-delete')?.addEventListener('click', () => { closeMobileMenu(); document.getElementById('btn-delete-diagram')?.click(); });
    document.getElementById('btn-mobile-export-png')?.addEventListener('click', () => { closeMobileMenu(); exportDiagramToPng(store, getExportOptions()); });
    document.getElementById('btn-mobile-export-svg')?.addEventListener('click', () => { closeMobileMenu(); exportDiagramSvg(store, getExportOptions()); });
    document.getElementById('btn-mobile-export-json')?.addEventListener('click', () => { closeMobileMenu(); exportDiagramJson(store, getExportOptions()); });
    document.getElementById('btn-mobile-import-unified')?.addEventListener('click', () => { closeMobileMenu(); document.getElementById('btn-import-unified')?.click(); });

    // Mobile Circular Top-Left Toolbar Toggle + Desktop Width Restoration
    document.getElementById('btn-mobile-toolbar-toggle')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const toolbar = document.getElementById('floating-toolbar');
        const nextExpanded = !toolbar?.classList.contains('mobile-expanded');
        setMobileToolbarExpanded(nextExpanded);
    });

    // Extensible "Add Other" flyout trigger (Desktop hover + Click toggle + Mobile long-press)
    const extraTriggerBtn = document.getElementById('btn-extra-tools-trigger');
    if (extraTriggerBtn) {
        let extraHoldTimer = null;
        let extraHoldOpened = false;
        let extraStartX = 0;
        let extraStartY = 0;

        const clearExtraHold = () => {
            if (extraHoldTimer) {
                clearTimeout(extraHoldTimer);
                extraHoldTimer = null;
            }
        };

        extraTriggerBtn.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
        });

        extraTriggerBtn.addEventListener('pointerenter', (ev) => {
            if (ev.pointerType !== 'mouse') return;
            cancelExtraToolsClose();
            openExtraToolsFlyout(extraTriggerBtn, { pinned: false });
        });

        extraTriggerBtn.addEventListener('pointerleave', (ev) => {
            if (ev.pointerType !== 'mouse') return;
            if (!extraToolsPinned) {
                scheduleExtraToolsClose(220);
            }
        });

        extraTriggerBtn.addEventListener('pointerdown', (ev) => {
            ev.stopPropagation();
            extraHoldOpened = false;
            clearExtraHold();
            if (ev.pointerType === 'touch' || ev.pointerType === 'pen') {
                extraStartX = ev.clientX;
                extraStartY = ev.clientY;
                extraHoldTimer = setTimeout(() => {
                    extraHoldTimer = null;
                    extraHoldOpened = true;
                    try { navigator.vibrate?.(12); } catch {}
                    openExtraToolsFlyout(extraTriggerBtn, { pinned: true });
                }, 380);
            }
        });

        extraTriggerBtn.addEventListener('pointermove', (ev) => {
            if (extraHoldTimer && Math.hypot(ev.clientX - extraStartX, ev.clientY - extraStartY) > 8) {
                clearExtraHold();
            }
        });

        extraTriggerBtn.addEventListener('pointerup', clearExtraHold);
        extraTriggerBtn.addEventListener('pointercancel', clearExtraHold);

        extraTriggerBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            clearExtraHold();
            if (extraHoldOpened) {
                extraHoldOpened = false;
                return;
            }
            const isOpen = Boolean(extraToolsPortalEl && !extraToolsPortalEl.hidden);
            if (isOpen && extraToolsPinned) {
                closeExtraToolsFlyout();
            } else {
                openExtraToolsFlyout(extraTriggerBtn, { pinned: true });
            }
        });
    }

    window.addEventListener('pointerdown', (ev) => {
        if (extraToolsPortalEl && !extraToolsPortalEl.hidden) {
            if (!extraToolsPortalEl.contains(ev.target) && !ev.target.closest?.('#btn-extra-tools-trigger')) {
                closeExtraToolsFlyout();
            }
        }
    });

    window.addEventListener('resize', () => {
        closeExtraToolsFlyout();
        if (window.innerWidth > 768) {
            setMobileToolbarExpanded(false);
            closeMobileMenu();
        }
        syncFocusBarHeightVar();
    });

    document.getElementById('btn-toggle-theme')?.addEventListener('click', () => {
        const curr = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        applyTheme(curr === 'dark' ? 'light' : 'dark', true);
    });
    document.getElementById('btn-toggle-lang')?.addEventListener('click', () => {
        applyLanguage(getLang() === 'zh-TW' ? 'en-US' : 'zh-TW', true);
    });

    // Register unsaved-changes & backup hooks for Last-Login-Wins session replacement
    setSessionReplacedContext({
        hasUnsavedChanges: () => Boolean(store.isDirty && store.diagram),
        onExportBackup: () => {
            if (store.diagram) {
                exportDiagramJson(store, { scope: 'all', includeCollapsed: false });
            }
        },
        onBeforeRedirect: () => {
            store.isDirty = false;
        }
    });

    // Register unsaved-changes hook for the decoupled global Logout button in session-heartbeat.js
    window.__nodeMindBeforeLogout = (proceedLogout) => {
        guardUnsavedChanges(proceedLogout);
    };

    document.querySelectorAll('.nm-tool-btn[data-tool]').forEach(btn => {
        btn.addEventListener('click', () => {
            canvas.pendingEdgeSource = null;
            if (btn.dataset.tool === 'select' || btn.dataset.tool === 'pan' || btn.dataset.tool === 'edge') {
                canvas.clearGhostPreview();
            }
            store.setTool(btn.dataset.tool);
        });
    });

    document.getElementById('btn-undo')?.addEventListener('click', () => store.undo());
    document.getElementById('btn-redo')?.addEventListener('click', () => store.redo());

    document.getElementById('btn-grid-toggle')?.addEventListener('click', () => {
        if (!store.diagram || !store.isEditMode()) return;
        store.mutate(diag => { diag.gridEnabled = !diag.gridEnabled; });
    });
    document.getElementById('btn-snap-toggle')?.addEventListener('click', () => {
        if (!store.diagram || !store.isEditMode()) return;
        store.mutate(diag => { diag.gridSnapEnabled = !diag.gridSnapEnabled; });
    });
    document.getElementById('btn-sticky-toggle')?.addEventListener('click', () => toggleStickyNotesVisibility());

    document.getElementById('btn-zoom-in')?.addEventListener('click', () => canvas.zoomByStep(1.18));
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => canvas.zoomByStep(0.84));
    document.getElementById('btn-fit-view')?.addEventListener('click', () => canvas.fitView());
    document.getElementById('btn-view-zoom-in')?.addEventListener('click', () => canvas.zoomByStep(1.18));
    document.getElementById('btn-view-zoom-out')?.addEventListener('click', () => canvas.zoomByStep(0.84));
    document.getElementById('btn-view-fit')?.addEventListener('click', () => canvas.fitView());

    document.getElementById('btn-import-unified')?.addEventListener('click', () => {
        const canEdit = store.isEditMode() && Boolean(store.diagram);
        modals.openUnifiedImport({
            canGroup: canEdit,
            canOverwrite: canEdit,
            defaultTarget: canEdit ? 'group' : 'new',
            onExecute: async (res) => {
                if (!res) return;

                if (res.target === 'new') {
                    const runCreateNew = async () => {
                        try {
                            const payload = res.kind === 'native'
                                ? { ...res.parsed, title: res.title || res.parsed.title }
                                : {
                                    title: res.built.title,
                                    description: t('import.importedDesc'),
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
                                    nodes: res.built.nodes,
                                    edges: res.built.edges
                                };
                            const created = await apiRequest('/api/diagrams/import', { method: 'POST', body: payload });
                            await refreshDiagramList();
                            store.loadDiagram(created);
                            localStorage.setItem('nodemind_last_diagram', created.id);
                            canvas.fitView();
                            showToast(t('import.successNew'), 'success');
                        } catch (err) {
                            showToast(err.message || t('err.UNKNOWN'), 'error');
                        }
                    };
                    guardUnsavedChanges(runCreateNew);
                    return;
                }

                if (!store.isEditMode() || !store.diagram) return;

                if (res.target === 'group') {
                    if (res.kind === 'native') {
                        const remapped = remapImportedGraphLocally(res.parsed);
                        if (!remapped.ok) {
                            showToast(t(`err.${remapped.errorCode}`), 'error');
                            return;
                        }
                        // Strip cross-diagram upload filenames safely (external URLs stay intact)
                        for (const n of remapped.nodes) {
                            if (n.imageSourceType === 'upload') {
                                n.imageSourceType = 'none';
                                n.imageFileName = null;
                            }
                        }
                        const wrapped = wrapRemappedNativeGraphAsSingleContainer(remapped.nodes, remapped.edges, res.title);
                        insertSingleContainerGraphIntoScope(wrapped.nodes, wrapped.edges, wrapped.rootContainerId);
                        showToast(t('import.successGroup', { count: wrapped.nodes.length }), 'success');
                    } else {
                        insertSingleContainerGraphIntoScope(res.built.nodes, res.built.edges, res.built.rootContainerId);
                        showToast(t('import.successGroup', { count: res.built.nodes.length }), 'success');
                    }
                    return;
                }

                if (res.target === 'overwrite') {
                    if (res.kind === 'native') {
                        const remapped = remapImportedGraphLocally(res.parsed);
                        if (!remapped.ok) {
                            showToast(t(`err.${remapped.errorCode}`), 'error');
                            return;
                        }
                        store.mutate(diag => {
                            if (res.parsed.backgroundColor !== undefined) diag.backgroundColor = res.parsed.backgroundColor;
                            if (typeof res.parsed.gridEnabled === 'boolean') diag.gridEnabled = res.parsed.gridEnabled;
                            if (typeof res.parsed.gridSnapEnabled === 'boolean') diag.gridSnapEnabled = res.parsed.gridSnapEnabled;
                            if (typeof res.parsed.gridSize === 'number') diag.gridSize = res.parsed.gridSize;
                            if (res.parsed.gridStyle) diag.gridStyle = res.parsed.gridStyle;
                            diag.nodes = remapped.nodes;
                            diag.edges = remapped.edges;
                        });
                    } else {
                        store.mutate(diag => {
                            diag.nodes = JSON.parse(JSON.stringify(res.built.nodes));
                            diag.edges = JSON.parse(JSON.stringify(res.built.edges));
                        });
                    }
                    store.setScope(null);
                    canvas.fitView();
                    showToast(t('import.successOverwrite'), 'success');
                }
            }
        });
    });

    // Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
        const modalOpen = !document.getElementById('modal-root')?.hidden;
        if (modalOpen) return;

        const typing = canvas.isTypingInInput(e.target);

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            if (store.canEditDiagram()) saveCurrentDiagram();
            return;
        }

        if (typing) return;

        // Alt + ArrowLeft -> Exit to Parent Scope (works in both Edit & View / Share mode!)
        if (e.altKey && e.key === 'ArrowLeft') {
            if (store.currentScopeParentId) {
                e.preventDefault();
                canvas.exitScopeAnimated();
            }
            return;
        }

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
            e.preventDefault();
            store.undo();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
            e.preventDefault();
            store.redo();
            return;
        }

        if (e.key === 'Escape') {
            if (extraToolsPortalEl && !extraToolsPortalEl.hidden) {
                closeExtraToolsFlyout();
                return;
            }
            if (canvas._quickEditEl && !canvas._quickEditEl.hidden) {
                canvas.closeQuickEditPopover();
                return;
            }
            const mobileOverlay = document.getElementById('mobile-nav-overlay');
            if (mobileOverlay && !mobileOverlay.hidden) {
                closeMobileMenu();
                return;
            }
            if (contextMenu?.isOpen()) {
                contextMenu.close();
                return;
            }
            const hadActiveTool = store.tool !== 'select' || Boolean(canvas.pendingEdgeSource) || Boolean(canvas.interaction);
            if (hadActiveTool) {
                canvas.cancelPendingTools();
                return;
            }
            if (store.selectedNodeId || store.selectedNodeIds.size > 0 || store.selectedEdgeId) {
                store.clearSelection();
                return;
            }
            if (store.currentScopeParentId) {
                canvas.exitScopeAnimated();
            }
            return;
        }

        if (!store.isEditMode()) return;

        // Clipboard & Multi-Selection shortcuts
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && store.selectedNodeIds.size > 0) {
            e.preventDefault();
            copyNodesToClipboard(store.getSelectedNodeIds());
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && store.selectedNodeIds.size > 0) {
            e.preventDefault();
            cutNodesToClipboard(store.getSelectedNodeIds());
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && store.selectedNodeIds.size > 0) {
            e.preventDefault();
            duplicateSelectedNodes();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g' && store.selectedNodeIds.size > 0) {
            e.preventDefault();
            canvas.groupSelectedNodes();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && store.clipboard) {
            e.preventDefault();
            pasteClipboard();
            return;
        }

        const k = e.key.toLowerCase();
        if (k === 'v') { canvas.clearGhostPreview(); store.setTool('select'); }
        else if (k === 'n') store.setTool('node');
        else if (k === 'g') store.setTool('container');
        else if (k === 'i') store.setTool('image');
        else if (k === 's') store.setTool('sticky');
        else if (k === 'l') { canvas.clearGhostPreview(); store.setTool('edge'); }
        else if (k === 'h') { canvas.clearGhostPreview(); store.setTool('pan'); }
        else if (e.key === 'Delete' || e.key === 'Backspace') {
            if (store.selectedNodeIds.size > 0) {
                canvas.requestDeleteSelectedNodes();
            } else if (store.selectedEdgeId) {
                const eid = store.selectedEdgeId;
                store.mutate(diag => { diag.edges = diag.edges.filter(ed => ed.id !== eid); });
                store.clearSelection();
            }
        }
    });
}

function updateShareViewCountDom(total, unique) {
    const totalEl = document.getElementById('share-view-count');
    const uniqueEl = document.getElementById('share-unique-view-count');
    if (totalEl && Number.isFinite(Number(total))) {
        totalEl.textContent = String(total);
    }
    if (uniqueEl && Number.isFinite(Number(unique))) {
        uniqueEl.textContent = String(unique);
    }
}

function scheduleShareViewBeacon(token) {
    if (!token) return;
    const sessionKey = `nm_share_viewed_${token}`;
    try {
        if (sessionStorage.getItem(sessionKey) === '1') {
            return;
        }
    } catch {}

    let fired = false;
    const send = async () => {
        if (fired || document.visibilityState !== 'visible') return;
        fired = true;
        try {
            const res = await apiRequest(`/api/public/share/${encodeURIComponent(token)}/view`, {
                method: 'POST',
                skipAuthRedirect: true
            });
            if (res) {
                updateShareViewCountDom(res.shareViewCount, res.shareUniqueUserViewCount);
            }
            try { sessionStorage.setItem(sessionKey, '1'); } catch {}
        } catch {
            // Silently ignore view-beacon errors so viewing is never interrupted
        }
    };

    if (document.visibilityState === 'visible') {
        send();
    } else {
        const onVis = () => {
            if (document.visibilityState === 'visible') {
                document.removeEventListener('visibilitychange', onVis);
                send();
            }
        };
        document.addEventListener('visibilitychange', onVis);
    }
}

async function bootstrap() {
    applyI18n(document);
    try {
        const pillEl = document.getElementById('canvas-status-pill');
        const wsEl = document.getElementById('workspace-main');
        if (pillEl) {
            hintController = new CollapsibleHintController(pillEl, {
                hintId: isSharePage ? 'share-status' : 'workspace-status',
                mountParent: wsEl,
                onOpenDetail: (text) => {
                    modals.openHintDialog({
                        currentHint: text,
                        isEditMode: store.isEditMode(),
                        currentTool: store.tool
                    });
                }
            });
        }
    } catch (err) {
        console.warn('[NodeMind] Hint controller init failed:', err);
        hintController = null;
    }
    bindWorkspaceEvents();

    if (isSharePage && shareToken) {
        try {
            const detail = await apiRequest(`/api/share/${encodeURIComponent(shareToken)}`, { skipAuthRedirect: true });
            store.loadDiagram(detail);
            updateShareViewCountDom(detail.shareViewCount, detail.shareUniqueUserViewCount);
            if (store.mode !== 'view') {
                store.setMode('view');
            }
            canvas.fitView();
            scheduleShareViewBeacon(shareToken);
        } catch (err) {
            showToast(err.message, 'error');
        }
        return;
    }

    try {
        const me = await apiRequest('/api/auth/me');
        if (!me?.authenticated || !me.user) {
            if (me?.code === 'SESSION_REPLACED') {
                handleSessionReplaced();
                return;
            }
            window.location.href = '/login';
            return;
        }
        store.user = me.user;

        applyTheme(me.user.preferredTheme || 'dark', false);
        setLang(me.user.preferredLanguage || 'zh-TW');

        const av = document.getElementById('account-avatar');
        const un = document.getElementById('account-username');
        const em = document.getElementById('account-email');
        const shownName = me.user.displayName || me.user.username;
        if (av) {
            const setInitial = () => { av.textContent = (shownName || '?')[0].toUpperCase(); };
            if (me.user.avatarFileName) {
                av.textContent = '';
                const img = document.createElement('img');
                img.src = `/api/auth/avatar/${encodeURIComponent(me.user.avatarFileName)}`;
                img.alt = shownName;
                img.className = 'nm-avatar-img';
                img.onerror = setInitial;
                av.appendChild(img);
            } else if (me.user.googlePictureUrl) {
                av.textContent = '';
                const img = document.createElement('img');
                img.src = me.user.googlePictureUrl;
                img.alt = shownName;
                img.className = 'nm-avatar-img';
                img.referrerPolicy = 'no-referrer';
                img.onerror = setInitial;
                av.appendChild(img);
            } else {
                setInitial();
            }
        }
        if (un) un.textContent = shownName;
        if (em) em.textContent = me.user.email;

        await refreshDiagramList();
        if (store.diagramList.length === 0) {
            const first = await apiRequest('/api/diagrams', {
                method: 'POST',
                body: { title: t('diagram.defaultNewTitle'), description: '' }
            });
            await refreshDiagramList();
            store.loadDiagram(first);
        } else {
            const preferredId = initialDiagramIdFromPage || localStorage.getItem('nodemind_last_diagram');
            const target = store.diagramList.find(x => x.id === preferredId) || store.diagramList[0];
            await openDiagramById(target.id);
        }
    } catch (err) {
        showToast(err.message || t('err.UNKNOWN'), 'error');
    }
}

document.addEventListener('DOMContentLoaded', bootstrap);
