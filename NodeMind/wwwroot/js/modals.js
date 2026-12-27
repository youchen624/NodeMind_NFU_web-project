import { t } from './i18n.js';
import { apiRequest, showToast } from './api.js';
import { isCircularNesting } from './geometry.js';
import {
    analyzeOpenData,
    buildDiagramFromOpenData,
    isAllowedOpenDataFileName,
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

        const box = el('div', { className: 'nm-modal nm-modal-confirm-top' }, [
            el('div', { className: 'nm-modal-header' }, [el('h3', { textContent: t('modal.unsavedTitle') }), closeX]),
            el('div', { className: 'nm-modal-body' }, [msg]),
            el('div', { className: 'nm-modal-footer' }, [continueBtn, discardBtn, saveBtn])
        ]);

        subBackdrop.appendChild(box);
        this._confirmLayer = subBackdrop;
        this.root.appendChild(subBackdrop);
    }

    open(titleText, bodyNodes, footerNodes, { large = false, guard = null } = {}) {
        if (!this.root) return;
        this.dismissConfirmLayer();
        this._guard = guard;
        this._startedOnBackdrop = false;
        this.root.replaceChildren();

        const closeBtn = el('button', {
            type: 'button',
            className: 'nm-icon-btn',
            title: t('common.close'),
            onClick: () => this.requestClose()
        }, ['✕']);

        const header = el('div', { className: 'nm-modal-header' }, [
            el('h3', { textContent: titleText }),
            closeBtn
        ]);

        const body = el('div', { className: 'nm-modal-body' }, bodyNodes);
        const footer = el('div', { className: 'nm-modal-footer' }, footerNodes);

        const dialog = el('div', { className: large ? 'nm-modal nm-modal-lg' : 'nm-modal' }, [header, body, footer]);
        this.root.appendChild(dialog);
        this.root.hidden = false;
    }

    close() {
        if (!this.root) return;
        this.dismissConfirmLayer();
        this._guard = null;
        this._startedOnBackdrop = false;
        this.root.hidden = true;
        this.root.replaceChildren();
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
        this.open(title, [msg], [cancelBtn, okBtn]);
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
        this.open(t('unsaved.title'), [msg], [cancelBtn, discardBtn, saveBtn]);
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
        this.open(t('conflict.title'), [msg], [cancelBtn, reloadBtn]);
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
        const nodes = [
            el('div', { style: 'font-size:17px; font-weight:700;' }, [node.title || t('node.defaultTitle')])
        ];
        if (imageUrl) {
            nodes.push(el('img', { src: imageUrl, alt: node.title || '', className: 'nm-readonly-image' }));
        }
        nodes.push(el('div', {
            className: 'nm-readonly-content',
            textContent: (node.content && node.content.trim()) ? node.content : t('node.noContent')
        }));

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
        this.open(t('ctx.viewEdgeInfo'), rows, [closeBtn]);
    }

    openMoveToContainer(node, allNodes, { onSelect }) {
        const options = [
            el('option', { value: '', selected: !node.parentNodeId, textContent: t('breadcrumb.root') })
        ];
        const containers = allNodes.filter(n =>
            n.nodeType === 'container' &&
            n.id !== node.id &&
            !isCircularNesting(allNodes, node.id, n.id)
        );
        for (const c of containers) {
            options.push(el('option', {
                value: c.id,
                selected: node.parentNodeId === c.id,
                textContent: `▣ ${c.title || t('node.defaultContainerTitle')}`
            }));
        }

        const select = el('select', { className: 'nm-select' }, options);
        const body = [
            el('div', { className: 'nm-field' }, [
                el('label', { textContent: t('node.selectTargetScope') }),
                select
            ])
        ];

        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        const okBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('common.confirm'),
            onClick: () => {
                const targetId = select.value || null;
                this.close();
                onSelect?.(targetId);
            }
        });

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
        const fontSizeInput = el('input', { type: 'number', className: 'nm-input nm-font-size-input', min: '10', max: '72', value: Math.max(10, Math.min(72, node.fontSize || 14)) });
        const fontDecBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-sm',
            textContent: 'A-',
            title: t('node.fontSmaller'),
            onClick: () => { fontSizeInput.value = String(Math.max(10, (Number(fontSizeInput.value) || 14) - 2)); }
        });
        const fontIncBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-sm',
            textContent: 'A+',
            title: t('node.fontLarger'),
            onClick: () => { fontSizeInput.value = String(Math.min(72, (Number(fontSizeInput.value) || 14) + 2)); }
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
                fontSize: Math.max(10, Math.min(72, Number(fontSizeInput.value) || 14)),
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

        const body = [
            el('div', { className: 'nm-section-card' }, [
                el('h4', { textContent: t('share.publicSection') }),
                el('label', { className: 'nm-checkbox-label' }, [isPublicCheck, t('share.enablePublic')]),
                el('label', { className: 'nm-checkbox-label' }, [isListedCheck, t('share.enableGallery')]),
                galleryBadgeNote,
                el('label', { className: 'nm-checkbox-label' }, [allowDlCheck, t('share.allowDownload')]),
                linkRow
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

    openImportJson({ canOverwrite, onImportNew, onImportOverwrite }) {
        const fileInput = el('input', { type: 'file', className: 'nm-input', accept: '.json,application/json' });
        const dropZone = el('div', { className: 'nm-dropzone', textContent: t('import.dropHint') });
        let droppedFile = null;

        dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('is-over'); });
        dropZone.addEventListener('dragleave', () => dropZone.classList.remove('is-over'));
        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.classList.remove('is-over');
            const f = e.dataTransfer?.files?.[0];
            if (f) {
                droppedFile = f;
                dropZone.textContent = f.name;
            }
        });

        const modeSelect = el('select', { className: 'nm-select' }, [
            el('option', { value: 'new', textContent: t('import.modeNew') }),
            ...(canOverwrite ? [el('option', { value: 'overwrite', textContent: t('import.modeOverwrite') })] : [])
        ]);

        const body = [
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('import.selectFile') }), fileInput, dropZone]),
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('import.modeLabel') }), modeSelect])
        ];

        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        const okBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('import.btn'),
            onClick: async () => {
                const file = fileInput.files?.[0] || droppedFile;
                if (!file) return;
                let parsed;
                try {
                    const text = await file.text();
                    parsed = JSON.parse(text);
                } catch {
                    showToast(t('import.invalidJson'), 'error');
                    return;
                }
                if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
                    showToast(t('import.invalidJson'), 'error');
                    return;
                }
                const mode = modeSelect.value;
                this.close();
                if (mode === 'overwrite') {
                    await onImportOverwrite?.(parsed);
                } else {
                    await onImportNew?.(parsed);
                }
            }
        });

        this.open(t('import.modalTitle'), body, [cancelBtn, okBtn]);
    }

    openOpenDataImport({ canInsertCurrent = false, onCreateNew, onInsertCurrent }) {
        let currentAnalysis = null;
        let currentFileName = '';

        const fileInput = el('input', {
            type: 'file',
            className: 'nm-input',
            accept: '.json,.geojson,.xml,application/json,application/geo+json,application/xml,text/xml'
        });
        const pasteInput = el('textarea', {
            className: 'nm-textarea nm-opendata-textarea',
            placeholder: t('opendata.pastePlaceholder')
        });
        const parseBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('opendata.analyzeBtn')
        });
        const statusBanner = el('div', { className: 'nm-opendata-status', hidden: true });

        // Configuration & Preview section (revealed after successful analysis)
        const configSection = el('div', { className: 'nm-section-card nm-opendata-config', hidden: true });
        const titleInput = el('input', { type: 'text', className: 'nm-input', maxlength: '120' });
        const modeSelect = el('select', { className: 'nm-select' }, [
            el('option', { value: 'nestedGroups', textContent: t('opendata.modeNestedGroups') }),
            el('option', { value: 'records', textContent: t('opendata.modeRecords') }),
            el('option', { value: 'tree', textContent: t('opendata.modeTree') })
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
            el('span', { textContent: t('opendata.expandLeafLabel') })
        ]);
        const maxDepthField = el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('opendata.maxDepthLabel') }),
            maxDepthInput
        ]);
        const targetSelect = el('select', { className: 'nm-select' }, [
            el('option', { value: 'new', textContent: t('opendata.targetNew') }),
            ...(canInsertCurrent ? [el('option', { value: 'insert', textContent: t('opendata.targetInsert') })] : [])
        ]);

        const noteFieldWrap = el('div', { className: 'nm-field' }, [
            el('label', { textContent: t('opendata.noteField') }),
            noteFieldSelect
        ]);
        const recordsOptsWrap = el('div', { className: 'nm-opendata-records-opts' }, [
            el('div', { className: 'nm-field-row nm-field-row-3' }, [
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('opendata.titleField') }), titleFieldSelect]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('opendata.groupField') }), groupFieldSelect]),
                noteFieldWrap
            ])
        ]);

        const previewSummary = el('div', { className: 'nm-opendata-preview-summary' });
        const previewList = el('div', { className: 'nm-opendata-preview-list' });
        const limitWarn = el('div', { className: 'nm-alert nm-alert-warning', hidden: true });

        configSection.append(
            el('h4', { textContent: t('opendata.previewTitle') }),
            el('div', { className: 'nm-field-row nm-field-row-4' }, [
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('diagram.titleLabel') }), titleInput]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('opendata.modeLabel') }), modeSelect]),
                el('div', { className: 'nm-field' }, [el('label', { textContent: t('opendata.maxNodesLabel') }), maxNodesInput]),
                maxDepthField
            ]),
            recordsOptsWrap,
            expandLeafWrap,
            el('div', { className: 'nm-field' }, [el('label', { textContent: t('opendata.targetLabel') }), targetSelect]),
            limitWarn,
            previewSummary,
            previewList
        );

        const okBtn = el('button', {
            type: 'button',
            className: 'nm-btn nm-btn-primary',
            textContent: t('opendata.confirmImportBtn'),
            disabled: true
        });

        const refreshPreview = () => {
            if (!currentAnalysis) {
                configSection.hidden = true;
                okBtn.disabled = true;
                return;
            }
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
                expandLeafNodes: expandLeafCheck.checked
            });

            if (built.truncated) {
                limitWarn.hidden = false;
                const capVal = Math.max(1, Math.min(OPENDATA_HARD_MAX_NODES, Number(maxNodesInput.value) || OPENDATA_DEFAULT_MAX_NODES));
                const depthVal = Math.max(OPENDATA_MIN_DEPTH, Math.min(OPENDATA_MAX_DEPTH, Number(maxDepthInput.value) || OPENDATA_MAX_DEPTH));
                limitWarn.textContent = t('opendata.truncatedDetailWarn', {
                    shown: built.generatedNodeCount,
                    cap: capVal,
                    depth: depthVal
                });
            } else {
                limitWarn.hidden = true;
            }

            const formatTag = currentAnalysis.format.toUpperCase();
            if (mode === 'tree') {
                previewSummary.textContent = t('opendata.summaryStats', {
                    format: formatTag,
                    nodes: built.nodes.length,
                    edges: built.edges.length
                });
            } else {
                previewSummary.textContent = t('opendata.summaryNestedStats', {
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
                const chip = el('span', {
                    className: 'nm-opendata-sample-chip' + (n.nodeType === 'container' ? ' is-group' : ''),
                    textContent: (n.nodeType === 'container' ? '▣ ' : '◉ ') + (n.title || '#')
                });
                previewList.appendChild(chip);
            }
            if (built.nodes.length > sample.length) {
                previewList.appendChild(el('span', {
                    className: 'nm-opendata-sample-more',
                    textContent: `+${built.nodes.length - sample.length}`
                }));
            }

            configSection.hidden = false;
            okBtn.disabled = built.nodes.length === 0;
        };

        const populateFields = (analysis) => {
            titleInput.value = analysis.rootLabel || 'OpenData';
            const hasRecords = analysis.records.length > 0;
            modeSelect.querySelector('option[value="records"]').disabled = !hasRecords;
            modeSelect.value = analysis.suggestedMode || 'nestedGroups';

            titleFieldSelect.replaceChildren();
            groupFieldSelect.replaceChildren();
            noteFieldSelect.replaceChildren();

            groupFieldSelect.appendChild(el('option', { value: '', textContent: t('opendata.noGroup') }));
            noteFieldSelect.appendChild(el('option', { value: '__all__', textContent: t('opendata.allFieldsNote') }));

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
            const res = analyzeOpenData(rawText, fileName);
            if (!res.ok) {
                currentAnalysis = null;
                configSection.hidden = true;
                okBtn.disabled = true;
                statusBanner.hidden = false;
                statusBanner.className = 'nm-alert nm-alert-danger';
                statusBanner.textContent = t(`err.${res.errorCode}`);
                return;
            }
            currentAnalysis = res;
            statusBanner.hidden = false;
            statusBanner.className = 'nm-alert nm-alert-info';
            if (res.isGeoJson) {
                statusBanner.textContent = t('opendata.detectedGeoJson', {
                    kind: res.geoJsonInfo?.kind || 'GeoJSON',
                    count: res.geoJsonInfo?.featureCount ?? res.records.length
                });
            } else if (res.records.length > 0) {
                statusBanner.textContent = t('opendata.detectedRecords', {
                    format: res.format.toUpperCase(),
                    count: res.records.length,
                    path: res.recordPath || 'root'
                });
            } else {
                statusBanner.textContent = t('opendata.detectedNested', { format: res.format.toUpperCase() });
            }
            populateFields(res);
        };

        const handleSelectedFile = async (file) => {
            if (!file) return;
            if (!isAllowedOpenDataFileName(file.name)) {
                showToast(t('err.OPENDATA_UNSUPPORTED_FORMAT'), 'error');
                fileInput.value = '';
                return;
            }
            if (file.size > OPENDATA_MAX_BYTES) {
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

        modeSelect.addEventListener('change', refreshPreview);
        titleFieldSelect.addEventListener('change', refreshPreview);
        groupFieldSelect.addEventListener('change', refreshPreview);
        noteFieldSelect.addEventListener('change', refreshPreview);
        maxNodesInput.addEventListener('input', refreshPreview);
        maxDepthInput.addEventListener('input', refreshPreview);
        expandLeafCheck.addEventListener('change', refreshPreview);

        okBtn.addEventListener('click', async () => {
            if (!currentAnalysis) return;
            const built = buildDiagramFromOpenData(currentAnalysis, {
                mode: modeSelect.value,
                diagramTitle: titleInput.value,
                titleField: titleFieldSelect.value,
                groupField: groupFieldSelect.value,
                noteField: noteFieldSelect.value,
                maxNodes: maxNodesInput.value,
                maxDepth: maxDepthInput.value,
                expandLeafNodes: expandLeafCheck.checked
            });
            if (built.nodes.length === 0) return;

            const target = targetSelect.value;
            this.close();
            if (target === 'insert' && canInsertCurrent) {
                await onInsertCurrent?.(built);
            } else {
                await onCreateNew?.(built);
            }
        });

        const inputCard = el('div', { className: 'nm-section-card' }, [
            el('h4', { textContent: t('opendata.sourceSection') }),
            el('div', { className: 'nm-help-text', textContent: t('opendata.securityNote') }),
            el('div', { className: 'nm-field' }, [
                el('label', { textContent: t('opendata.uploadLabel') }),
                fileInput
            ]),
            el('div', { className: 'nm-field' }, [
                el('label', { textContent: t('opendata.pasteLabel') }),
                pasteInput
            ]),
            el('div', { className: 'nm-opendata-analyze-row' }, [parseBtn])
        ]);

        const cancelBtn = el('button', { type: 'button', className: 'nm-btn', textContent: t('common.cancel'), onClick: () => this.close() });
        this.open(t('opendata.modalTitle'), [inputCard, statusBanner, configSection], [cancelBtn, okBtn], { large: true });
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
