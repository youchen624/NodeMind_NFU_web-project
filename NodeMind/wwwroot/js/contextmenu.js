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

        this.bindEvents();
    }

    isOpen() {
        return Boolean(this.menuEl);
    }

    close() {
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
            this.openAtPoint(e.clientX, e.clientY, e.target, e.ctrlKey);
        });

        window.addEventListener('pointerdown', (e) => {
            if (this.menuEl && !this.menuEl.contains(e.target)) {
                this.close();
            }
        });
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.menuEl) {
                this.close();
            }
        });
        window.addEventListener('resize', () => this.close());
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
        menu.style.left = `${x}px`;
        menu.style.top = `${y}px`;
    }

    buildMenuDom(items, isSubmenu) {
        const ul = document.createElement('div');
        ul.className = isSubmenu ? 'nm-ctx-menu nm-ctx-submenu' : 'nm-ctx-menu';
        ul.setAttribute('role', 'menu');

        for (const item of items) {
            if (item.sep) {
                const sep = document.createElement('div');
                sep.className = 'nm-ctx-sep';
                ul.appendChild(sep);
                continue;
            }

            if (item.children) {
                const row = document.createElement('div');
                row.className = 'nm-ctx-item nm-ctx-has-sub';
                const icon = document.createElement('span');
                icon.className = 'nm-ctx-icon';
                icon.textContent = item.icon || '';
                const label = document.createElement('span');
                label.className = 'nm-ctx-label';
                label.textContent = item.label;
                const arrow = document.createElement('span');
                arrow.className = 'nm-ctx-shortcut';
                arrow.textContent = '▸';
                const sub = this.buildMenuDom(item.children, true);
                row.append(icon, label, arrow, sub);

                const openSubmenu = () => {
                    const isCompact = window.innerWidth <= 768;
                    if (isCompact) {
                        ul.querySelectorAll(':scope > .nm-ctx-has-sub.is-sub-open').forEach(other => {
                            if (other !== row) other.classList.remove('is-sub-open');
                        });
                        row.classList.add('is-sub-open');
                        return;
                    }
                    const rowRect = row.getBoundingClientRect();
                    sub.classList.remove('flip-left', 'flip-up');
                    sub.style.display = 'block';
                    const subRect = sub.getBoundingClientRect();
                    if (rowRect.right + subRect.width > window.innerWidth - 8) {
                        sub.classList.add('flip-left');
                    }
                    if (rowRect.top + subRect.height > window.innerHeight - 8) {
                        sub.classList.add('flip-up');
                    }
                };
                const closeSubmenu = () => {
                    row.classList.remove('is-sub-open');
                    sub.style.display = '';
                };

                const canHover = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: hover)').matches;
                if (canHover) {
                    row.addEventListener('mouseenter', openSubmenu);
                    row.addEventListener('mouseleave', closeSubmenu);
                }
                row.addEventListener('click', (ev) => {
                    if (ev.target.closest('.nm-ctx-submenu')) return;
                    ev.stopPropagation();
                    const isOpen = row.classList.contains('is-sub-open') || sub.style.display === 'block';
                    if (isOpen) {
                        closeSubmenu();
                    } else {
                        openSubmenu();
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
