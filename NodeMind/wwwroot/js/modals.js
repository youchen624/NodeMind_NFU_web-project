import { t } from './i18n.js';
import { apiRequest, showToast } from './api.js';
import { getAncestorIds, getDescendantIds } from './geometry.js';
import {
    analyzeOpenData,
    buildDiagramFromOpenData,
    isAllowedOpenDataFileName,
    isNativeNodeMindJson,
    OPENDATA_MAX_BYTES,
    OPENDATA_MIN_DEPTH,
    OPENDATA_MAX_DEPTH,
    OPENDATA_DEFAULT_MAX_NODES,
    OPENDATA_HARD_MAX_NODES
} from './opendata.js';

function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'className') node.className = v;
        else if (k === 'textContent') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const ch of children) {
        if (typeof ch === 'string') node.appendChild(document.createTextNode(ch));
        else if (ch) node.appendChild(ch);
    }
    return node;
}

export class ModalManager {
    constructor() {
        this.root = document.getElementById('modal-root');
        this._startedOnBackdrop = false;
        this._guard = null; // { isDirty: () => boolean, onSave: () => boolean|void }
        this._confirmLayer = null;

        this.onEsc = (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Escape' && this.root && !this.root.hidden) {
                e.preventDefault();
                e.stopPropagation();
                if (this._confirmLayer) {
                    // Esc on confirmation dialog only closes the confirmation (same as "Continue Editing")
                    this.dismissConfirmLayer();
                    return;
                }
                this.requestClose();
            }
        };
        window.addEventListener('keydown', this.onEsc);

