// Custom Canvas Context Menu (4 Contexts: Canvas Empty / Node & Container / Edge / Waypoint Handle)
// Strictly scoped to #canvas-stage; never interferes with inputs, textareas, or modals!

import { t } from './i18n.js';
import { findInsertIndexForPoint } from './geometry.js';

export class ContextMenuManager {
    constructor(store, canvas, actions) {
        this.store = store;
        this.canvas = canvas;
        this.actions = actions;
        this.menuEl = null;
        this.submenuEl = null;
        this.activeSubRow = null;
        this._subCloseTimer = null;

        this.bindEvents();
    }

    isOpen() {
        return Boolean(this.menuEl);
    }

    cancelSubmenuClose() {
        if (this._subCloseTimer) {
            clearTimeout(this._subCloseTimer);
            this._subCloseTimer = null;
        }
    }

    scheduleSubmenuClose(delayMs = 220) {
        this.cancelSubmenuClose();
        this._subCloseTimer = setTimeout(() => {
            this._subCloseTimer = null;
            this.closeSubmenu();
        }, delayMs);
    }

    closeSubmenu() {
        this.cancelSubmenuClose();
        if (this.submenuEl) {
            this.submenuEl.remove();
            this.submenuEl = null;
        }
        if (this.activeSubRow) {
            this.activeSubRow.classList.remove('is-sub-open');
            this.activeSubRow.setAttribute('aria-expanded', 'false');
            this.activeSubRow = null;
        }
    }

    close() {
        this.closeSubmenu();
        if (this.menuEl) {
            this.menuEl.remove();
            this.menuEl = null;
        }
    }

    bindEvents() {
        const stage = document.getElementById('canvas-stage');
        if (!stage) return;

        stage.addEventListener('contextmenu', (e) => {
            // Never intercept inside input/textarea/modals
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.closest('#modal-root')) {
                return;
            }
            if (!this.store.diagram) return;

            e.preventDefault();
            e.stopPropagation();

            this.canvas.clearGhostPreview();
            this.canvas.closeQuickEditPopover?.();
            this.openAtPoint(e.clientX, e.clientY, e.target, e.ctrlKey);
        });

