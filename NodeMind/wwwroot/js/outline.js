import { t } from './i18n.js';
import { showToast } from './api.js';
import { getAncestorIds, groupParallelEdges } from './geometry.js';

export class OutlinePanel {
    constructor(store, canvas, { duplicateNodeTree, openNodeModal, openNodeContextMenu, requestDeleteNode, onRevealStickies } = {}) {
        this.store = store;
        this.canvas = canvas;
        this.duplicateNodeTree = duplicateNodeTree;
        this.openNodeModal = openNodeModal;
        this.openNodeContextMenu = openNodeContextMenu;
        this.requestDeleteNode = requestDeleteNode;
        this.onRevealStickies = onRevealStickies;

        this.panel = document.getElementById('outline-panel');
        this.backdrop = document.getElementById('outline-backdrop');
        this.treeEl = document.getElementById('outline-tree');
        this.searchInput = document.getElementById('outline-search-input');
        this.tabNodesBtn = document.getElementById('btn-outline-tab-nodes');
        this.tabEdgesBtn = document.getElementById('btn-outline-tab-edges');
        this.tabStickiesBtn = document.getElementById('btn-outline-tab-stickies');
        this.edgeScopeFilterWrap = document.getElementById('outline-edge-scope-wrap');
        this.edgeScopeFilter = document.getElementById('outline-edge-scope-filter');

        this.activeTab = 'nodes'; // 'nodes' | 'edges' | 'stickies'
        this.edgeScopeMode = 'all'; // 'all' | 'current'
        this.collapsedInTree = new Set();
        this.searchQuery = '';

        this.searchInput?.addEventListener('input', () => {
            this.searchQuery = this.searchInput.value.trim().toLowerCase();
            this.render();
        });

        this.tabNodesBtn?.addEventListener('click', () => {
            this.activeTab = 'nodes';
            this.render();
        });

        this.tabEdgesBtn?.addEventListener('click', () => {
            this.activeTab = 'edges';
            this.render();
        });

        this.tabStickiesBtn?.addEventListener('click', () => {
            this.activeTab = 'stickies';
            this.render();
        });

        this.edgeScopeFilter?.addEventListener('change', (e) => {
            this.edgeScopeMode = e.target.value === 'current' ? 'current' : 'all';
            this.render();
        });

        this.backdrop?.addEventListener('click', () => this.toggle(false));
    }

    toggle(forceState = null) {
        if (!this.panel) return;
        const isOpen = forceState !== null ? forceState : !this.panel.classList.contains('open');
        this.panel.classList.toggle('open', isOpen);
        document.getElementById('btn-toggle-outline')?.classList.toggle('active', isOpen);
        document.getElementById('btn-mobile-outline')?.classList.toggle('active', isOpen);
        if (this.backdrop) {
            this.backdrop.hidden = !isOpen;
        }
        if (isOpen) this.render();
    }

    updateTabsUi() {
        const d = this.store.diagram;
        const allNodes = d?.nodes || [];
        const nodeCount = allNodes.filter(n => n.nodeType !== 'sticky').length;
        const stickyCount = allNodes.filter(n => n.nodeType === 'sticky').length;
        const edgeCount = d?.edges?.length || 0;

        if (this.tabNodesBtn) {
            const isActive = this.activeTab === 'nodes';
            this.tabNodesBtn.classList.toggle('active', isActive);
            this.tabNodesBtn.setAttribute('aria-selected', String(isActive));
            this.tabNodesBtn.textContent = `${t('outline.tabNodes')} (${nodeCount})`;
        }
        if (this.tabEdgesBtn) {
            const isActive = this.activeTab === 'edges';
            this.tabEdgesBtn.classList.toggle('active', isActive);
            this.tabEdgesBtn.setAttribute('aria-selected', String(isActive));
            this.tabEdgesBtn.textContent = `${t('outline.tabEdges')} (${edgeCount})`;
        }
        if (this.tabStickiesBtn) {
            const isActive = this.activeTab === 'stickies';
            this.tabStickiesBtn.classList.toggle('active', isActive);
            this.tabStickiesBtn.setAttribute('aria-selected', String(isActive));
            this.tabStickiesBtn.textContent = `${t('outline.tabStickies')} (${stickyCount})`;
        }
        if (this.edgeScopeFilterWrap) {
            this.edgeScopeFilterWrap.hidden = this.activeTab !== 'edges';
        }
        if (this.searchInput) {
            this.searchInput.placeholder = this.activeTab === 'edges'
                ? t('outline.searchEdges')
                : (this.activeTab === 'stickies' ? t('outline.searchStickies') : t('outline.search'));
        }
    }