        const markBackdropDown = (e) => {
            this._startedOnBackdrop = (e.target === this.root);
        };
        this.root?.addEventListener('pointerdown', markBackdropDown);
        this.root?.addEventListener('mousedown', (e) => {
            if (!this._startedOnBackdrop && e.target === this.root) {
                this._startedOnBackdrop = true;
            }
        });
        this.root?.addEventListener('click', (e) => {
            const started = this._startedOnBackdrop;
            this._startedOnBackdrop = false;
            if (started && e.target === this.root) {
                this.requestClose();
            }
        });
    }

    dismissConfirmLayer() {
        if (this._confirmLayer) {
            this._confirmLayer.remove();
            this._confirmLayer = null;
        }
    }

    requestClose() {
        if (this._confirmLayer) return;
        if (this._guard && typeof this._guard.isDirty === 'function' && this._guard.isDirty()) {
            this.showUnsavedModalConfirm();
            return;
        }
        this.close();
    }

    showUnsavedModalConfirm() {
        if (!this.root || this._confirmLayer) return;

        let startedOnSub = false;
        const subBackdrop = el('div', { className: 'nm-modal-subbackdrop', role: 'alertdialog', 'aria-modal': 'true' });
        subBackdrop.addEventListener('pointerdown', (e) => { startedOnSub = (e.target === subBackdrop); });
        subBackdrop.addEventListener('click', (e) => {
            const ok = startedOnSub;
            startedOnSub = false;
            if (ok && e.target === subBackdrop) this.dismissConfirmLayer();
        });

        const msg = el('p', { textContent: t('modal.unsavedPrompt'), style: 'margin:0; line-height:1.6;' });
        const continueBtn = el('button', {
            type: 'button',
            className: 'nm-btn',
            textContent: t('modal.continueEditing'),
            onClick: () => this.dismissConfirmLayer()
        });
        const discardBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-danger',
            textContent: t('modal.discardChanges'),
            onClick: () => {
                this.dismissConfirmLayer();
                this.close();
            }
        });
        const saveBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('modal.saveChanges'),
            onClick: () => {
                this.dismissConfirmLayer();
                this._guard?.onSave?.();
            }
        });

        const closeX = el('button', {
            type: 'button',
            className: 'nm-icon-btn',
            title: t('modal.continueEditing'),
            onClick: () => this.dismissConfirmLayer()
        }, ['✕']);

        const box = el('div', { className: 'nm-modal nm-modal-sm nm-modal-confirm-top' }, [
            el('div', { className: 'nm-modal-header' }, [el('h3', { textContent: t('modal.unsavedTitle') }), closeX]),
            el('div', { className: 'nm-modal-body' }, [msg]),
            el('div', { className: 'nm-modal-footer' }, [continueBtn, discardBtn, saveBtn])
        ]);

        subBackdrop.appendChild(box);
        this._confirmLayer = subBackdrop;
        this.root.appendChild(subBackdrop);
    }

    open(titleText, bodyNodes, footerNodes, { large = false, size = null, guard = null } = {}) {
        if (!this.root) return;
        this.dismissConfirmLayer();
        this._guard = guard;
        this._startedOnBackdrop = false;
        this.root.replaceChildren();

        const effectiveSize = size || (large ? 'lg' : 'md');
        const sizeClass = effectiveSize === 'lg'
            ? 'nm-modal nm-modal-lg'
            : (effectiveSize === 'sm' ? 'nm-modal nm-modal-sm' : 'nm-modal');

        const expandSvg = '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M12.5 3.5h4v4M7.5 16.5h-4v-4M16.5 3.5l-5 5M3.5 16.5l5-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        const restoreSvg = '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M11.5 8.5h4v-4M8.5 11.5h-4v4M16.5 3.5l-5 5M3.5 16.5l5-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

        const dialog = el('div', { className: sizeClass });
        let isExpanded = false;

        const expandBtn = el('button', {
            type: 'button',
            className: 'nm-icon-btn nm-modal-expand-btn',
            title: t('modal.expand'),
            'aria-label': t('modal.expand'),
            'aria-pressed': 'false',
            onClick: () => {
                isExpanded = !isExpanded;
                dialog.classList.toggle('nm-modal-expanded', isExpanded);
                expandBtn.innerHTML = isExpanded ? restoreSvg : expandSvg;
                const lbl = isExpanded ? t('modal.restore') : t('modal.expand');
                expandBtn.title = lbl;
                expandBtn.setAttribute('aria-label', lbl);
                expandBtn.setAttribute('aria-pressed', String(isExpanded));
            }
        });
        expandBtn.innerHTML = expandSvg;

        const closeBtn = el('button', {
            type: 'button',
            className: 'nm-icon-btn',
            title: t('common.close'),
            'aria-label': t('common.close'),
            onClick: () => this.requestClose()
        }, ['✕']);

        const headerActions = el('div', { className: 'nm-modal-header-actions' }, [expandBtn, closeBtn]);

        const header = el('div', { className: 'nm-modal-header' }, [
            el('h3', { textContent: titleText }),
            headerActions
        ]);

        const body = el('div', { className: 'nm-modal-body' }, bodyNodes);
        const footer = el('div', { className: 'nm-modal-footer' }, footerNodes);

        dialog.append(header, body, footer);
        this.root.appendChild(dialog);
        this.root.hidden = false;
        document.body.classList.add('nm-modal-open');
    }

    close() {
        if (!this.root) return;
        this.dismissConfirmLayer();
        this._guard = null;
        this._startedOnBackdrop = false;
        this.root.hidden = true;
        this.root.replaceChildren();
        document.body.classList.remove('nm-modal-open');
    }

    openHintDialog({ currentHint, isEditMode = true, currentTool = 'select' } = {}) {
        const modeLabel = isEditMode ? t('nav.editMode') : t('nav.viewMode');
        const currentCard = el('div', { className: 'nm-hint-dialog-current' }, [
            el('div', { className: 'nm-hint-dialog-badge', textContent: `${t('hint.dialogCurrentMode')}：${modeLabel}` }),
            el('p', { className: 'nm-hint-dialog-fulltext', textContent: currentHint || (isEditMode ? t('status.editHint') : t('status.viewHint')) })
        ]);

        const rows = isEditMode
            ? [
                [t('hint.guideSelectTitle'), t('hint.guideSelectDesc')],
                [t('hint.guidePanZoomTitle'), t('hint.guidePanZoomDesc')],
                [t('hint.guideConnectTitle'), t('hint.guideConnectDesc')],
                [t('hint.guideTouchTitle'), t('hint.guideTouchDesc')],
                [t('hint.guideShortcutsTitle'), t('hint.guideShortcutsDesc')]
            ]
            : [
                [t('hint.guideViewNavTitle'), t('hint.guideViewNavDesc')],
                [t('hint.guideViewNodeTitle'), t('hint.guideViewNodeDesc')],
                [t('hint.guideTouchTitle'), t('hint.guideTouchViewDesc')]
            ];

        const guideList = el('div', { className: 'nm-hint-guide-list' }, rows.map(([k, v]) =>
            el('div', { className: 'nm-hint-guide-item' }, [
                el('div', { className: 'nm-hint-guide-key', textContent: k }),
                el('div', { className: 'nm-hint-guide-val', textContent: v })
            ])
        ));

        const guideCard = el('div', { className: 'nm-section-card' }, [
            el('h4', { textContent: t('hint.dialogGuideHeading') }),
            guideList
        ]);

        const closeBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('common.close'),
            onClick: () => this.close()
        });

        this.open(t('hint.dialogTitle'), [currentCard, guideCard], [closeBtn]);
    }

    openConfirm({ title, message, confirmText = t('common.confirm'), danger = false, onConfirm }) {
        const msg = el('p', { textContent: message, style: 'margin:0; line-height:1.6;' });
        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        const okBtn = el('button', {
            type: 'button',
            className: danger ? 'nm-btn nm-btn-danger' : 'nm-btn nm-btn-primary',
            textContent: confirmText,
            onClick: () => { this.close(); onConfirm?.(); }
        });
        this.open(title, [msg], [cancelBtn, okBtn], { size: 'sm' });
    }

    openUnsavedGuard({ onSaveAndLeave, onDiscardAndLeave }) {
        const msg = el('p', { textContent: t('unsaved.message'), style: 'margin:0; line-height:1.6;' });
        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        const discardBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-danger',
            textContent: t('unsaved.discardAndLeave'),
            onClick: () => { this.close(); onDiscardAndLeave?.(); }
        });
        const saveBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('unsaved.saveAndLeave'),
            onClick: async () => { this.close(); await onSaveAndLeave?.(); }
        });
        this.open(t('unsaved.title'), [msg], [cancelBtn, discardBtn, saveBtn], { size: 'sm' });
    }

    openRevisionConflict(serverRevision, { onReload }) {
        const msg = el('p', { textContent: t('conflict.message', { rev: serverRevision }), style: 'margin:0; line-height:1.6;' });
        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        const reloadBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('conflict.reload'),
            onClick: () => { this.close(); onReload?.(); }
        });
        this.open(t('conflict.title'), [msg], [cancelBtn, reloadBtn], { size: 'sm' });
    }

    openNewDiagram({ onCreate }) {
        const titleInput = el('input', { type: 'text', className: 'nm-input', value: t('diagram.defaultNewTitle'), maxlength: '120', required: true });
        const descInput = el('textarea', { className: 'nm-textarea', maxlength: '500', style: 'min-height:70px' });
        const gridStyleSelect = el('select', { className: 'nm-select' }, [
            el('option', { value: 'dots', textContent: t('diagram.gridDots') }),
            el('option', { value: 'lines', textContent: t('diagram.gridLines') })
        ]);
        const gridSizeInput = el('input', { type: 'number', className: 'nm-input', min: '8', max: '100', value: '20' });

        const fields = [
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.titleLabel') }), titleInput]),
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.descLabel') }), descInput]),
            el('div', { className: 'nm-field-row' }, [
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.gridStyle') }), gridStyleSelect]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.gridSize') }), gridSizeInput])
            ])
        ];

        const submit = async () => {
            const title = titleInput.value.trim();
            if (!title) return;
            this.close();
            await onCreate?.(title, descInput.value.trim(), gridStyleSelect.value, Math.max(8, Math.min(100, Number(gridSizeInput.value) || 20)));
        };

        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        const okBtn = el('button', { type: 'button', className: 'nm-btn nm-btn-primary', textContent: t('common.confirm'), onClick: submit });
        this.open(t('diagram.newTitle'), fields, [cancelBtn, okBtn]);
        setTimeout(() => { titleInput.focus(); titleInput.select(); }, 30);
    }

    openNodeViewer(node, { imageUrl }) {
        const rawContent = typeof node.content === 'string' ? node.content : '';
        const hasContent = rawContent.trim().length > 0;

        const nodes = [
            el('div', { className: 'nm-readonly-title', textContent: node.title || t('node.defaultTitle') })
        ];
        if (imageUrl) {
            nodes.push(el('img', { src: imageUrl, alt: node.title || '', className: 'nm-readonly-image' }));
        }

        const contentEl = el('div', {
            className: 'nm-readonly-content' + (hasContent ? ' has-copy-btn' : ''),
            textContent: hasContent ? rawContent : t('node.noContent')
        });

        const copySvgMarkup = '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><rect x="7" y="7" width="9" height="10" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M13 7V4.8A1.8 1.8 0 0011.2 3H5.8A1.8 1.8 0 004 4.8v7.4A1.8 1.8 0 005.8 14H7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
        const checkSvgMarkup = '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

        let resetTimer = null;
        const copyBtn = el('button', {
            type: 'button',
            className: 'nm-copy-content-btn',
            title: t('node.copyContent'),
            'aria-label': t('node.copyContent'),
            hidden: !hasContent,
            disabled: !hasContent
        });
        copyBtn.innerHTML = copySvgMarkup;
        copyBtn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            if (!hasContent) return;
            const ok = await copyTextSafe(rawContent);
            if (ok) {
                copyBtn.classList.add('is-copied');
                copyBtn.innerHTML = checkSvgMarkup;
                showToast(t('node.contentCopied'), 'success', 2200);
                if (resetTimer) clearTimeout(resetTimer);
                resetTimer = setTimeout(() => {
                    copyBtn.classList.remove('is-copied');
                    copyBtn.innerHTML = copySvgMarkup;
                    resetTimer = null;
                }, 1800);
            } else {
                showToast(t('node.copyFailed'), 'error');
            }
        });

        const contentWrap = el('div', { className: 'nm-readonly-content-wrap' }, [contentEl, copyBtn]);
        nodes.push(contentWrap);

        const closeBtn = el('button', { type: 'button', className: 'nm-btn nm-btn-primary', textContent: t('common.close'), onClick: () => this.close() });
        this.open(t('node.viewerTitle'), nodes, [closeBtn]);
    }

    openEdgeViewer(edge) {
        const rows = [
            el('div', { className: 'nm-readonly-content', textContent: edge.label && edge.label.trim() ? edge.label : t('edge.noLabel') }),
            el('div', {
                style: 'font-size:12px; color:var(--text-secondary);',
                textContent: `${t('edge.curveType')}: ${edge.curveType} · ${t('edge.arrowType')}: ${edge.arrowType} · ${t('edge.lineStyle')}: ${edge.lineStyle}`
            })
        ];
        const closeBtn = el('button', { type: 'button', className: 'nm-btn nm-btn-primary', textContent: t('common.close'), onClick: () => this.close() });
        this.open(t('ctx.viewEdgeInfo'), rows, [closeBtn], { size: 'sm' });
    }

    openMoveToContainer(targetNodesOrSingle, allNodes, { onSelect }) {
        const movingList = Array.isArray(targetNodesOrSingle)
            ? targetNodesOrSingle.filter(Boolean)
            : (targetNodesOrSingle ? [targetNodesOrSingle] : []);
        if (movingList.length === 0) return;

        const movingIds = new Set(movingList.map(n => n.id));
        const descendantIds = new Set();
        for (const n of movingList) {
            if (n.nodeType === 'container') {
                for (const did of getDescendantIds(allNodes, n.id)) {
                    descendantIds.add(did);
                }
            }
        }

        // Determine if all moving items currently share the same parent scope
        const firstParent = movingList[0].parentNodeId || null;
        const allShareSameParent = movingList.every(n => (n.parentNodeId || null) === firstParent);
        const currentParentId = allShareSameParent ? firstParent : undefined;
        const allAtRoot = allShareSameParent && firstParent === null;

        // Build children map matching outline.js
        const nodeIds = new Set(allNodes.map(n => n.id));
        const childrenByParent = new Map();
        for (const n of allNodes) {
            const pid = (n.parentNodeId && nodeIds.has(n.parentNodeId)) ? n.parentNodeId : '__root__';
            if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
            childrenByParent.get(pid).push(n);
        }

        const collapsedSet = new Set();
        let searchQuery = '';
        let selectedTarget = undefined; // undefined = none chosen yet; null = root canvas; string = containerId

        const searchInput = el('input', {
            type: 'text',
            className: 'nm-input nm-input-sm',
            placeholder: t('move.searchPlaceholder'),
            autocomplete: 'off'
        });
        const treeEl = el('div', { className: 'nm-move-tree', role: 'tree' });

        const okBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('common.confirm'),
            disabled: true,
            onClick: () => {
                if (selectedTarget === undefined) return;
                const chosen = selectedTarget;
                this.close();
                onSelect?.(chosen);
            }
        });

        const confirmImmediately = (targetVal) => {
            selectedTarget = targetVal;
            this.close();
            onSelect?.(targetVal);
        };

        const renderTree = () => {
            treeEl.replaceChildren();

            let visibleIds = null;
            if (searchQuery) {
                visibleIds = new Set();
                for (const n of allNodes) {
                    const titleTxt = (n.title || '').toLowerCase();
                    if (titleTxt.includes(searchQuery)) {
                        visibleIds.add(n.id);
                        for (const aid of getAncestorIds(allNodes, n.id)) {
                            visibleIds.add(aid);
                        }
                    }
                }
            }

            // Top row: Root Canvas
            const rootDisabled = allAtRoot;
            const rootSelected = !rootDisabled && selectedTarget === null;
            const rootRow = el('div', {
                className: 'nm-move-tree-row nm-move-tree-root' +
                    (rootDisabled ? ' is-disabled' : ' is-selectable') +
                    (rootSelected ? ' is-selected' : ''),
                role: 'treeitem',
                'aria-disabled': String(rootDisabled),
                'aria-selected': String(rootSelected),
                tabindex: rootDisabled ? '-1' : '0'
            });
            rootRow.append(
                el('span', { className: 'nm-move-tree-icon', textContent: '⊞' }),
                el('span', { className: 'nm-move-tree-label', textContent: t('move.rootCanvas') })
            );
            if (rootDisabled) {
                rootRow.appendChild(el('span', { className: 'nm-move-tree-tag', textContent: t('move.tagCurrentLocation') }));
            } else {
                rootRow.addEventListener('click', () => {
                    selectedTarget = null;
                    okBtn.disabled = false;
                    renderTree();
                });
                rootRow.addEventListener('dblclick', () => confirmImmediately(null));
                rootRow.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        selectedTarget = null;
                        okBtn.disabled = false;
                        renderTree();
                    }
                });
            }
            treeEl.appendChild(rootRow);

            const renderBranch = (parentKey, depth) => {
                const list = (childrenByParent.get(parentKey) || [])
                    .slice()
                    .sort((a, b) => (a.posY - b.posY) || (a.posX - b.posX));

                for (const node of list) {
                    if (visibleIds && !visibleIds.has(node.id)) continue;

                    const kids = childrenByParent.get(node.id) || [];
                    const hasKids = kids.length > 0;
                    const isCollapsed = collapsedSet.has(node.id) && !searchQuery;
                    const isMovingSelf = movingIds.has(node.id);
                    const isDescendant = descendantIds.has(node.id);
                    const isCurrentParent = currentParentId !== undefined && node.id === currentParentId;
                    const isContainer = node.nodeType === 'container';

                    const isSelectable = isContainer && !isMovingSelf && !isDescendant && !isCurrentParent;
                    const isSelected = isSelectable && selectedTarget === node.id;

                    let statusTag = '';
                    if (isMovingSelf) statusTag = t('move.tagCurrentItem');
                    else if (isDescendant) statusTag = t('move.tagDescendant');
                    else if (isCurrentParent) statusTag = t('move.tagCurrentLocation');

                    const row = el('div', {
                        className: 'nm-move-tree-row' +
                            (isSelectable ? ' is-selectable' : ' is-disabled') +
                            (isMovingSelf ? ' is-current-self' : '') +
                            (!isContainer && !isMovingSelf ? ' is-leaf-ref' : '') +
                            (isSelected ? ' is-selected' : ''),
                        role: 'treeitem',
                        'aria-disabled': String(!isSelectable),
                        'aria-selected': String(isSelected),
                        tabindex: isSelectable ? '0' : '-1',
                        style: `padding-left:${10 + depth * 18}px;`
                    });

                    // Indentation guide bars for nested depth
                    if (depth > 0) {
                        row.style.setProperty('--nm-tree-depth', String(depth));
                    }

                    const chev = el('button', {
                        type: 'button',
                        className: 'nm-outline-chevron nm-move-tree-chev',
                        tabindex: '-1'
                    });
                    if (hasKids) {
                        chev.textContent = isCollapsed ? '▸' : '▾';
                        chev.addEventListener('click', (ev) => {
                            ev.stopPropagation();
                            if (collapsedSet.has(node.id)) collapsedSet.delete(node.id);
                            else collapsedSet.add(node.id);
                            renderTree();
                        });
                    } else {
                        chev.style.visibility = 'hidden';
                        chev.textContent = '•';
                    }
                    row.appendChild(chev);

                    const iconTxt = isContainer
                        ? '▣'
                        : (node.nodeType === 'sticky' ? '📌' : (node.nodeType === 'image' || node.imageSourceType !== 'none' ? '🖼' : '◉'));
                    row.appendChild(el('span', { className: 'nm-move-tree-icon', textContent: iconTxt }));

                    const fallbackKey = isContainer
                        ? 'node.defaultContainerTitle'
                        : (node.nodeType === 'sticky' ? 'node.defaultStickyTitle' : 'node.defaultTitle');
                    row.appendChild(el('span', {
                        className: 'nm-move-tree-label',
                        textContent: node.title || t(fallbackKey)
                    }));

                    if (statusTag) {
                        row.appendChild(el('span', {
                            className: 'nm-move-tree-tag' + (isMovingSelf ? ' is-self-tag' : ''),
                            textContent: statusTag
                        }));
                    }

                    if (isSelectable) {
                        row.addEventListener('click', () => {
                            selectedTarget = node.id;
                            okBtn.disabled = false;
                            renderTree();
                        });
                        row.addEventListener('dblclick', () => confirmImmediately(node.id));
                        row.addEventListener('keydown', (ev) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                                ev.preventDefault();
                                selectedTarget = node.id;
                                okBtn.disabled = false;
                                renderTree();
                            }
                        });
                    }

                    treeEl.appendChild(row);
                    if (hasKids && !isCollapsed) {
                        renderBranch(node.id, depth + 1);
                    }
                }
            };

            renderBranch('__root__', 1);
        };

        searchInput.addEventListener('input', () => {
            searchQuery = searchInput.value.trim().toLowerCase();
            renderTree();
        });

        renderTree();

        const summaryText = movingList.length === 1
            ? t('move.movingSingleHint', { title: movingList[0].title || t('node.defaultTitle') })
            : t('move.movingBatchHint', { count: movingList.length });

        const body = [
            el('div', { className: 'nm-help-text', textContent: summaryText }),
            el('div', { className: 'nm-field' }, [searchInput]),
            treeEl
        ];

        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        this.open(t('ctx.moveToContainer'), body, [cancelBtn, okBtn]);
    }

    openNodeEditor(node, { diagramId, focusImage = false, focusContent = false, onSave }) {
        const titleInput = el('input', { type: 'text', className: 'nm-input', value: node.title || '', maxlength: '500' });
        const contentInput = el('textarea', { className: 'nm-textarea' });
        contentInput.value = node.content || '';

        const posXInput = el('input', { type: 'number', className: 'nm-input', value: Math.round(node.posX) });
        const posYInput = el('input', { type: 'number', className: 'nm-input', value: Math.round(node.posY) });
        const widthInput = el('input', { type: 'number', className: 'nm-input', min: '40', max: '5000', value: Math.round(node.width) });
        const heightInput = el('input', { type: 'number', className: 'nm-input', min: '30', max: '5000', value: Math.round(node.height) });

        const currentShape = node.shape === 'container' ? 'rounded' : node.shape;
        const shapeSelect = el('select', { className: 'nm-select' }, [
            ['rect', 'node.shapeRect'],
            ['rounded', 'node.shapeRounded'],
            ['ellipse', 'node.shapeEllipse'],
            ['diamond', 'node.shapeDiamond'],
            ['pill', 'node.shapePill']
        ].map(([val, key]) => el('option', { value: val, selected: currentShape === val, textContent: t(key) })));

        const isNoFill = !node.fillColor || node.fillColor === 'transparent' || node.fillColor === 'none';
        const fillPicker = el('input', { type: 'color', className: 'nm-color-input', value: isNoFill ? '#1e293b' : toHexColor(node.fillColor, '#1e293b') });
        const noFillCheck = el('input', { type: 'checkbox', checked: isNoFill });

        fillPicker.addEventListener('input', () => {
            noFillCheck.checked = false;
        });

        const textColorPicker = el('input', { type: 'color', className: 'nm-color-input', value: toHexColor(node.textColor, '#f1f5f9') });
        const fontSizeInput = el('input', { type: 'number', className: 'nm-input nm-font-size-input', min: '8', max: '200', value: Math.max(8, Math.min(200, node.fontSize || 14)) });
        const fontDecBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-sm',
            textContent: 'A-',
            title: t('node.fontSmaller'),
            onClick: () => { fontSizeInput.value = String(Math.max(8, (Number(fontSizeInput.value) || 14) - 2)); }
        });
        const fontIncBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-sm',
            textContent: 'A+',
            title: t('node.fontLarger'),
            onClick: () => { fontSizeInput.value = String(Math.min(200, (Number(fontSizeInput.value) || 14) + 2)); }
        });
        const fontRow = el('div', { className: 'nm-color-row nm-font-size-row' }, [fontDecBtn, fontSizeInput, fontIncBtn]);

        const borderColorPicker = el('input', { type: 'color', className: 'nm-color-input', value: toHexColor(node.borderColor, '#38bdf8') });
        const borderWidthInput = el('input', { type: 'number', className: 'nm-input', min: '0', max: '20', step: '0.5', value: node.borderWidth ?? 2 });
        const borderRadiusInput = el('input', { type: 'number', className: 'nm-input', min: '0', max: '200', value: node.borderRadius ?? 8 });
        const borderStyleSelect = el('select', { className: 'nm-select' }, [
            ['solid', 'node.styleSolid'],
            ['dashed', 'node.styleDashed'],
            ['dotted', 'node.styleDotted'],
            ['none', 'node.styleNone']
        ].map(([val, key]) => el('option', { value: val, selected: node.borderStyle === val, textContent: t(key) })));

        const showBadgeCheck = el('input', { type: 'checkbox', checked: node.showChildBadge !== false });
        const isCheckedInput = el('input', { type: 'checkbox', checked: Boolean(node.isChecked) });

        // Image Section
        let uploadedFileName = node.imageFileName || null;
        const imgSourceSelect = el('select', { className: 'nm-select' }, [
            ['none', 'node.imageNone'],
            ['upload', 'node.imageUpload'],
            ['url', 'node.imageUrl']
        ].map(([val, key]) => el('option', { value: val, selected: (node.imageSourceType || 'none') === val, textContent: t(key) })));

        const imgFitSelect = el('select', { className: 'nm-select' }, [
            ['contain', 'node.imageContain'],
            ['cover', 'node.imageCover']
        ].map(([val, key]) => el('option', { value: val, selected: (node.imageFit || 'contain') === val, textContent: t(key) })));

        const uploadInput = el('input', { type: 'file', className: 'nm-input', accept: '.png,.jpg,.jpeg,.webp,.gif' });
        const uploadStatus = el('div', {
            style: 'font-size:12px; color:var(--text-secondary);',
            textContent: uploadedFileName ? t('node.imageUploaded', { name: uploadedFileName }) : ''
        });
        const uploadWrap = el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('node.imageFile') }),
            uploadInput,
            uploadStatus
        ]);

        const urlInput = el('input', { type: 'url', className: 'nm-input', value: node.imageExternalUrl || '', placeholder: 'https://...' });
        const urlWrap = el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('node.imageExternalUrl') }),
            urlInput
        ]);

        const syncImageVisibility = () => {
            const v = imgSourceSelect.value;
            uploadWrap.hidden = v !== 'upload';
            urlWrap.hidden = v !== 'url';
        };
        imgSourceSelect.addEventListener('change', syncImageVisibility);
        if (focusImage && imgSourceSelect.value === 'none') {
            imgSourceSelect.value = 'upload';
        }
        syncImageVisibility();

        uploadInput.addEventListener('change', async () => {
            const file = uploadInput.files?.[0];
            if (!file) return;
            uploadStatus.textContent = t('node.imageUploading');
            const fd = new FormData();
            fd.append('file', file);
            try {
                const res = await apiRequest(`/api/diagrams/${diagramId}/images`, {
                    method: 'POST',
                    body: fd,
                    isFormData: true
                });
                uploadedFileName = res.fileName;
                uploadStatus.textContent = t('node.imageUploaded', { name: uploadedFileName });
                showToast(t('node.imageUploaded', { name: uploadedFileName }), 'success');
            } catch (err) {
                uploadStatus.textContent = err.message;
                showToast(err.message, 'error');
            }
        });

        const isSticky = node.nodeType === 'sticky';
        const body = [];

        if (isSticky) {
            const presetRow = el('div', { className: 'nm-sticky-presets' }, [
                ['#fef08a', '#eab308', '#422006'],
                ['#bbf7d0', '#22c55e', '#14532d'],
                ['#bae6fd', '#38bdf8', '#0c4a6e'],
                ['#fecdd3', '#fb7185', '#881337'],
                ['#e9d5ff', '#a855f7', '#3b0764']
            ].map(([bg, bd, tc]) => el('button', {
                type: 'button',
                className: 'nm-sticky-swatch',
                style: `background:${bg}; border-color:${bd};`,
                title: bg,
                onClick: () => {
                    noFillCheck.checked = false;
                    fillPicker.value = bg;
                    borderColorPicker.value = bd;
                    textColorPicker.value = tc;
                }
            })));

            body.push(el('div', { className: 'nm-alert nm-alert-warning', textContent: t('sticky.markerBanner') }));
            body.push(el('div', { className: 'nm-field' }, [el('label', { textContent: t('sticky.colorPresets') }), presetRow]));
        }

        const titleField = el('div', { className: 'nm-field nm-node-title-col' }, [
            el('label', { textContent: isSticky ? t('sticky.textLabel') : t('node.titleLabel') }),
            titleInput
        ]);
        const checkedWrap = el('div', { className: 'nm-field nm-node-checked-col' }, [
            el('label', { className: 'nm-sr-placeholder', textContent: '\u00A0' }),
            el('label', { className: 'nm-checkbox-label nm-node-checked-box' }, [
                isCheckedInput,
                el('span', { textContent: t('node.isCheckedLabel') })
            ])
        ]);

        // Row 1 (2fr : 1fr): Display Title + Completed Checkbox
        body.push(el('div', { className: 'nm-node-row-title' }, [titleField, checkedWrap]));

        // Row 2 (Full Width): Internal Detailed Content
        contentInput.classList.add('nm-node-content-textarea');
        body.push(el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('node.contentLabel') }),
            contentInput
        ]));

        // Row 3 (1:1 Split): Left = XY Group (X + Y), Right = Text Group (Text Color + Font Size A-/input/A+)
        const xyGroup = el('div', { className: 'nm-field-row nm-node-xy-group' }, [
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.posX') }), posXInput]),
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.posY') }), posYInput])
        ]);
        const textGroup = el('div', { className: 'nm-node-text-group' }, [
            el('div', { className: 'nm-field nm-node-text-color-field' }, [el('label', { textContent: t('node.textColor') }), textColorPicker]),
            el('div', { className: 'nm-field nm-node-font-size-field' }, [el('label', { textContent: t('node.fontSize') }), fontRow])
        ]);
        body.push(el('div', { className: 'nm-node-row-split' }, [xyGroup, textGroup]));

        // Row 4: Appearance Section Card
        //   Sub-row A: Shape (full row, hidden for sticky)
        //   Sub-row B (1:1): Left = Fill Group (color picker + no-fill nowrap), Right = Size Group (Width + Height)
        //   Sub-row C (4 cols): Border Color | Border Width | Border Style | Border Radius
        const fillGroup = el('div', { className: 'nm-field nm-node-fill-group' }, [
            el('label', { textContent: t('node.fillColor') }),
            el('div', { className: 'nm-node-fill-row' }, [
                fillPicker,
                el('label', { className: 'nm-checkbox-label nm-no-wrap-check' }, [noFillCheck, el('span', { textContent: t('node.noFill') })])
            ])
        ]);
        const sizeGroup = el('div', { className: 'nm-field-row nm-node-size-group' }, [
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.width') }), widthInput]),
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.height') }), heightInput])
        ]);
        const borderRow = el('div', { className: 'nm-field-row nm-field-row-4 nm-node-border-row' }, [
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.borderColor') }), borderColorPicker]),
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.borderWidth') }), borderWidthInput]),
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.borderStyle') }), borderStyleSelect]),
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.borderRadius') }), borderRadiusInput])
        ]);

        const appearanceChildren = [
            el('h4', { textContent: t('node.appearanceSection') }),
            ...(isSticky ? [] : [el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.shape') }), shapeSelect])]),
            el('div', { className: 'nm-node-row-split nm-node-fill-size-row' }, [fillGroup, sizeGroup]),
            borderRow
        ];
        if (node.nodeType === 'container') {
            appearanceChildren.push(el('label', { className: 'nm-checkbox-label' }, [showBadgeCheck, t('container.showBadge')]));
        }
        body.push(el('div', { className: 'nm-section-card nm-node-appearance-card' }, appearanceChildren));

        if (node.nodeType !== 'container' && !isSticky) {
            body.push(el('div', { className: 'nm-section-card' }, [
                el('h4', { textContent: t('node.imageSection') }),
                el('div', { className: 'nm-field-row' }, [
                    el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.imageSource') }), imgSourceSelect]),
                    el('div', { className: 'nm-field' }, [el('label', { textContent: t('node.imageFit') }), imgFitSelect])
                ]),
                uploadWrap,
                urlWrap
            ]));
        }

        const captureNodeFormSnapshot = () => JSON.stringify({
            title: titleInput.value,
            content: contentInput.value,
            posX: posXInput.value,
            posY: posYInput.value,
            width: widthInput.value,
            height: heightInput.value,
            shape: isSticky ? 'rect' : shapeSelect.value,
            fillColor: noFillCheck.checked ? 'transparent' : fillPicker.value,
            noFill: noFillCheck.checked,
            textColor: textColorPicker.value,
            fontSize: fontSizeInput.value,
            borderColor: borderColorPicker.value,
            borderWidth: borderWidthInput.value,
            borderStyle: borderStyleSelect.value,
            borderRadius: borderRadiusInput.value,
            imageSourceType: (node.nodeType === 'container' || isSticky) ? 'none' : imgSourceSelect.value,
            imageFileName: uploadedFileName,
            imageExternalUrl: urlInput.value.trim(),
            imageFit: imgFitSelect.value,
            showChildBadge: node.nodeType === 'container' ? showBadgeCheck.checked : true,
            isChecked: isCheckedInput.checked
        });
        const initialSnapshot = captureNodeFormSnapshot();

        const performSave = () => {
            const imgSource = (node.nodeType === 'container' || isSticky) ? 'none' : imgSourceSelect.value;
            const extUrl = urlInput.value.trim();
            if (imgSource === 'url' && extUrl && !/^https?:\/\//i.test(extUrl)) {
                showToast(t('err.IMAGE_INVALID_URL'), 'error');
                return false;
            }
            const updated = {
                title: titleInput.value,
                content: contentInput.value,
                posX: Number(posXInput.value) || 0,
                posY: Number(posYInput.value) || 0,
                width: Math.max(40, Number(widthInput.value) || 180),
                height: Math.max(30, Number(heightInput.value) || 80),
                shape: isSticky ? 'rect' : shapeSelect.value,
                fillColor: noFillCheck.checked ? 'transparent' : fillPicker.value,
                textColor: textColorPicker.value,
                fontSize: Math.max(8, Math.min(200, Number(fontSizeInput.value) || 14)),
                borderColor: borderColorPicker.value,
                borderWidth: Math.max(0, Math.min(20, Number(borderWidthInput.value) || 0)),
                borderStyle: borderStyleSelect.value,
                borderRadius: Math.max(0, Math.min(200, Number(borderRadiusInput.value) || 0)),
                imageSourceType: imgSource,
                imageFileName: imgSource === 'upload' ? uploadedFileName : null,
                imageExternalUrl: imgSource === 'url' ? extUrl : null,
                imageFit: imgFitSelect.value,
                showChildBadge: node.nodeType === 'container' ? showBadgeCheck.checked : true,
                isChecked: isCheckedInput.checked
            };
            this.close();
            onSave?.(updated);
            return true;
        };

        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.requestClose() });
        const saveBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('common.save'),
            onClick: performSave
        });

        this.open(isSticky ? t('sticky.modalTitle') : t('node.modalTitle'), body, [cancelBtn, saveBtn], {
            large: true,
            guard: {
                isDirty: () => captureNodeFormSnapshot() !== initialSnapshot,
                onSave: performSave
            }
        });
        if (focusContent) {
            setTimeout(() => contentInput.focus(), 30);
        }
    }

    openEdgeEditor(edge, { onSave, onResetPath }) {
        const labelInput = el('input', { type: 'text', className: 'nm-input', value: edge.label || '', maxlength: '200' });

        const arrowSelect = el('select', { className: 'nm-select' }, [
            ['forward', 'edge.arrowForward'],
            ['backward', 'edge.arrowBackward'],
            ['both', 'edge.arrowBoth'],
            ['none', 'edge.arrowNone']
        ].map(([v, k]) => el('option', { value: v, selected: edge.arrowType === v, textContent: t(k) })));

        const curveSelect = el('select', { className: 'nm-select' }, [
            ['bezier', 'edge.curveBezier'],
            ['straight', 'edge.curveStraight'],
            ['orthogonal', 'edge.curveOrthogonal']
        ].map(([v, k]) => el('option', { value: v, selected: edge.curveType === v, textContent: t(k) })));

        const lineStyleSelect = el('select', { className: 'nm-select' }, [
            ['solid', 'node.styleSolid'],
            ['dashed', 'node.styleDashed'],
            ['dotted', 'node.styleDotted']
        ].map(([v, k]) => el('option', { value: v, selected: edge.lineStyle === v, textContent: t(k) })));

        const colorPicker = el('input', { type: 'color', className: 'nm-color-input', value: toHexColor(edge.color, '#94a3b8') });
        const widthInput = el('input', { type: 'number', className: 'nm-input', min: '1', max: '16', step: '0.5', value: edge.strokeWidth ?? 2 });

        const anchorOptions = [
            ['auto', 'edge.anchorAuto'],
            ['top', 'edge.anchorTop'],
            ['right', 'edge.anchorRight'],
            ['bottom', 'edge.anchorBottom'],
            ['left', 'edge.anchorLeft'],
            ['custom', 'edge.anchorCustom']
        ];
        const srcAnchorSelect = el('select', { className: 'nm-select' },
            anchorOptions.map(([v, k]) => el('option', { value: v, selected: edge.sourceAnchorMode === v, textContent: t(k) })));
        const tgtAnchorSelect = el('select', { className: 'nm-select' },
            anchorOptions.map(([v, k]) => el('option', { value: v, selected: edge.targetAnchorMode === v, textContent: t(k) })));

        const body = [
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.label') }), labelInput]),
            el('div', { className: 'nm-field-row nm-field-row-3' }, [
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.arrowType') }), arrowSelect]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.curveType') }), curveSelect]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.lineStyle') }), lineStyleSelect])
            ]),
            el('div', { className: 'nm-field-row' }, [
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.color') }), colorPicker]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.strokeWidth') }), widthInput])
            ]),
            el('div', { className: 'nm-field-row' }, [
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.sourceAnchor') }), srcAnchorSelect]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.targetAnchor') }), tgtAnchorSelect])
            ])
        ];

        const captureEdgeSnapshot = () => JSON.stringify({
            label: labelInput.value,
            arrowType: arrowSelect.value,
            curveType: curveSelect.value,
            lineStyle: lineStyleSelect.value,
            color: colorPicker.value,
            strokeWidth: widthInput.value,
            sourceAnchorMode: srcAnchorSelect.value,
            targetAnchorMode: tgtAnchorSelect.value
        });
        const initialEdgeSnap = captureEdgeSnapshot();

        const performEdgeSave = () => {
            this.close();
            onSave?.({
                label: labelInput.value.trim(),
                arrowType: arrowSelect.value,
                curveType: curveSelect.value,
                lineStyle: lineStyleSelect.value,
                color: colorPicker.value,
                strokeWidth: Math.max(1, Math.min(16, Number(widthInput.value) || 2)),
                sourceAnchorMode: srcAnchorSelect.value,
                targetAnchorMode: tgtAnchorSelect.value
            });
            return true;
        };

        const resetBtn = el('button', {
            type: 'button',
            className: 'nm-btn',
            style: 'margin-right:auto;',
            textContent: t('ctx.resetEdgePath'),
            onClick: () => {
                onResetPath?.();
                this.close();
            }
        });
        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.requestClose() });
        const saveBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('common.save'),
            onClick: performEdgeSave
        });

        this.open(t('edge.modalTitle'), body, [resetBtn, cancelBtn, saveBtn], {
            guard: {
                isDirty: () => captureEdgeSnapshot() !== initialEdgeSnap,
                onSave: performEdgeSave
            }
        });
    }

    openDiagramSettings(diagram, { onSave }) {
        const titleInput = el('input', { type: 'text', className: 'nm-input', value: diagram.title || '', maxlength: '120' });
        const descInput = el('textarea', { className: 'nm-textarea', style: 'min-height:66px' });
        descInput.value = diagram.description || '';

        const autoBg = !diagram.backgroundColor;
        const bgAutoCheck = el('input', { type: 'checkbox', checked: autoBg });
        const bgPicker = el('input', { type: 'color', className: 'nm-color-input', value: toHexColor(diagram.backgroundColor, '#0b1120') });
        bgPicker.addEventListener('input', () => { bgAutoCheck.checked = false; });

        const gridEnabledCheck = el('input', { type: 'checkbox', checked: diagram.gridEnabled });
        const gridSnapCheck = el('input', { type: 'checkbox', checked: diagram.gridSnapEnabled });
        const gridSizeInput = el('input', { type: 'number', className: 'nm-input', min: '8', max: '100', value: diagram.gridSize || 20 });
        const gridStyleSelect = el('select', { className: 'nm-select' }, [
            el('option', { value: 'dots', selected: diagram.gridStyle !== 'lines', textContent: t('diagram.gridDots') }),
            el('option', { value: 'lines', selected: diagram.gridStyle === 'lines', textContent: t('diagram.gridLines') })
        ]);

        const edgeCurveSelect = el('select', { className: 'nm-select' }, [
            ['bezier', 'edge.curveBezier'],
            ['straight', 'edge.curveStraight'],
            ['orthogonal', 'edge.curveOrthogonal']
        ].map(([v, k]) => el('option', { value: v, selected: (diagram.defaultEdgeCurve || 'bezier') === v, textContent: t(k) })));

        const edgeLineSelect = el('select', { className: 'nm-select' }, [
            ['solid', 'node.styleSolid'],
            ['dashed', 'node.styleDashed'],
            ['dotted', 'node.styleDotted']
        ].map(([v, k]) => el('option', { value: v, selected: (diagram.defaultEdgeLineStyle || 'solid') === v, textContent: t(k) })));

        const edgeArrowSelect = el('select', { className: 'nm-select' }, [
            ['forward', 'edge.arrowForward'],
            ['backward', 'edge.arrowBackward'],
            ['both', 'edge.arrowBoth'],
            ['none', 'edge.arrowNone']
        ].map(([v, k]) => el('option', { value: v, selected: (diagram.defaultEdgeArrowType || 'forward') === v, textContent: t(k) })));

        const body = [
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.titleLabel') }), titleInput]),
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.descLabel') }), descInput]),
            el('div', { className: 'nm-field' }, [
                el('label', { textContent: t('diagram.bgColor') }),
                el('div', { className: 'nm-color-row' }, [
                    bgPicker,
                    el('label', { className: 'nm-checkbox-label' }, [bgAutoCheck, t('diagram.bgAutoTheme')])
                ])
            ]),
            el('div', { className: 'nm-field-row' }, [
                el('label', { className: 'nm-checkbox-label' }, [gridEnabledCheck, t('diagram.gridEnabled')]),
                el('label', { className: 'nm-checkbox-label' }, [gridSnapCheck, t('diagram.gridSnapEnabled')])
            ]),
            el('div', { className: 'nm-field-row' }, [
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.gridSize') }), gridSizeInput]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.gridStyle') }), gridStyleSelect])
            ]),
            el('div', { className: 'nm-section-card' }, [
                el('h4', { textContent: t('diagram.defaultEdge') }),
                el('div', { className: 'nm-field-row nm-field-row-3' }, [
                    el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.curveType') }), edgeCurveSelect]),
                    el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.lineStyle') }), edgeLineSelect]),
                    el('div', { className: 'nm-field' }, [el('label', { textContent: t('edge.arrowType') }), edgeArrowSelect])
                ])
            ])
        ];

        const captureSettingsSnap = () => JSON.stringify({
            title: titleInput.value,
            description: descInput.value,
            bgAuto: bgAutoCheck.checked,
            bgColor: bgPicker.value,
            gridEnabled: gridEnabledCheck.checked,
            gridSnapEnabled: gridSnapCheck.checked,
            gridSize: gridSizeInput.value,
            gridStyle: gridStyleSelect.value,
            defaultEdgeCurve: edgeCurveSelect.value,
            defaultEdgeLineStyle: edgeLineSelect.value,
            defaultEdgeArrowType: edgeArrowSelect.value
        });
        const initialSettingsSnap = captureSettingsSnap();

        const performSettingsSave = () => {
            const title = titleInput.value.trim();
            if (!title) return false;
            this.close();
            onSave?.({
                title,
                description: descInput.value.trim() || null,
                backgroundColor: bgAutoCheck.checked ? null : bgPicker.value,
                gridEnabled: gridEnabledCheck.checked,
                gridSnapEnabled: gridSnapCheck.checked,
                gridSize: Math.max(8, Math.min(100, Number(gridSizeInput.value) || 20)),
                gridStyle: gridStyleSelect.value,
                defaultEdgeCurve: edgeCurveSelect.value,
                defaultEdgeLineStyle: edgeLineSelect.value,
                defaultEdgeArrowType: edgeArrowSelect.value
            });
            return true;
        };

        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.requestClose() });
        const saveBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('common.confirm'),
            onClick: performSettingsSave
        });

        this.open(t('diagram.settingsTitle'), body, [cancelBtn, saveBtn], {
            guard: {
                isDirty: () => captureSettingsSnap() !== initialSettingsSnap,
                onSave: performSettingsSave
            }
        });
    }

    async openSharePermissions(diagramId, { onUpdated }) {
        let summary;
        try {
            summary = await apiRequest(`/api/diagrams/${diagramId}/permissions`);
        } catch (err) {
            showToast(err.message, 'error');
            return;
        }

        const isPublicCheck = el('input', { type: 'checkbox', checked: Boolean(summary.isPublic) });
        const isListedCheck = el('input', { type: 'checkbox', checked: Boolean(summary.isListedInGallery) });
        const allowDlCheck = el('input', { type: 'checkbox', checked: Boolean(summary.allowPublicDownload) });
        const linkInput = el('input', { type: 'text', className: 'nm-input', readonly: true });
        const linkRow = el('div', { className: 'nm-field' });
        const galleryBadgeNote = el('div', { className: 'nm-help-text' });

        const refreshLinkUi = () => {
            isPublicCheck.checked = Boolean(summary.isPublic);
            isListedCheck.checked = Boolean(summary.isListedInGallery);
            allowDlCheck.checked = Boolean(summary.allowPublicDownload);
            if (summary.isPublic && summary.shareToken) {
                linkInput.value = `${window.location.origin}/share/${summary.shareToken}`;
                linkRow.hidden = false;
            } else {
                linkInput.value = '';
                linkRow.hidden = true;
            }
            galleryBadgeNote.textContent = summary.isListedInGallery
                ? t('share.galleryActiveNote')
                : t('share.galleryHint');
        };

        const copyBtn = el('button', {
            type: 'button',
            className: 'nm-btn',
            textContent: t('share.copyLink'),
            onClick: async () => {
                if (!linkInput.value) return;
                await navigator.clipboard.writeText(linkInput.value);
                showToast(t('share.copiedLink'), 'success');
            }
        });

        const resetBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-danger',
            textContent: t('share.resetToken'),
            onClick: async () => {
                if (!confirm(t('share.resetTokenConfirm'))) return;
                try {
                    const res = await apiRequest(`/api/diagrams/${diagramId}/share`, {
                        method: 'PUT',
                        body: {
                            isPublic: isPublicCheck.checked,
                            isListedInGallery: isListedCheck.checked,
                            allowPublicDownload: allowDlCheck.checked,
                            regenerateToken: true
                        }
                    });
                    summary.shareToken = res.shareToken;
                    summary.isPublic = res.isPublic;
                    summary.isListedInGallery = res.isListedInGallery;
                    summary.publishedAt = res.publishedAt;
                    summary.allowPublicDownload = res.allowPublicDownload;
                    refreshLinkUi();
                    onUpdated?.(res);
                    showToast(t('share.tokenReset'), 'success');
                } catch (err) {
                    showToast(err.message, 'error');
                }
            }
        });

        linkRow.append(
            el('label', { textContent: t('share.linkLabel') }),
            el('div', { className: 'nm-color-row' }, [linkInput, copyBtn, resetBtn])
        );
        refreshLinkUi();

        const syncShareSettings = async (source) => {
            if (source === 'gallery' && isListedCheck.checked && !isPublicCheck.checked) {
                // Enabling gallery listing automatically enables read-only link
                isPublicCheck.checked = true;
            } else if (source === 'public' && !isPublicCheck.checked && isListedCheck.checked) {
                // Disabling read-only link forces gallery listing off
                isListedCheck.checked = false;
            }

            try {
                const res = await apiRequest(`/api/diagrams/${diagramId}/share`, {
                    method: 'PUT',
                    body: {
                        isPublic: isPublicCheck.checked,
                        isListedInGallery: isListedCheck.checked,
                        allowPublicDownload: allowDlCheck.checked,
                        regenerateToken: false
                    }
                });
                summary.isPublic = res.isPublic;
                summary.isListedInGallery = res.isListedInGallery;
                summary.publishedAt = res.publishedAt;
                summary.shareToken = res.shareToken;
                summary.allowPublicDownload = res.allowPublicDownload;
                refreshLinkUi();
                onUpdated?.(res);
            } catch (err) {
                refreshLinkUi();
                showToast(err.message, 'error');
            }
        };

        isPublicCheck.addEventListener('change', () => syncShareSettings('public'));
        isListedCheck.addEventListener('change', () => syncShareSettings('gallery'));
        allowDlCheck.addEventListener('change', () => syncShareSettings('download'));

        const permListEl = el('div', { className: 'nm-perm-list' });
        const renderPermList = () => {
            permListEl.replaceChildren();
            if (summary.permissions.length === 0) {
                permListEl.appendChild(el('div', {
                    style: 'font-size:12px; color:var(--text-muted); padding:6px 2px;',
                    textContent: t('share.noPermissions')
                }));
                return;
            }
            for (const p of summary.permissions) {
                const roleSelect = el('select', { className: 'nm-select', style: 'width:auto; padding:4px 8px;' }, [
                    el('option', { value: 'viewer', selected: p.role === 'viewer', textContent: t('nav.roleViewer') }),
                    el('option', { value: 'editor', selected: p.role === 'editor', textContent: t('nav.roleEditor') })
                ]);
                roleSelect.addEventListener('change', async () => {
                    try {
                        const updated = await apiRequest(`/api/diagrams/${diagramId}/permissions`, {
                            method: 'POST',
                            body: { identifier: p.username, role: roleSelect.value }
                        });
                        p.role = updated.role;
                        showToast(t('share.permUpdated'), 'success');
                    } catch (err) {
                        showToast(err.message, 'error');
                        roleSelect.value = p.role;
                    }
                });

                const rmBtn = el('button', {
                    type: 'button',
                    className: 'nm-btn nm-btn-danger',
                    style: 'height:28px; padding:0 8px;',
                    textContent: t('share.removePerm'),
                    onClick: async () => {
                        try {
                            await apiRequest(`/api/diagrams/${diagramId}/permissions/${p.userId}`, { method: 'DELETE' });
                            summary.permissions = summary.permissions.filter(x => x.userId !== p.userId);
                            renderPermList();
                            showToast(t('share.permRemoved'), 'success');
                        } catch (err) {
                            showToast(err.message, 'error');
                        }
                    }
                });

                permListEl.appendChild(el('div', { className: 'nm-perm-row' }, [
                    el('div', { className: 'nm-perm-user' }, [
                        el('strong', { textContent: p.username }),
                        el('span', { textContent: p.email })
                    ]),
                    el('div', { className: 'nm-perm-controls' }, [roleSelect, rmBtn])
                ]));
            }
        };
        renderPermList();

        const grantInput = el('input', { type: 'text', className: 'nm-input', placeholder: t('share.grantPlaceholder') });
        const grantRoleSelect = el('select', { className: 'nm-select', style: 'width:110px;' }, [
            el('option', { value: 'viewer', textContent: t('nav.roleViewer') }),
            el('option', { value: 'editor', textContent: t('nav.roleEditor') })
        ]);
        const grantBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('share.grantBtn'),
            onClick: async () => {
                const identifier = grantInput.value.trim();
                if (!identifier) return;
                try {
                    const entry = await apiRequest(`/api/diagrams/${diagramId}/permissions`, {
                        method: 'POST',
                        body: { identifier, role: grantRoleSelect.value }
                    });
                    const idx = summary.permissions.findIndex(x => x.userId === entry.userId);
                    if (idx >= 0) summary.permissions[idx] = entry;
                    else summary.permissions.push(entry);
                    grantInput.value = '';
                    renderPermList();
                    showToast(t('share.permUpdated'), 'success');
                } catch (err) {
                    showToast(err.message, 'error');
                }
            }
        });

        const shareStatsStrip = el('div', { className: 'nm-share-stats-grid' }, [
            el('div', { className: 'nm-stat-box' }, [
                el('div', { className: 'nm-stat-num', textContent: String(summary.shareViewCount ?? 0) }),
                el('div', { className: 'nm-stat-label', textContent: t('share.totalViewsLabel') })
            ]),
            el('div', { className: 'nm-stat-box' }, [
                el('div', { className: 'nm-stat-num', textContent: String(summary.shareUniqueUserViewCount ?? 0) }),
                el('div', { className: 'nm-stat-label', textContent: t('share.uniqueViewsLabel') })
            ])
        ]);
        const shareStatsNote = el('div', { className: 'nm-help-text', textContent: t('share.statsPrivacyNote') });

        const body = [
            el('div', { className: 'nm-section-card' }, [
                el('h4', { textContent: t('share.publicSection') }),
                el('label', { className: 'nm-checkbox-label' }, [isPublicCheck, t('share.enablePublic')]),
                el('label', { className: 'nm-checkbox-label' }, [isListedCheck, t('share.enableGallery')]),
                galleryBadgeNote,
                el('label', { className: 'nm-checkbox-label' }, [allowDlCheck, t('share.allowDownload')]),
                linkRow,
                shareStatsStrip,
                shareStatsNote
            ]),
            el('div', { className: 'nm-section-card' }, [
                el('h4', { textContent: t('share.permissionsSection') }),
                el('div', { className: 'nm-color-row' }, [grantInput, grantRoleSelect, grantBtn]),
                permListEl
            ])
        ];

        const closeBtn = el('button', { type: 'button', className: 'nm-btn nm-btn-primary', textContent: t('common.close'), onClick: () => this.close() });
        this.open(t('share.modalTitle'), body, [closeBtn], { large: true });
    }

    openUnifiedImport({
        canGroup = false,
        canOverwrite = false,
        defaultTarget = 'new',
        onExecute
    }) {
        let detectedKind = null; // 'native' | 'structured'
        let nativeParsed = null;
        let currentAnalysis = null;
        let currentFileName = '';
        let selectedTarget = defaultTarget;

        const fileInput = el('input', {
            type: 'file',
            className: 'nm-input',
            accept: '.json,.xml,application/json,application/xml,text/xml'
        });
        const pasteInput = el('textarea', {
            className: 'nm-textarea nm-import-textarea',
            placeholder: t('import.pastePlaceholder')
        });
        const parseBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('import.analyzeBtn')
        });
        const statusBanner = el('div', { className: 'nm-import-status', hidden: true });

        // Target Mode Radio Selector (Group [default in editor] / New Diagram / Overwrite Current)
        const targetOptions = [];
        if (canGroup) {
            targetOptions.push({ value: 'group', title: t('import.targetGroupTitle'), desc: t('import.targetGroupDesc') });
        }
        targetOptions.push({ value: 'new', title: t('import.targetNewTitle'), desc: t('import.targetNewDesc') });
        if (canOverwrite) {
            targetOptions.push({ value: 'overwrite', title: t('import.targetOverwriteTitle'), desc: t('import.targetOverwriteDesc'), danger: true });
        }
        if (!targetOptions.some(o => o.value === selectedTarget)) {
            selectedTarget = targetOptions[0].value;
        }

        const targetCardsWrap = el('div', { className: 'nm-import-target-grid' });
        const targetCardButtons = new Map();

        const syncTargetCardsUi = () => {
            for (const [val, cardBtn] of targetCardButtons.entries()) {
                const active = val === selectedTarget;
                cardBtn.classList.toggle('is-active', active);
                cardBtn.setAttribute('aria-checked', String(active));
            }
        };

        for (const opt of targetOptions) {
            const cardBtn = el('button', {
                type: 'button',
                role: 'radio',
                className: 'nm-import-target-card' + (opt.danger ? ' is-danger-opt' : ''),
                'aria-checked': String(opt.value === selectedTarget),
                onClick: () => {
                    selectedTarget = opt.value;
                    syncTargetCardsUi();
                    refreshPreview();
                }
            }, [
                el('span', { className: 'nm-import-target-title', textContent: opt.title }),
                el('span', { className: 'nm-import-target-desc', textContent: opt.desc })
            ]);
            targetCardButtons.set(opt.value, cardBtn);
            targetCardsWrap.appendChild(cardBtn);
        }
        syncTargetCardsUi();

        const targetSection = el('div', {
            className: 'nm-section-card',
            hidden: targetOptions.length <= 1
        }, [
            el('h4', { textContent: t('import.targetSectionTitle') }),
            targetCardsWrap
        ]);

        // Configuration & Preview section (revealed after successful analysis)
        const configSection = el('div', { className: 'nm-section-card nm-import-config', hidden: true });
        const titleInput = el('input', { type: 'text', className: 'nm-input', maxlength: '120' });
        const titleLabelEl = el('label', { textContent: t('diagram.titleLabel') });

        const modeSelect = el('select', { className: 'nm-select' }, [
            el('option', { value: 'nestedGroups', textContent: t('import.modeNestedGroups') }),
            el('option', { value: 'records', textContent: t('import.modeRecords') }),
            el('option', { value: 'tree', textContent: t('import.modeTree') })
        ]);
        const titleFieldSelect = el('select', { className: 'nm-select' });
        const groupFieldSelect = el('select', { className: 'nm-select' });
        const noteFieldSelect = el('select', { className: 'nm-select' });
        const maxNodesInput = el('input', {
            type: 'number',
            className: 'nm-input',
            min: '1',
            max: String(OPENDATA_HARD_MAX_NODES),
            value: String(OPENDATA_DEFAULT_MAX_NODES)
        });
        const maxDepthInput = el('input', {
            type: 'number',
            className: 'nm-input',
            min: String(OPENDATA_MIN_DEPTH),
            max: String(OPENDATA_MAX_DEPTH),
            value: String(OPENDATA_MAX_DEPTH)
        });
        const expandLeafCheck = el('input', { type: 'checkbox', checked: false });
        const expandLeafWrap = el('label', { className: 'nm-checkbox-label' }, [
            expandLeafCheck,
            el('span', { textContent: t('import.expandLeafLabel') })
        ]);
        const maxDepthField = el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('import.maxDepthLabel') }),
            maxDepthInput
        ]);
        const modeFieldWrap = el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('import.convertModeLabel') }),
            modeSelect
        ]);
        const maxNodesFieldWrap = el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('import.maxNodesLabel') }),
            maxNodesInput
        ]);

        const noteFieldWrap = el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('import.noteField') }),
            noteFieldSelect
        ]);
        const recordsOptsWrap = el('div', { className: 'nm-import-records-opts' }, [
            el('div', { className: 'nm-field-row nm-field-row-3' }, [
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('import.titleField') }), titleFieldSelect]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('import.groupField') }), groupFieldSelect]),
                noteFieldWrap
            ])
        ]);

        const previewSummary = el('div', { className: 'nm-import-preview-summary' });
        const previewList = el('div', { className: 'nm-import-preview-list' });
        const limitWarn = el('div', { className: 'nm-alert nm-alert-warning', hidden: true });

        configSection.append(
            el('h4', { textContent: t('import.previewTitle') }),
            el('div', { className: 'nm-field-row nm-field-row-4' }, [
                el('div', { className: 'nm-field' }, [titleLabelEl, titleInput]),
                modeFieldWrap,
                maxNodesFieldWrap,
                maxDepthField
            ]),
            recordsOptsWrap,
            expandLeafWrap,
            limitWarn,
            previewSummary,
            previewList
        );

        const okBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('import.confirmBtn'),
            disabled: true
        });

        const refreshPreview = () => {
            titleLabelEl.textContent = selectedTarget === 'group'
                ? t('import.containerTitleLabel')
                : t('diagram.titleLabel');

            if (detectedKind === 'native' && nativeParsed) {
                modeFieldWrap.hidden = true;
                maxNodesFieldWrap.hidden = true;
                maxDepthField.hidden = true;
                recordsOptsWrap.hidden = true;
                expandLeafWrap.hidden = true;
                limitWarn.hidden = true;

                previewSummary.textContent = t('import.nativePreviewSummary', {
                    nodes: nativeParsed.nodes.length,
                    edges: nativeParsed.edges.length
                });
                previewList.replaceChildren();
                const sample = nativeParsed.nodes.slice(0, 10);
                for (const n of sample) {
                    previewList.appendChild(el('span', {
                        className: 'nm-import-sample-chip' + (n.nodeType === 'container' ? ' is-group' : ''),
                        textContent: (n.nodeType === 'container' ? '▣ ' : '◉ ') + (n.title || '#')
                    }));
                }
                if (nativeParsed.nodes.length > sample.length) {
                    previewList.appendChild(el('span', {
                        className: 'nm-import-sample-more',
                        textContent: `+${nativeParsed.nodes.length - sample.length}`
                    }));
                }
                configSection.hidden = false;
                okBtn.disabled = false;
                return;
            }

            if (detectedKind !== 'structured' || !currentAnalysis) {
                configSection.hidden = true;
                okBtn.disabled = true;
                return;
            }

            modeFieldWrap.hidden = false;
            maxNodesFieldWrap.hidden = false;
            const mode = modeSelect.value;
            const hasFields = currentAnalysis.fields.length > 0;
            recordsOptsWrap.hidden = !hasFields || mode === 'tree';
            noteFieldWrap.hidden = mode !== 'records';
            maxDepthField.hidden = mode === 'records';
            expandLeafWrap.hidden = mode !== 'nestedGroups';

            const built = buildDiagramFromOpenData(currentAnalysis, {
                mode,
                diagramTitle: titleInput.value,
                titleField: titleFieldSelect.value,
                groupField: groupFieldSelect.value,
                noteField: noteFieldSelect.value,
                maxNodes: maxNodesInput.value,
                maxDepth: maxDepthInput.value,
                expandLeafNodes: expandLeafCheck.checked,
                wrapInSingleContainer: selectedTarget === 'group'
            });

            if (built.truncated) {
                limitWarn.hidden = false;
                const capVal = Math.max(1, Math.min(OPENDATA_HARD_MAX_NODES, Number(maxNodesInput.value) || OPENDATA_DEFAULT_MAX_NODES));
                const depthVal = Math.max(OPENDATA_MIN_DEPTH, Math.min(OPENDATA_MAX_DEPTH, Number(maxDepthInput.value) || OPENDATA_MAX_DEPTH));
                limitWarn.textContent = t('import.truncatedDetailWarn', {
                    shown: built.generatedNodeCount,
                    cap: capVal,
                    depth: depthVal
                });
            } else {
                limitWarn.hidden = true;
            }

            const formatTag = currentAnalysis.format.toUpperCase();
            if (mode === 'tree') {
                previewSummary.textContent = t('import.summaryStats', {
                    format: formatTag,
                    nodes: built.nodes.length,
                    edges: built.edges.length
                });
            } else {
                previewSummary.textContent = t('import.summaryNestedStats', {
                    format: formatTag,
                    groups: built.groupCount || 0,
                    depth: built.maxDepthReached || 1,
                    leaves: built.leafCount || 0,
                    total: built.nodes.length
                });
            }

            previewList.replaceChildren();
            const sample = built.nodes.slice(0, 10);
            for (const n of sample) {
                previewList.appendChild(el('span', {
                    className: 'nm-import-sample-chip' + (n.nodeType === 'container' ? ' is-group' : ''),
                    textContent: (n.nodeType === 'container' ? '▣ ' : '◉ ') + (n.title || '#')
                }));
            }
            if (built.nodes.length > sample.length) {
                previewList.appendChild(el('span', {
                    className: 'nm-import-sample-more',
                    textContent: `+${built.nodes.length - sample.length}`
                }));
            }

            configSection.hidden = false;
            okBtn.disabled = built.nodes.length === 0;
        };

        const populateStructuredFields = (analysis) => {
            titleInput.value = analysis.rootLabel || t('diagram.defaultNewTitle');
            const hasRecords = analysis.records.length > 0;
            modeSelect.querySelector('option[value="records"]').disabled = !hasRecords;
            modeSelect.value = analysis.suggestedMode || 'nestedGroups';

            titleFieldSelect.replaceChildren();
            groupFieldSelect.replaceChildren();
            noteFieldSelect.replaceChildren();

            groupFieldSelect.appendChild(el('option', { value: '', textContent: t('import.noGroup') }));
            noteFieldSelect.appendChild(el('option', { value: '__all__', textContent: t('import.allFieldsNote') }));

            for (const f of analysis.fields) {
                titleFieldSelect.appendChild(el('option', {
                    value: f,
                    selected: f === analysis.suggestedTitleField,
                    textContent: f
                }));
                groupFieldSelect.appendChild(el('option', { value: f, textContent: f }));
                noteFieldSelect.appendChild(el('option', {
                    value: f,
                    selected: f === analysis.suggestedNoteField,
                    textContent: f
                }));
            }
            refreshPreview();
        };

        const runAnalyze = (rawText, fileName = '') => {
            detectedKind = null;
            nativeParsed = null;
            currentAnalysis = null;

            const trimmed = String(rawText || '').trim();
            if (!trimmed) {
                configSection.hidden = true;
                okBtn.disabled = true;
                statusBanner.hidden = false;
                statusBanner.className = 'nm-alert nm-alert-danger';
                statusBanner.textContent = t('err.OPENDATA_EMPTY');
                return;
            }

            if (fileName && !isAllowedOpenDataFileName(fileName)) {
                configSection.hidden = true;
                okBtn.disabled = true;
                statusBanner.hidden = false;
                statusBanner.className = 'nm-alert nm-alert-danger';
                statusBanner.textContent = t('err.OPENDATA_UNSUPPORTED_FORMAT');
                return;
            }

            // Priority 1: Detect NodeMind Native Diagram JSON (preserve full styles, shapes, anchors & waypoints)
            const lowerName = (fileName || '').toLowerCase();
            if (!trimmed.startsWith('<') && !lowerName.endsWith('.xml')) {
                try {
                    const parsedObj = JSON.parse(trimmed);
                    if (isNativeNodeMindJson(parsedObj)) {
                        detectedKind = 'native';
                        nativeParsed = parsedObj;
                        const strippedFileTitle = fileName ? fileName.replace(/\.json$/i, '') : '';
                        titleInput.value = (parsedObj.title || strippedFileTitle || t('diagram.defaultNewTitle')).trim().slice(0, 120);
                        statusBanner.hidden = false;
                        statusBanner.className = 'nm-alert nm-alert-info';
                        statusBanner.textContent = t('import.detectedNative', {
                            nodes: parsedObj.nodes.length,
                            edges: parsedObj.edges.length
                        });
                        refreshPreview();
                        return;
                    }
                } catch {
                    // Fall through to structured parser error reporting
                }
            }

            // Priority 2: General Raw JSON / XML -> Structured Parser (with 2 MB cap, XXE/Prototype-Pollution & silent coordinate guard)
            const res = analyzeOpenData(trimmed, fileName);
            if (!res.ok) {
                configSection.hidden = true;
                okBtn.disabled = true;
                statusBanner.hidden = false;
                statusBanner.className = 'nm-alert nm-alert-danger';
                statusBanner.textContent = t(`err.${res.errorCode}`);
                return;
            }

            detectedKind = 'structured';
            currentAnalysis = res;
            statusBanner.hidden = false;
            statusBanner.className = 'nm-alert nm-alert-info';
            if (res.isGeoJson) {
                statusBanner.textContent = t('import.detectedSpatialJson', {
                    count: res.geoJsonInfo?.featureCount ?? res.records.length
                });
            } else if (res.records.length > 0) {
                statusBanner.textContent = t('import.detectedRecords', {
                    format: res.format.toUpperCase(),
                    count: res.records.length,
                    path: res.recordPath || 'root'
                });
            } else {
                statusBanner.textContent = t('import.detectedNested', { format: res.format.toUpperCase() });
            }
            populateStructuredFields(res);
        };

        const handleSelectedFile = async (file) => {
            if (!file) return;
            if (!isAllowedOpenDataFileName(file.name)) {
                showToast(t('err.OPENDATA_UNSUPPORTED_FORMAT'), 'error');
                fileInput.value = '';
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                showToast(t('err.OPENDATA_TOO_LARGE'), 'error');
                fileInput.value = '';
                return;
            }
            currentFileName = file.name;
            try {
                const text = await file.text();
                pasteInput.value = text;
                runAnalyze(text, file.name);
            } catch {
                showToast(t('err.OPENDATA_INVALID_JSON'), 'error');
            }
        };

        fileInput.addEventListener('change', async () => {
            await handleSelectedFile(fileInput.files?.[0]);
        });

        pasteInput.addEventListener('dragover', (e) => {
            e.preventDefault();
        });
        pasteInput.addEventListener('drop', async (e) => {
            const file = e.dataTransfer?.files?.[0];
            if (!file) return;
            e.preventDefault();
            await handleSelectedFile(file);
        });

        parseBtn.addEventListener('click', () => {
            runAnalyze(pasteInput.value, currentFileName);
        });

        titleInput.addEventListener('input', refreshPreview);
        modeSelect.addEventListener('change', refreshPreview);
        titleFieldSelect.addEventListener('change', refreshPreview);
        groupFieldSelect.addEventListener('change', refreshPreview);
        noteFieldSelect.addEventListener('change', refreshPreview);
        maxNodesInput.addEventListener('input', refreshPreview);
        maxDepthInput.addEventListener('input', refreshPreview);
        expandLeafCheck.addEventListener('change', refreshPreview);

        okBtn.addEventListener('click', async () => {
            if (!detectedKind) return;

            let resultPayload;
            if (detectedKind === 'native' && nativeParsed) {
                resultPayload = {
                    kind: 'native',
                    target: selectedTarget,
                    title: titleInput.value.trim() || nativeParsed.title || t('diagram.defaultNewTitle'),
                    parsed: nativeParsed
                };
            } else if (detectedKind === 'structured' && currentAnalysis) {
                const built = buildDiagramFromOpenData(currentAnalysis, {
                    mode: modeSelect.value,
                    diagramTitle: titleInput.value,
                    titleField: titleFieldSelect.value,
                    groupField: groupFieldSelect.value,
                    noteField: noteFieldSelect.value,
                    maxNodes: maxNodesInput.value,
                    maxDepth: maxDepthInput.value,
                    expandLeafNodes: expandLeafCheck.checked,
                    wrapInSingleContainer: selectedTarget === 'group'
                });
                if (built.nodes.length === 0) return;
                resultPayload = {
                    kind: 'structured',
                    target: selectedTarget,
                    title: built.title,
                    built
                };
            } else {
                return;
            }

            if (selectedTarget === 'overwrite') {
                this.close();
                this.openConfirm({
                    title: t('import.overwriteConfirmTitle'),
                    message: t('import.overwriteConfirmMsg'),
                    confirmText: t('import.overwriteConfirmBtn'),
                    danger: true,
                    onConfirm: async () => {
                        await onExecute?.(resultPayload);
                    }
                });
                return;
            }

            this.close();
            await onExecute?.(resultPayload);
        });

        const inputCard = el('div', { className: 'nm-section-card' }, [
            el('h4', { textContent: t('import.sourceSection') }),
            el('div', { className: 'nm-help-text', textContent: t('import.securityNote') }),
            el('div', { className: 'nm-field' }, [
                el('label', { textContent: t('import.uploadLabel') }),
                fileInput
            ]),
            el('div', { className: 'nm-field' }, [
                el('label', { textContent: t('import.pasteLabel') }),
                pasteInput
            ]),
            el('div', { className: 'nm-import-analyze-row' }, [parseBtn])
        ]);

        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        this.open(t('import.unifiedModalTitle'), [targetSection, inputCard, statusBanner, configSection], [cancelBtn, okBtn], { size: 'lg' });
    }

    openDiagramInfoViewer(diagram) {
        const roleLabel = diagram.role === 'owner'
            ? t('nav.roleOwner')
            : (diagram.role === 'editor' ? t('nav.roleEditor') : t('nav.roleViewer'));
        const gridText = diagram.gridEnabled
            ? `${diagram.gridStyle === 'lines' ? t('diagram.gridLines') : t('diagram.gridDots')} (${diagram.gridSize || 20}px)`
            : t('common.no');

        const kvRow = (keyLabel, valText) => el('div', { className: 'nm-kv-row' }, [
            el('span', { className: 'nm-kv-key', textContent: keyLabel }),
            el('span', { textContent: valText })
        ]);

        const body = [
            el('div', { className: 'nm-field' }, [
                el('label', { textContent: t('diagram.titleLabel') }),
                el('div', { className: 'nm-viewer-title', textContent: diagram.title || '' })
            ]),
            el('div', { className: 'nm-field' }, [
                el('label', { textContent: t('diagram.descLabel') }),
                el('div', { className: 'nm-viewer-content', textContent: diagram.description?.trim() ? diagram.description : t('diagram.infoNoDesc') })
            ]),
            el('div', { className: 'nm-kv-list' }, [
                kvRow(t('diagram.infoRole'), roleLabel),
                ...(diagram.ownerUsername ? [kvRow(t('diagram.infoOwner'), diagram.ownerUsername)] : []),
                kvRow(t('diagram.infoStats'), `${diagram.nodes?.length ?? 0} / ${diagram.edges?.length ?? 0}`),
                kvRow(t('diagram.infoGrid'), gridText)
            ])
        ];

        const closeBtn = el('button', { type: 'button', className: 'nm-btn nm-btn-primary', textContent: t('common.close'), onClick: () => this.close() });
        this.open(t('diagram.infoTitle'), body, [closeBtn]);
    }
}

function toHexColor(color, fallback) {
    if (!color) return fallback;
    if (/^#[0-9a-f]{6}$/i.test(color)) return color;
    if (/^#[0-9a-f]{3}$/i.test(color)) {
        return '#' + color[1] + color[1] + color[2] + color[2] + color[3] + color[3];
    }
    return fallback;
}

async function copyTextSafe(text) {
    const str = String(text ?? '');
    if (navigator?.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(str);
            return true;
        } catch {}
    }
    try {
        const ta = document.createElement('textarea');
        ta.value = str;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, str.length);
        const ok = document.execCommand('copy');
        ta.remove();
        return Boolean(ok);
    } catch {
        return false;
    }
}