        window.addEventListener('pointerdown', (e) => {
            if (!this.menuEl) return;
            const inMain = this.menuEl.contains(e.target);
            const inSub = Boolean(this.submenuEl && this.submenuEl.contains(e.target));
            if (!inMain && !inSub) {
                this.close();
            }
        });
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.menuEl) {
                this.close();
            }
        });
        window.addEventListener('resize', () => this.close());
        window.addEventListener('scroll', (e) => {
            if (!this.menuEl) return;
            if (e.target === this.menuEl || this.menuEl.contains(e.target)) {
                this.closeSubmenu();
                return;
            }
            if (this.submenuEl && (e.target === this.submenuEl || this.submenuEl.contains(e.target))) {
                return;
            }
            this.close();
        }, { capture: true, passive: true });
    }

    openAtPoint(clientX, clientY, targetEl, ctrlKey = false) {
        if (!this.store.diagram) return;
        this.canvas.clearGhostPreview();
        this.openForEvent({
            clientX,
            clientY,
            target: targetEl || document.getElementById('nodemind-svg'),
            ctrlKey
        });
    }

    openForNode(nodeId, clientX, clientY) {
        if (!this.store.diagram) return;
        this.close();
        const isEdit = this.store.isEditMode();
        if (this.store.selectedNodeId !== nodeId) {
            this.store.selectNode(nodeId);
        }
        const items = this.buildNodeMenu(nodeId, isEdit);
        this.renderMenu(clientX, clientY, items);
    }

    openForEdge(edgeId, clientX, clientY) {
        if (!this.store.diagram) return;
        this.close();
        const isEdit = this.store.isEditMode();
        this.store.selectEdge(edgeId);
        const world = this.canvas.screenToWorld(clientX, clientY);
        const items = this.buildEdgeMenu(edgeId, world, isEdit);
        this.renderMenu(clientX, clientY, items);
    }

    openForMultiSelection(clientX, clientY) {
        if (!this.store.diagram || !this.store.isEditMode()) return;
        this.close();
        const items = this.buildMultiSelectionMenu();
        this.renderMenu(clientX, clientY, items);
    }

    openForEvent(e) {
        this.close();
        const isEdit = this.store.isEditMode();
        const world = this.canvas.screenToWorld(e.clientX, e.clientY);

        // Priority 1: Waypoint Handle
        const wpEl = e.target.closest('[data-waypoint-index]');
        if (wpEl && isEdit) {
            const edgeId = wpEl.getAttribute('data-waypoint-edge-id') || this.store.selectedEdgeId;
            const wpIdx = Number(wpEl.getAttribute('data-waypoint-index'));
            const items = this.buildWaypointMenu(edgeId, wpIdx);
            this.renderMenu(e.clientX, e.clientY, items);
            return;
        }

        // Priority 2: Edge
        const edgeEl = e.target.closest('[data-edge-id]');
        if (edgeEl) {
            const edgeId = edgeEl.getAttribute('data-edge-id');
            this.store.selectEdge(edgeId);
            const items = this.buildEdgeMenu(edgeId, world, isEdit);
            this.renderMenu(e.clientX, e.clientY, items);
            return;
        }

        // Priority 3: Node / Container (or active Multi-Selection)
        const nodeEl = e.target.closest('[data-node-id]');
        if (nodeEl) {
            const nodeId = nodeEl.getAttribute('data-node-id');
            if (isEdit && this.store.selectedNodeIds.size > 1 && this.store.isNodeSelected(nodeId)) {
                const items = this.buildMultiSelectionMenu();
                this.renderMenu(e.clientX, e.clientY, items);
                return;
            }
            if (this.store.selectedNodeId !== nodeId || this.store.selectedNodeIds.size > 1) {
                this.store.selectNode(nodeId);
            }
            const items = this.buildNodeMenu(nodeId, isEdit);
            this.renderMenu(e.clientX, e.clientY, items);
            return;
        }

        // Priority 4: Empty Canvas
        const items = this.buildCanvasMenu(world, isEdit, e.ctrlKey);
        this.renderMenu(e.clientX, e.clientY, items);
    }

    buildWaypointMenu(edgeId, wpIdx) {
        return [
            { icon: '✕', label: t('ctx.deleteWaypoint'), danger: true, action: () => this.canvas.deleteEdgeWaypoint(edgeId, wpIdx) },
            { icon: '↺', label: t('ctx.resetEdgePath'), action: () => this.canvas.resetEdgeWaypoints(edgeId) }
        ];
    }

    buildEdgeMenu(edgeId, world, isEdit) {
        const edge = this.store.diagram?.edges.find(e => e.id === edgeId);
        if (!edge) return [];

        if (!isEdit) {
            return [
                { icon: 'ℹ', label: t('ctx.viewEdgeInfo'), action: () => this.actions.viewEdgeInfo(edge) }
            ];
        }

        const geom = this.canvas.edgeGeomCache.get(edgeId);
        const insertIdx = geom ? findInsertIndexForPoint(geom, world.x, world.y) : 0;

        return [
            { icon: '✎', label: t('ctx.editEdge'), action: () => this.actions.openEdgeModal(edgeId) },
            { icon: '+', label: t('ctx.addWaypointHere'), action: () => this.canvas.insertEdgeWaypointAt(edgeId, insertIdx, world.x, world.y) },
            { icon: '↺', label: t('ctx.resetEdgePath'), action: () => this.canvas.resetEdgeWaypoints(edgeId) },
            { sep: true },
            {
                icon: '→',
                label: t('ctx.arrowSubmenu'),
                children: [
                    ['forward', 'edge.arrowForward'],
                    ['backward', 'edge.arrowBackward'],
                    ['both', 'edge.arrowBoth'],
                    ['none', 'edge.arrowNone']
                ].map(([val, key]) => ({
                    icon: edge.arrowType === val ? '✓' : '',
                    label: t(key),
                    action: () => this.store.mutate(d => { const ed = d.edges.find(x => x.id === edgeId); if (ed) ed.arrowType = val; })
                }))
            },
            {
                icon: '∿',
                label: t('ctx.curveSubmenu'),
                children: [
                    ['straight', 'edge.curveStraight'],
                    ['bezier', 'edge.curveBezier'],
                    ['orthogonal', 'edge.curveOrthogonal']
                ].map(([val, key]) => ({
                    icon: edge.curveType === val ? '✓' : '',
                    label: t(key),
                    action: () => this.store.mutate(d => { const ed = d.edges.find(x => x.id === edgeId); if (ed) ed.curveType = val; })
                }))
            },
            {
                icon: '┄',
                label: t('ctx.lineStyleSubmenu'),
                children: [
                    ['solid', 'node.styleSolid'],
                    ['dashed', 'node.styleDashed'],
                    ['dotted', 'node.styleDotted']
                ].map(([val, key]) => ({
                    icon: edge.lineStyle === val ? '✓' : '',
                    label: t(key),
                    action: () => this.store.mutate(d => { const ed = d.edges.find(x => x.id === edgeId); if (ed) ed.lineStyle = val; })
                }))
            },
            {
                icon: '⇄',
                label: t('ctx.reverseEdge'),
                action: () => this.store.mutate(d => {
                    const ed = d.edges.find(x => x.id === edgeId);
                    if (!ed) return;
                    [ed.sourceNodeId, ed.targetNodeId] = [ed.targetNodeId, ed.sourceNodeId];
                    [ed.sourceAnchorMode, ed.targetAnchorMode] = [ed.targetAnchorMode, ed.sourceAnchorMode];
                    [ed.sourceAnchorX, ed.targetAnchorX] = [ed.targetAnchorX, ed.sourceAnchorX];
                    [ed.sourceAnchorY, ed.targetAnchorY] = [ed.targetAnchorY, ed.sourceAnchorY];
                    ed.labelPositionT = Math.round((1 - (ed.labelPositionT ?? 0.5)) * 1000) / 1000;
                    if (ed.waypointsJson) {
                        try {
                            const arr = JSON.parse(ed.waypointsJson);
                            if (Array.isArray(arr)) ed.waypointsJson = JSON.stringify(arr.reverse());
                        } catch {}
                    }
                })
            },
            { sep: true },
            {
                icon: '🗑',
                label: t('ctx.deleteEdge'),
                shortcut: 'Del',
                danger: true,
                action: () => {
                    this.store.mutate(d => { d.edges = d.edges.filter(x => x.id !== edgeId); });
                    this.store.clearSelection();
                }
            }
        ];
    }

    buildNodeMenu(nodeId, isEdit) {
        const node = this.store.diagram?.nodes.find(n => n.id === nodeId);
        if (!node) return [];
        const isContainer = node.nodeType === 'container';

        if (!isEdit) {
            const items = [
                { icon: '📄', label: t('ctx.viewContent'), action: () => this.actions.openNodeViewer(nodeId) }
            ];
            if (isContainer) {
                items.push(
                    { icon: '↗', label: t('ctx.enterContainer'), action: () => this.canvas.enterScopeAndFitIfNeeded(nodeId) },
                    { icon: '▣', label: node.isCollapsed ? t('ring.expandPreview') : t('ring.collapsePreview'), action: () => this.canvas.toggleContainerCollapse(nodeId) }
                );
            }
            items.push({ icon: '◎', label: t('ctx.locateInOutline'), action: () => this.actions.locateInOutline(nodeId) });
            return items;
        }

        const isSticky = node.nodeType === 'sticky';
        const items = [];
        if (isContainer) {
            items.push(
                { icon: '↗', label: t('ctx.focusEditContainer'), shortcut: 'DblClick', action: () => this.canvas.enterScopeAndFitIfNeeded(nodeId, { animate: true }) },
                { icon: '▣', label: node.isCollapsed ? t('ring.expandPreview') : t('ring.collapsePreview'), action: () => this.canvas.toggleContainerCollapse(nodeId) },
                { icon: '+', label: t('ctx.addChildInside'), action: () => this.canvas.addChildToContainer(nodeId) },
                { icon: '⊟', label: t('ctx.ungroupContainer'), action: () => this.canvas.ungroupContainer(nodeId) },
                { sep: true }
            );
        }

        items.push(
            { icon: '✎', label: isContainer ? t('ctx.containerSettings') : t('ctx.editProps'), action: () => this.actions.openNodeModal(nodeId) },
            { icon: '📝', label: t('ctx.editContent'), action: () => this.actions.openNodeModal(nodeId, { focusContent: true }) },
            { icon: node.isChecked ? '☑' : '☐', label: node.isChecked ? t('ctx.markUnchecked') : t('ctx.markChecked'), action: () => this.canvas.toggleNodeChecked(nodeId) }
        );
        if (!isSticky) {
            items.push({ icon: '⤤', label: t('ctx.connectFromHere'), action: () => this.canvas.startEdgeFromNode(nodeId) });
        }
        items.push(
            { sep: true },
            { icon: '⎘', label: t('ctx.copy'), shortcut: 'Ctrl+C', action: () => this.actions.copyNode(nodeId) },
            { icon: '⧉', label: t('ctx.duplicate'), action: () => this.actions.duplicateNode(nodeId) },
            { icon: '✂', label: t('ctx.cut'), shortcut: 'Ctrl+X', action: () => this.actions.cutNode(nodeId) },
            { sep: true }
        );

        if (node.parentNodeId) {
            items.push({ icon: '↖', label: t('ctx.moveToParent'), action: () => this.canvas.moveNodeToParentScope(nodeId) });
        }
        items.push({ icon: '↪', label: t('ctx.moveToContainer'), action: () => this.actions.openMoveToContainerModal(nodeId) });

        items.push({
            icon: '⇅',
            label: t('ctx.zOrderSubmenu'),
            children: [
                { icon: '⤒', label: t('ring.bringFront'), action: () => this.actions.adjustZOrder(nodeId, 'front') },
                { icon: '↑', label: t('ctx.moveForward'), action: () => this.actions.adjustZOrder(nodeId, 'up') },
                { icon: '↓', label: t('ctx.moveBackward'), action: () => this.actions.adjustZOrder(nodeId, 'down') },
                { icon: '⤓', label: t('ring.sendBack'), action: () => this.actions.adjustZOrder(nodeId, 'back') }
            ]
        });

        items.push(
            { sep: true },
            { icon: '🗑', label: t('common.delete'), shortcut: 'Del', danger: true, action: () => this.canvas.requestDeleteNode(nodeId) }
        );

        return items;
    }

    buildMultiSelectionMenu() {
        const count = this.store.selectedNodeIds.size;
        return [
            { icon: '▣', label: `${t('multi.group')} (${count})`, shortcut: 'Ctrl+G', action: () => this.canvas.groupSelectedNodes() },
            { icon: '↪', label: t('ctx.moveToContainer'), action: () => this.actions.openMoveToContainerModal(this.store.getSelectedNodeIds()) },
            { sep: true },
            { icon: '⎘', label: t('ctx.copy'), shortcut: 'Ctrl+C', action: () => this.actions.copySelected?.() },
            { icon: '⧉', label: t('multi.duplicate'), shortcut: 'Ctrl+D', action: () => this.actions.duplicateSelected?.() },
            { icon: '✂', label: t('ctx.cut'), shortcut: 'Ctrl+X', action: () => this.actions.cutSelected?.() },
            { sep: true },
            { icon: '🗑', label: `${t('common.delete')} (${count})`, shortcut: 'Del', danger: true, action: () => this.canvas.requestDeleteSelectedNodes() }
        ];
    }

    buildCanvasMenu(world, isEdit, ctrlKey) {
        const d = this.store.diagram;
        const inSubScope = Boolean(this.store.currentScopeParentId);

        if (!isEdit) {
            const items = [];
            if (inSubScope) {
                items.push({ icon: '←', label: t('ctx.backToParent'), shortcut: 'Alt+←', action: () => this.actions.exitScope() });
                items.push({ sep: true });
            }
            items.push(
                { icon: '⛶', label: t('tool.fitView'), action: () => this.canvas.fitView() },
                { icon: '1:1', label: t('ctx.resetZoom'), action: () => this.canvas.resetZoom() },
                { icon: '📌', label: this.store.showStickyNotes ? t('sticky.hideAll') : t('sticky.showAll'), action: () => this.actions.toggleStickyVisibility() },
                { icon: '☰', label: t('ctx.toggleOutline'), action: () => this.actions.toggleOutline() }
            );
            const canDownload = !this.store.isPublicShare || Boolean(d?.allowPublicDownload);
            if (canDownload) {
                items.push(
                    { sep: true },
                    { icon: '⬇', label: t('nav.downloadPng'), action: () => this.actions.exportPng() },
                    { icon: '⬇', label: t('nav.downloadSvg'), action: () => this.actions.exportSvg() },
                    { icon: '⬇', label: t('nav.downloadJson'), action: () => this.actions.exportJson() }
                );
            }
            return items;
        }

        const items = [
            { icon: '▢', label: t('ctx.addNodeHere'), action: () => this.canvas.createNodeAt('node', world.x, world.y, ctrlKey) },
            { icon: '▣', label: t('ctx.addContainerHere'), action: () => this.canvas.createNodeAt('container', world.x, world.y, ctrlKey) },
            { icon: '🖼', label: t('ctx.addImageHere'), action: () => this.canvas.createNodeAt('image', world.x, world.y, ctrlKey) },
            { icon: '📌', label: t('ctx.addStickyHere'), action: () => this.canvas.createNodeAt('sticky', world.x, world.y, ctrlKey) },
            { icon: '👁', label: this.store.showStickyNotes ? t('sticky.hideAll') : t('sticky.showAll'), action: () => this.actions.toggleStickyVisibility() },
            {
                icon: '📋',
                label: t('ctx.pasteHere'),
                shortcut: 'Ctrl+V',
                disabled: !this.store.clipboard,
                action: () => this.actions.pasteAt(world.x, world.y)
            }
        ];

        if (inSubScope) {
            items.push(
                { sep: true },
                { icon: '←', label: t('ctx.backToParent'), shortcut: 'Alt+←', action: () => this.actions.exitScope() }
            );
        }

        items.push(
            { sep: true },
            { icon: '↶', label: t('tool.undo'), shortcut: 'Ctrl+Z', disabled: this.store.undoStack.length === 0, action: () => this.store.undo() },
            { icon: '↷', label: t('tool.redo'), shortcut: 'Ctrl+Y', disabled: this.store.redoStack.length === 0, action: () => this.store.redo() },
            { sep: true },
            { icon: d?.gridEnabled ? '✓' : '', label: t('tool.gridToggle'), action: () => this.store.mutate(diag => { diag.gridEnabled = !diag.gridEnabled; }) },
            { icon: d?.gridSnapEnabled ? '✓' : '', label: t('ctx.toggleSnap'), action: () => this.store.mutate(diag => { diag.gridSnapEnabled = !diag.gridSnapEnabled; }) },
            { icon: '⛶', label: t('tool.fitView'), action: () => this.canvas.fitView() },
            { icon: '1:1', label: t('ctx.resetZoom'), action: () => this.canvas.resetZoom() },
            { icon: '☰', label: t('ctx.toggleOutline'), action: () => this.actions.toggleOutline() },
            { sep: true },
            { icon: '💾', label: t('nav.save'), shortcut: 'Ctrl+S', action: () => this.actions.saveDiagram() }
        );

        return items;
    }

    renderMenu(clientX, clientY, items) {
        if (!items || items.length === 0) return;
        this.canvas.closeQuickEditPopover?.();
        const menu = this.buildMenuDom(items, false);
        menu.style.left = `${clientX}px`;
        menu.style.top = `${clientY}px`;
        document.body.appendChild(menu);
        this.menuEl = menu;

        // Clamp within viewport boundaries so menu never overflows
        const rect = menu.getBoundingClientRect();
        const pad = 8;
        let x = clientX;
        let y = clientY;
        if (x + rect.width > window.innerWidth - pad) {
            x = Math.max(pad, window.innerWidth - rect.width - pad);
        }
        if (y + rect.height > window.innerHeight - pad) {
            y = Math.max(pad, window.innerHeight - rect.height - pad);
        }
        menu.style.left = `${Math.round(x)}px`;
        menu.style.top = `${Math.round(y)}px`;
    }

    openSubmenuPortal(row, childItems) {
        this.cancelSubmenuClose();
        if (this.activeSubRow === row && this.submenuEl && document.body.contains(this.submenuEl)) {
            return;
        }
        this.closeSubmenu();

        const sub = this.buildMenuDom(childItems, true);
        sub.style.left = '0px';
        sub.style.top = '0px';
        sub.style.visibility = 'hidden';

        sub.addEventListener('pointerenter', (ev) => {
            if (ev.pointerType === 'mouse') this.cancelSubmenuClose();
        });
        sub.addEventListener('pointerleave', (ev) => {
            if (ev.pointerType === 'mouse') this.scheduleSubmenuClose(220);
        });
        sub.addEventListener('pointerdown', (ev) => ev.stopPropagation());

        document.body.appendChild(sub);
        this.submenuEl = sub;
        this.activeSubRow = row;
        row.classList.add('is-sub-open');
        row.setAttribute('aria-expanded', 'true');

        const pad = 8;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const mainRect = this.menuEl ? this.menuEl.getBoundingClientRect() : row.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        sub.style.maxHeight = `${Math.max(120, vh - pad * 2)}px`;
        const subRect = sub.getBoundingClientRect();
        const subW = Math.min(subRect.width || 190, vw - pad * 2);
        const subH = Math.min(subRect.height || 160, vh - pad * 2);

        let left;
        let top = rowRect.top - 5;

        const fitsRight = mainRect.right + 4 + subW <= vw - pad;
        const fitsLeft = mainRect.left - 4 - subW >= pad;

        if (fitsRight) {
            left = mainRect.right + 4;
        } else if (fitsLeft) {
            left = mainRect.left - subW - 4;
        } else {
            // Narrow mobile viewport: anchor cleanly below trigger row, clamped within viewport width
            left = Math.max(pad, Math.min(vw - subW - pad, mainRect.left + 16));
            const belowTop = rowRect.bottom + 4;
            if (belowTop + subH <= vh - pad) {
                top = belowTop;
            } else {
                top = Math.max(pad, rowRect.top - subH - 4);
            }
        }

        if (top + subH > vh - pad) {
            top = Math.max(pad, Math.min(vh - subH - pad, rowRect.bottom - subH + 5));
        }
        if (top < pad) {
            top = pad;
        }

        sub.style.left = `${Math.round(left)}px`;
        sub.style.top = `${Math.round(top)}px`;
        sub.style.visibility = '';
    }

    buildMenuDom(items, isSubmenu) {
        const ul = document.createElement('div');
        ul.className = isSubmenu ? 'nm-ctx-menu nm-ctx-submenu-portal' : 'nm-ctx-menu';
        ul.setAttribute('role', 'menu');

        for (const item of items) {
            if (item.sep) {
                const sep = document.createElement('div');
                sep.className = 'nm-ctx-sep';
                ul.appendChild(sep);
                continue;
            }

            if (item.children) {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'nm-ctx-item nm-ctx-has-sub';
                row.setAttribute('aria-haspopup', 'menu');
                row.setAttribute('aria-expanded', 'false');

                const icon = document.createElement('span');
                icon.className = 'nm-ctx-icon';
                icon.textContent = item.icon || '';
                const label = document.createElement('span');
                label.className = 'nm-ctx-label';
                label.textContent = item.label;
                const arrow = document.createElement('span');
                arrow.className = 'nm-ctx-shortcut';
                arrow.textContent = '▸';
                row.append(icon, label, arrow);

                row.addEventListener('pointerenter', (ev) => {
                    if (ev.pointerType !== 'mouse') return;
                    this.openSubmenuPortal(row, item.children);
                });
                row.addEventListener('pointerleave', (ev) => {
                    if (ev.pointerType !== 'mouse') return;
                    this.scheduleSubmenuClose(220);
                });
                row.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    if (this.activeSubRow === row && this.submenuEl) {
                        this.closeSubmenu();
                    } else {
                        this.openSubmenuPortal(row, item.children);
                    }
                });

                ul.appendChild(row);
                continue;
            }

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nm-ctx-item' + (item.danger ? ' is-danger' : '');
            btn.disabled = Boolean(item.disabled);

            const icon = document.createElement('span');
            icon.className = 'nm-ctx-icon';
            icon.textContent = item.icon || '';

            const label = document.createElement('span');
            label.className = 'nm-ctx-label';
            label.textContent = item.label;

            const shortcut = document.createElement('span');
            shortcut.className = 'nm-ctx-shortcut';
            shortcut.textContent = item.shortcut || '';

            btn.append(icon, label, shortcut);
            if (!isSubmenu) {
                btn.addEventListener('pointerenter', (ev) => {
                    if (ev.pointerType === 'mouse' && this.submenuEl) {
                        this.scheduleSubmenuClose(120);
                    }
                });
            }
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                if (item.disabled) return;
                this.close();
                item.action?.();
            });
            ul.appendChild(btn);
        }

        return ul;
    }
}