    render() {
        if (!this.treeEl) return;
        this.updateTabsUi();
        this.treeEl.replaceChildren();

        if (this.activeTab === 'edges') {
            this.renderEdgesOutline();
            return;
        }
        if (this.activeTab === 'stickies') {
            this.renderStickiesOutline();
            return;
        }
        this.renderNodesOutline();
    }

    renderNodesOutline() {
        const d = this.store.diagram;
        const nonStickyNodes = d ? d.nodes.filter(n => n.nodeType !== 'sticky') : [];
        if (nonStickyNodes.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'nm-outline-empty';
            empty.textContent = t('outline.empty');
            this.treeEl.appendChild(empty);
            return;
        }

        const childrenByParent = new Map();
        const nodeIds = new Set(nonStickyNodes.map(n => n.id));
        for (const n of nonStickyNodes) {
            const pid = (n.parentNodeId && nodeIds.has(n.parentNodeId)) ? n.parentNodeId : '__root__';
            if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
            childrenByParent.get(pid).push(n);
        }

        let visibleIds = null;
        if (this.searchQuery) {
            visibleIds = new Set();
            for (const n of nonStickyNodes) {
                const hay = `${n.title || ''} ${n.content || ''}`.toLowerCase();
                if (hay.includes(this.searchQuery)) {
                    visibleIds.add(n.id);
                    for (const aid of getAncestorIds(nonStickyNodes, n.id)) {
                        visibleIds.add(aid);
                    }
                }
            }
        }

        const renderBranch = (parentKey, depth) => {
            const list = (childrenByParent.get(parentKey) || [])
                .slice()
                .sort((a, b) => (a.posY - b.posY) || (a.posX - b.posX));

            for (const node of list) {
                if (visibleIds && !visibleIds.has(node.id)) continue;

                const kids = childrenByParent.get(node.id) || [];
                const hasKids = kids.length > 0;
                const isCollapsed = this.collapsedInTree.has(node.id) && !this.searchQuery;
                const isCurrentScope = this.store.currentScopeParentId === node.id;

                const row = document.createElement('div');
                row.className = 'nm-outline-row' +
                    (this.store.isNodeSelected(node.id) ? ' selected' : '') +
                    (isCurrentScope ? ' is-scope' : '');
                row.style.paddingLeft = `${8 + depth * 16}px`;

                const chev = document.createElement('button');
                chev.type = 'button';
                chev.className = 'nm-outline-chevron';
                if (hasKids) {
                    chev.textContent = isCollapsed ? '▸' : '▾';
                    chev.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (this.collapsedInTree.has(node.id)) {
                            this.collapsedInTree.delete(node.id);
                        } else {
                            this.collapsedInTree.add(node.id);
                        }
                        this.render();
                    });
                } else {
                    chev.style.visibility = 'hidden';
                    chev.textContent = '•';
                }
                row.appendChild(chev);

                const checkBtn = document.createElement('button');
                checkBtn.type = 'button';
                checkBtn.className = 'nm-outline-check-btn' + (node.isChecked ? ' is-checked' : '');
                checkBtn.textContent = node.isChecked ? '✓' : '';
                checkBtn.title = node.isChecked ? t('ctx.markUnchecked') : t('ctx.markChecked');
                checkBtn.setAttribute('aria-pressed', String(Boolean(node.isChecked)));
                if (this.store.isEditMode()) {
                    checkBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.canvas.toggleNodeChecked(node.id);
                    });
                } else {
                    checkBtn.disabled = true;
                }
                row.appendChild(checkBtn);

                const icon = document.createElement('span');
                icon.className = 'nm-outline-type-icon';
                if (node.nodeType === 'container') {
                    icon.textContent = '▣';
                } else if (node.nodeType === 'sticky') {
                    icon.textContent = '📌';
                    icon.title = t('sticky.markerShort');
                } else if (node.nodeType === 'image' || node.imageSourceType !== 'none') {
                    icon.textContent = '🖼';
                } else {
                    icon.textContent = '◉';
                }
                row.appendChild(icon);

                const label = document.createElement('span');
                label.className = 'nm-outline-label' + (node.isChecked ? ' is-checked' : '');
                const fallbackKey = node.nodeType === 'container'
                    ? 'node.defaultContainerTitle'
                    : (node.nodeType === 'sticky' ? 'node.defaultStickyTitle' : 'node.defaultTitle');
                label.textContent = node.title || t(fallbackKey);
                row.appendChild(label);

                if (node.nodeType === 'sticky') {
                    const tag = document.createElement('span');
                    tag.className = 'nm-outline-edge-badge';
                    tag.textContent = t('sticky.badgeTag');
                    tag.title = t('sticky.markerBanner');
                    row.appendChild(tag);
                }

                row.addEventListener('click', () => {
                    this.locateNode(node.id);
                });

                if (node.nodeType === 'container') {
                    const enterBtn = document.createElement('button');
                    enterBtn.type = 'button';
                    enterBtn.className = 'nm-outline-dup-btn';
                    enterBtn.title = t('ring.enterScope');
                    enterBtn.textContent = '↗';
                    enterBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.canvas.enterScopeAndFitIfNeeded(node.id, { animate: true });
                    });
                    row.appendChild(enterBtn);

                    if (this.store.isEditMode()) {
                        const ungroupBtn = document.createElement('button');
                        ungroupBtn.type = 'button';
                        ungroupBtn.className = 'nm-outline-dup-btn';
                        ungroupBtn.title = t('ctx.ungroupContainer');
                        ungroupBtn.textContent = '⊟';
                        ungroupBtn.addEventListener('click', (e) => {
                            e.stopPropagation();
                            this.canvas.ungroupContainer(node.id);
                        });
                        row.appendChild(ungroupBtn);
                    }
                }

                if (this.store.isEditMode()) {
                    const dupBtn = document.createElement('button');
                    dupBtn.type = 'button';
                    dupBtn.className = 'nm-outline-dup-btn';
                    dupBtn.title = t('outline.duplicateNode');
                    dupBtn.textContent = '⧉';
                    dupBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.duplicateNodeTree(node.id);
                    });
                    row.appendChild(dupBtn);
                }

                this.treeEl.appendChild(row);

                if (hasKids && !isCollapsed) {
                    renderBranch(node.id, depth + 1);
                }
            }
        };

        renderBranch('__root__', 0);
    }

    renderEdgesOutline() {
        const d = this.store.diagram;
        if (!d || d.edges.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'nm-outline-empty';
            empty.textContent = t('outline.emptyEdges');
            this.treeEl.appendChild(empty);
            return;
        }

        const nodeById = new Map(d.nodes.map(n => [n.id, n]));
        const parallelMap = groupParallelEdges(d.edges);
        const activeScope = this.store.currentScopeParentId || null;

        const arrowSymbol = (arrowType) => {
            if (arrowType === 'both') return '↔';
            if (arrowType === 'backward') return '←';
            if (arrowType === 'none') return '—';
            return '→';
        };
        const curveLabel = (curveType) => {
            if (curveType === 'straight') return t('edge.curveStraight');
            if (curveType === 'orthogonal') return t('edge.curveOrthogonal');
            return t('edge.curveBezier');
        };

        let shownCount = 0;
        for (const edge of d.edges) {
            const src = nodeById.get(edge.sourceNodeId);
            const tgt = nodeById.get(edge.targetNodeId);
            if (!src || !tgt) continue;

            const edgeScope = src.parentNodeId || null;
            if (this.edgeScopeMode === 'current' && edgeScope !== activeScope) continue;

            const srcTitle = src.title || t('node.defaultTitle');
            const tgtTitle = tgt.title || t('node.defaultTitle');
            const labelTxt = (edge.label || '').trim();
            if (this.searchQuery) {
                const hay = `${srcTitle} ${tgtTitle} ${labelTxt} ${edge.curveType}`.toLowerCase();
                if (!hay.includes(this.searchQuery)) continue;
            }

            shownCount++;
            const info = parallelMap.get(edge.id) || { index: 0, count: 1 };
            const isSelfLoop = edge.sourceNodeId === edge.targetNodeId;

            const row = document.createElement('div');
            row.className = 'nm-outline-row nm-outline-edge-row' + (this.store.selectedEdgeId === edge.id ? ' selected' : '');

            const mainCol = document.createElement('div');
            mainCol.className = 'nm-outline-edge-main';

            const topLine = document.createElement('div');
            topLine.className = 'nm-outline-edge-endpoints';
            const arrowSpan = document.createElement('span');
            arrowSpan.className = 'nm-outline-edge-arrow';
            arrowSpan.textContent = arrowSymbol(edge.arrowType);
            const routeSpan = document.createElement('span');
            routeSpan.className = 'nm-outline-label';
            routeSpan.textContent = isSelfLoop
                ? `${srcTitle} (${t('outline.selfLoop')})`
                : `${srcTitle} ${arrowSymbol(edge.arrowType)} ${tgtTitle}`;
            topLine.append(arrowSpan, routeSpan);
            mainCol.appendChild(topLine);

            const metaLine = document.createElement('div');
            metaLine.className = 'nm-outline-edge-meta';
            if (labelTxt) {
                const lblChip = document.createElement('span');
                lblChip.className = 'nm-outline-edge-label-chip';
                lblChip.textContent = labelTxt;
                metaLine.appendChild(lblChip);
            }
            const curveBadge = document.createElement('span');
            curveBadge.className = 'nm-outline-edge-badge';
            curveBadge.textContent = curveLabel(edge.curveType) + (info.count > 1 ? ` #${info.index + 1}` : '');
            metaLine.appendChild(curveBadge);
            mainCol.appendChild(metaLine);

            row.appendChild(mainCol);

            row.addEventListener('click', () => this.locateEdge(edge.id));
            row.addEventListener('pointerenter', () => this.canvas.setHoveredEdgeId?.(edge.id));
            row.addEventListener('pointerleave', () => this.canvas.setHoveredEdgeId?.(null));

            this.treeEl.appendChild(row);
        }

        if (shownCount === 0) {
            const empty = document.createElement('div');
            empty.className = 'nm-outline-empty';
            empty.textContent = t('outline.emptyEdges');
            this.treeEl.appendChild(empty);
        }
    }

    renderStickiesOutline() {
        const d = this.store.diagram;
        const stickies = d
            ? d.nodes.filter(n => n.nodeType === 'sticky').slice().sort((a, b) => (a.posY - b.posY) || (a.posX - b.posX))
            : [];

        if (stickies.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'nm-outline-empty';
            empty.textContent = t('outline.emptyStickies');
            this.treeEl.appendChild(empty);
            return;
        }

        const nodeById = new Map((d?.nodes || []).map(n => [n.id, n]));
        let shownCount = 0;

        for (const sticky of stickies) {
            const parent = sticky.parentNodeId ? nodeById.get(sticky.parentNodeId) : null;
            const parentTitle = parent ? (parent.title || t('node.defaultContainerTitle')) : '';
            const rawPreview = ((sticky.title || '').trim() || (sticky.content || '').trim());

            if (this.searchQuery) {
                const hay = `${sticky.title || ''} ${sticky.content || ''} ${parentTitle}`.toLowerCase();
                if (!hay.includes(this.searchQuery)) continue;
            }

            shownCount++;
            const row = document.createElement('div');
            row.className = 'nm-outline-row nm-outline-sticky-row' + (this.store.isNodeSelected(sticky.id) ? ' selected' : '');

            const swatch = document.createElement('span');
            swatch.className = 'nm-outline-sticky-swatch';
            swatch.style.backgroundColor = sticky.fillColor || '#fef08a';
            swatch.style.borderColor = sticky.borderColor || '#eab308';
            row.appendChild(swatch);

            const mainCol = document.createElement('div');
            mainCol.className = 'nm-outline-sticky-main';

            const label = document.createElement('span');
            label.className = 'nm-outline-label' + (sticky.isChecked ? ' is-checked' : '') + (!rawPreview ? ' is-empty-sticky' : '');
            label.textContent = rawPreview || t('outline.emptyStickyText');
            mainCol.appendChild(label);

            if (parent) {
                const scopeTag = document.createElement('span');
                scopeTag.className = 'nm-outline-sticky-scope';
                scopeTag.textContent = `▣ ${parentTitle}`;
                mainCol.appendChild(scopeTag);
            }
            row.appendChild(mainCol);

            if (this.store.isEditMode()) {
                const actionsWrap = document.createElement('div');
                actionsWrap.className = 'nm-outline-sticky-actions';

                const editBtn = document.createElement('button');
                editBtn.type = 'button';
                editBtn.className = 'nm-outline-dup-btn';
                editBtn.title = t('common.edit');
                editBtn.textContent = '✎';
                editBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.openNodeModal?.(sticky.id);
                });

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'nm-outline-dup-btn nm-outline-del-btn';
                delBtn.title = t('common.delete');
                delBtn.textContent = '🗑';
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.requestDeleteNode?.(sticky.id);
                });

                actionsWrap.append(editBtn, delBtn);
                row.appendChild(actionsWrap);
            }

            row.addEventListener('click', () => {
                if (!this.store.showStickyNotes) {
                    this.onRevealStickies?.();
                }
                this.locateNode(sticky.id);
            });

            row.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!this.store.showStickyNotes) {
                    this.onRevealStickies?.();
                }
                this.locateNode(sticky.id);
                this.openNodeContextMenu?.(sticky.id, e.clientX, e.clientY);
            });

            this.treeEl.appendChild(row);
        }

        if (shownCount === 0) {
            const empty = document.createElement('div');
            empty.className = 'nm-outline-empty';
            empty.textContent = t('outline.emptyStickies');
            this.treeEl.appendChild(empty);
        }
    }

    locateNode(nodeId) {
        const d = this.store.diagram;
        if (!d) return;
        const target = d.nodes.find(n => n.id === nodeId);
        if (!target) return;

        const targetScope = target.parentNodeId || null;
        if ((this.store.currentScopeParentId || null) !== targetScope) {
            this.store.setScope(targetScope);
            showToast(t('outline.switchedScope'), 'info');
        }

        this.store.selectNode(nodeId);
        this.canvas.focusNode(nodeId);
    }

    locateEdge(edgeId) {
        const d = this.store.diagram;
        if (!d) return;
        const edge = d.edges.find(e => e.id === edgeId);
        if (!edge) return;
        const src = d.nodes.find(n => n.id === edge.sourceNodeId);
        if (!src) return;

        const targetScope = src.parentNodeId || null;
        if ((this.store.currentScopeParentId || null) !== targetScope) {
            this.store.setScope(targetScope);
            showToast(t('outline.switchedScope'), 'info');
        }

        this.store.selectEdge(edgeId);
        this.canvas.focusEdge?.(edgeId);
    }
}
