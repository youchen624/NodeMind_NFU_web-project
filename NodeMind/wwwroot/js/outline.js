import { t } from './i18n.js';
import { showToast } from './api.js';
import { getAncestorIds } from './geometry.js';

export class OutlinePanel {
    constructor(store, canvas, { duplicateNodeTree }) {
        this.store = store;
        this.canvas = canvas;
        this.duplicateNodeTree = duplicateNodeTree;

        this.panel = document.getElementById('outline-panel');
        this.backdrop = document.getElementById('outline-backdrop');
        this.treeEl = document.getElementById('outline-tree');
        this.searchInput = document.getElementById('outline-search-input');
        this.collapsedInTree = new Set();
        this.searchQuery = '';

        this.searchInput?.addEventListener('input', () => {
            this.searchQuery = this.searchInput.value.trim().toLowerCase();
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

    render() {
        if (!this.treeEl) return;
        this.treeEl.replaceChildren();

        const d = this.store.diagram;
        if (!d || d.nodes.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'nm-outline-empty';
            empty.textContent = t('outline.empty');
            this.treeEl.appendChild(empty);
            return;
        }

        const childrenByParent = new Map();
        const nodeIds = new Set(d.nodes.map(n => n.id));
        for (const n of d.nodes) {
            const pid = (n.parentNodeId && nodeIds.has(n.parentNodeId)) ? n.parentNodeId : '__root__';
            if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
            childrenByParent.get(pid).push(n);
        }

        let visibleIds = null;
        if (this.searchQuery) {
            visibleIds = new Set();
            for (const n of d.nodes) {
                const hay = `${n.title || ''} ${n.content || ''}`.toLowerCase();
                if (hay.includes(this.searchQuery)) {
                    visibleIds.add(n.id);
                    for (const aid of getAncestorIds(d.nodes, n.id)) {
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
                    (this.store.selectedNodeId === node.id ? ' selected' : '') +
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

                const icon = document.createElement('span');
                icon.className = 'nm-outline-type-icon';
                if (node.nodeType === 'container') {
                    icon.textContent = '▣';
                } else if (node.nodeType === 'image' || node.imageSourceType !== 'none') {
                    icon.textContent = '🖼';
                } else {
                    icon.textContent = '◉';
                }
                row.appendChild(icon);

                const label = document.createElement('span');
                label.className = 'nm-outline-label';
                label.textContent = node.title || t(node.nodeType === 'container' ? 'node.defaultContainerTitle' : 'node.defaultTitle');
                row.appendChild(label);

                row.addEventListener('click', () => {
                    this.locateNode(node.id);
                });

                // Enter container scope button (works in both Edit & View mode!)
                if (node.nodeType === 'container') {
                    const enterBtn = document.createElement('button');
                    enterBtn.type = 'button';
                    enterBtn.className = 'nm-outline-dup-btn';
                    enterBtn.title = t('ring.enterScope');
                    enterBtn.textContent = '↗';
                    enterBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.canvas.enterScopeAndFitIfNeeded(node.id);
                    });
                    row.appendChild(enterBtn);
                }

                // Duplicate button (Edit mode)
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

    // Clicking any deep node automatically switches scope to its parent container & focuses it!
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
}
