import { t } from './i18n.js';
import { showToast } from './api.js';
import { createUuid } from './state.js';
import {
    snapValue,
    getEffectiveBox,
    getNodeCenter,
    getDefaultPorts,
    projectToShapeBoundary,
    parseWaypoints,
    serializeWaypoints,
    groupParallelEdges,
    computeEdgeGeometry,
    projectPointToSamplesT,
    getStrokeDashArray,
    wrapTextLines,
    measureTextWidth,
    getAncestorIds,
    getDescendantIds,
    getDirectChildren,
    isCircularNesting,
    computeNodesBoundingBox,
    simplifyOrthogonalWaypoints,
    snapOrthogonalAxis,
    snapAngleTo45Degrees,
    materializeOrthogonalPoints,
    applyOrthogonalSegmentDrag,
    computeSmartEdgeToolbarPosition
} from './geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_LOD_DEPTH = 12;
const LOD_MIN_PREVIEW_PX = 40;
const LOD_FULL_DETAIL_PX = 120;
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 6.5;
const DOUBLE_TAP_MAX_MS = 320;
const DOUBLE_TAP_MAX_DIST = 26;
const SHORT_HOLD_MIN_MS = 250;
const SHORT_HOLD_MAX_MS = 580;
const LONG_HOLD_CTX_MS = 650;
const LONG_PRESS_MOVE_LIMIT = 9;
const QUICK_EDIT_HOLD_MS = 340;
const QUICK_FONT_PRESETS = [8, 14, 20, 32, 48, 80];

function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v !== null && v !== undefined) {
            el.setAttribute(k, String(v));
        }
    }
    return el;
}

export class CanvasEngine {
    constructor(store, callbacks) {
        this.store = store;
        this.callbacks = callbacks;

        this.stage = document.getElementById('canvas-stage');
        this.svg = document.getElementById('nodemind-svg');
        this.defs = document.getElementById('svg-defs');
        this.bgRect = document.getElementById('svg-bg-rect');
        this.viewport = document.getElementById('svg-viewport');
        this.gridRect = document.getElementById('svg-grid-rect');
        this.layerContainers = document.getElementById('svg-layer-containers');
        this.layerEdges = document.getElementById('svg-layer-edges');
        this.layerNodes = document.getElementById('svg-layer-nodes');
        this.layerOverlay = document.getElementById('svg-layer-overlay');
        this.htmlOverlay = document.getElementById('html-overlay-layer');

        this.spaceHeld = false;
        this.ctrlHeld = false;
        this.shiftHeld = false;
        this.interaction = null;
        this.pendingEdgeSource = null;
        this.hoverPortHint = null;
        this.ghostCursor = null; // { worldX, worldY, ctrlKey }
        this.alignmentGuides = []; // [{ orientation: 'v'|'h', coord, from, to }]
        this.angleHint = null; // { x, y, deg }
        this.diveHint = null; // { x, y, nodeId }
        this.hoveredEdgeId = null;
        this.lastPointerWorld = null;
        this.lastAutoScopeAt = 0;
        this._vpAnimFrame = null;
        this._viewClickTimer = null;
        this.edgeGeomCache = new Map();

        // Unified multi-touch & 3-stage gesture state
        this.activePointers = new Map(); // pointerId -> { x, y, pointerType }
        this._shortHoldTimer = null;
        this._longPressTimer = null;
        this._longPressOrigin = null;
        this._longPressFired = false;
        this._holdArmedNodeId = null;
        this._lastTap = null;
        this._lastTouchDoubleTapAt = 0;

        // Action-ring Quick Edit (Node Shape+Font / Edge Curve+Style+Arrow) floating portal state
        this._quickEditEl = null;
        this._quickEditNodeId = null;
        this._quickEditEdgeId = null;
        this._quickEditPinned = false;
        this._quickEditCloseTimer = null;
        this._quickEditAnchorBtn = null;
        this._quickEditLockedPos = null; // { left, top } locked while edge quick-edit is open
        this._edgeRingLockedPos = null;  // { x, y } keeps edge action ring steady while quick-edit is open

        this.bindEvents();
    }

    isCoarsePointer() {
        return typeof window !== 'undefined' &&
            ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
             (navigator.maxTouchPoints || 0) > 0);
    }

    getThemeVar(name) {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    }

    screenToWorld(clientX, clientY) {
        const rect = this.svg.getBoundingClientRect();
        const vp = this.store.getCurrentViewport();
        return {
            x: (clientX - rect.left - vp.x) / vp.zoom,
            y: (clientY - rect.top - vp.y) / vp.zoom
        };
    }

    worldToStage(wx, wy) {
        const vp = this.store.getCurrentViewport();
        return {
            x: wx * vp.zoom + vp.x,
            y: wy * vp.zoom + vp.y
        };
    }

    getViewportCenterWorld() {
        const rect = this.svg.getBoundingClientRect();
        const vp = this.store.getCurrentViewport();
        const zoom = vp.zoom || 1;
        return {
            x: (rect.width / 2 - vp.x) / zoom,
            y: (rect.height / 2 - vp.y) / zoom
        };
    }

    getImageUrl(node) {
        if (node.imageSourceType === 'upload' && node.imageFileName && this.store.diagram) {
            const base = `/api/diagrams/${this.store.diagram.id}/images/${encodeURIComponent(node.imageFileName)}`;
            return this.store.shareToken ? `${base}?shareToken=${encodeURIComponent(this.store.shareToken)}` : base;
        }
        if (node.imageSourceType === 'url' && node.imageExternalUrl) {
            return node.imageExternalUrl;
        }
        return null;
    }

    // Exact shared placement calculation for both Ghost Preview and actual Click Creation!
    getPlacementBox(tool, worldX, worldY, ctrlKey) {
        const d = this.store.diagram;
        let w = 180, h = 76;
        if (tool === 'container') { w = 220; h = 120; }
        else if (tool === 'image') { w = 200; h = 150; }
        else if (tool === 'sticky') { w = 190; h = 130; }
        const x = snapValue(worldX - w / 2, d?.gridSize || 20, Boolean(d?.gridSnapEnabled), ctrlKey);
        const y = snapValue(worldY - h / 2, d?.gridSize || 20, Boolean(d?.gridSnapEnabled), ctrlKey);
        return { x, y, w, h };
    }

    clearGhostPreview() {
        if (this.ghostCursor) {
            this.ghostCursor = null;
            this.renderOverlayLayer();
        }
    }

    bindEvents() {
        this.svg.addEventListener('wheel', (e) => {
            if (!this.store.diagram) return;
            e.preventDefault();

            // 1. Ctrl / Meta + Wheel -> Cursor-centered zoom (never triggers browser page zoom)
            if (e.ctrlKey || e.metaKey) {
                const factor = e.deltaY < 0 ? 1.1 : 0.9;
                this.zoomAtClientPoint(e.clientX, e.clientY, factor);
                return;
            }

            // 2. Shift + Wheel -> Horizontal canvas pan (cross-browser deltaX / deltaY)
            if (e.shiftKey) {
                const delta = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
                if (delta !== 0) {
                    this.closeQuickEditPopover();
                    const vp = this.store.getCurrentViewport();
                    this.store.setCurrentViewport(vp.x - delta, vp.y, vp.zoom);
                    this.updateViewportTransform();
                    this.renderHtmlOverlay();
                }
                return;
            }

            // 3. Trackpad native two-finger scroll (non-zero deltaX) -> Smooth 2D canvas pan
            if (Math.abs(e.deltaX) > 0) {
                this.closeQuickEditPopover();
                const vp = this.store.getCurrentViewport();
                this.store.setCurrentViewport(vp.x - e.deltaX, vp.y - e.deltaY, vp.zoom);
                this.updateViewportTransform();
                this.renderHtmlOverlay();
                return;
            }

            // 4. Default vertical wheel -> Zoom at cursor
            const factor = e.deltaY < 0 ? 1.1 : 0.9;
            this.zoomAtClientPoint(e.clientX, e.clientY, factor);
        }, { passive: false });

        // Scoped iOS Safari gesture prevention inside editor canvas only (never locks other pages)
        const preventIosGesture = (e) => {
            if (!this.store.diagram) return;
            e.preventDefault();
        };
        this.stage?.addEventListener('gesturestart', preventIosGesture, { passive: false });
        this.stage?.addEventListener('gesturechange', preventIosGesture, { passive: false });
        this.stage?.addEventListener('gestureend', preventIosGesture, { passive: false });

        this.svg.addEventListener('pointerdown', (e) => this.onPointerDown(e));
        this.svg.addEventListener('dblclick', (e) => this.onDoubleClick(e));
        this.svg.addEventListener('pointerleave', () => {
            this.clearGhostPreview();
            if (this.hoverPortHint) {
                this.hoverPortHint = null;
                this.renderOverlayLayer();
            }
        });
        this.svg.addEventListener('lostpointercapture', (e) => this.onLostPointerCapture(e));
        window.addEventListener('pointermove', (e) => this.onPointerMove(e));
        window.addEventListener('pointerup', (e) => this.onPointerUp(e));
        window.addEventListener('pointercancel', (e) => this.onPointerCancel(e));
        window.addEventListener('blur', () => this.resetAllPointers());

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Control') {
                this.ctrlHeld = true;
                if (this.ghostCursor) {
                    this.ghostCursor.ctrlKey = true;
                    this.renderOverlayLayer();
                }
            }
            if (e.key === 'Shift') {
                this.shiftHeld = true;
            }
            if (e.code === 'Space' && !this.isTypingInInput(e.target)) {
                this.spaceHeld = true;
                this.updateCursorClass();
            }
        });
        window.addEventListener('keyup', (e) => {
            if (e.key === 'Control') {
                this.ctrlHeld = false;
                if (this.ghostCursor) {
                    this.ghostCursor.ctrlKey = false;
                    this.renderOverlayLayer();
                }
            }
            if (e.key === 'Shift') {
                this.shiftHeld = false;
                if (this.angleHint) {
                    this.angleHint = null;
                    this.renderOverlayLayer();
                }
            }
            if (e.code === 'Space') {
                this.spaceHeld = false;
                this.updateCursorClass();
            }
        });
        window.addEventListener('pointerdown', (e) => {
            if (this._quickEditEl && !this._quickEditEl.hidden) {
                if (!this._quickEditEl.contains(e.target) && !e.target.closest?.('.nm-ring-btn-edit, .nm-ring-btn-edge-edit')) {
                    this.closeQuickEditPopover();
                }
            }
        });
        window.addEventListener('resize', () => {
            this.closeQuickEditPopover();
            this.renderHtmlOverlay();
        });
    }

    isTypingInInput(el) {
        if (!el) return false;
        const tag = el.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    }

    updateCursorClass() {
        this.svg.classList.remove('tool-pan', 'is-panning', 'tool-node', 'tool-container', 'tool-image', 'tool-sticky', 'tool-edge');
        if (this.interaction?.type === 'pan') {
            this.svg.classList.add('tool-pan', 'is-panning');
            return;
        }
        if (this.spaceHeld || this.store.tool === 'pan' || !this.store.isEditMode()) {
            if (this.spaceHeld || this.store.tool === 'pan') {
                this.svg.classList.add('tool-pan');
            }
            return;
        }
        if (this.store.tool === 'node') this.svg.classList.add('tool-node');
        else if (this.store.tool === 'container') this.svg.classList.add('tool-container');
        else if (this.store.tool === 'image') this.svg.classList.add('tool-image');
        else if (this.store.tool === 'sticky') this.svg.classList.add('tool-sticky');
        else if (this.store.tool === 'edge' || this.pendingEdgeSource) this.svg.classList.add('tool-edge');
    }

    prefersReducedMotion() {
        return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    animateVisualTransform(fromVp, toVp, durationMs = 210, onComplete = null) {
        if (this._vpAnimFrame) {
            cancelAnimationFrame(this._vpAnimFrame);
            this._vpAnimFrame = null;
        }
        if (this.prefersReducedMotion() || durationMs <= 0) {
            this.viewport.setAttribute('transform', `translate(${toVp.x}, ${toVp.y}) scale(${toVp.zoom})`);
            onComplete?.();
            return;
        }
        const startTime = performance.now();
        const step = (now) => {
            const rawT = Math.min(1, (now - startTime) / durationMs);
            const ease = 1 - Math.pow(1 - rawT, 3);
            const x = fromVp.x + (toVp.x - fromVp.x) * ease;
            const y = fromVp.y + (toVp.y - fromVp.y) * ease;
            const z = fromVp.zoom + (toVp.zoom - fromVp.zoom) * ease;
            this.viewport.setAttribute('transform', `translate(${x}, ${y}) scale(${z})`);
            if (rawT < 1) {
                this._vpAnimFrame = requestAnimationFrame(step);
            } else {
                this._vpAnimFrame = null;
                onComplete?.();
            }
        };
        this._vpAnimFrame = requestAnimationFrame(step);
    }

    zoomAtClientPoint(clientX, clientY, factor) {
        if (!this.store.diagram) return;
        const d = this.store.diagram;
        const rect = this.svg.getBoundingClientRect();
        const vp = this.store.getCurrentViewport();
        const sx = clientX - rect.left;
        const sy = clientY - rect.top;
        const oldZoom = vp.zoom || 1;
        const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZoom * factor));
        const wx = (sx - vp.x) / oldZoom;
        const wy = (sy - vp.y) / oldZoom;
        const newVx = sx - wx * newZoom;
        const newVy = sy - wy * newZoom;

        const now = Date.now();
        const canAutoScope = !this.interaction && (now - this.lastAutoScopeAt > 250);
        this.diveHint = null;

        // Req 6: Seamless Zoom Dive-In works on BOTH expanded AND collapsed containers!
        if (canAutoScope && factor > 1) {
            const hit = this.findTopmostNodeAt(wx, wy);
            if (hit && hit.nodeType === 'container') {
                const b = getEffectiveBox(hit);
                const screenW = b.w * newZoom;
                const screenH = b.h * newZoom;
                const thresholdRatio = hit.isCollapsed ? 0.58 : 0.78;
                const diveZoomThreshold = hit.isCollapsed ? 3.2 : 3.5;

                if (newZoom > diveZoomThreshold && (screenW >= rect.width * thresholdRatio || screenH >= rect.height * thresholdRatio)) {
                    const directKids = getDirectChildren(d.nodes, hit.id);
                    const childIds = new Set(directKids.map(c => c.id));
                    const childEdges = d.edges.filter(e => childIds.has(e.sourceNodeId) && childIds.has(e.targetNodeId));
                    const headerH = Math.min(30, b.h * 0.38);
                    const innerX = b.x + 6;
                    const innerY = b.y + headerH + 4;
                    const innerW = Math.max(20, b.w - 12);
                    const innerH = Math.max(16, b.h - headerH - 10);

                    let nextChildVp = null;
                    if (!hit.isCollapsed && directKids.length > 0) {
                        const bbox = computeNodesBoundingBox(directKids, childEdges);
                        const vbScale = Math.min(innerW / bbox.w, innerH / bbox.h);
                        const renderedW = bbox.w * vbScale;
                        const renderedH = bbox.h * vbScale;
                        const padX = (innerW - renderedW) / 2;
                        const padY = (innerH - renderedH) / 2;

                        const childWx = bbox.x + (wx - (innerX + padX)) / vbScale;
                        const childWy = bbox.y + (wy - (innerY + padY)) / vbScale;
                        const seamlessZoom = Math.max(0.55, Math.min(2.2, vbScale * newZoom));
                        nextChildVp = {
                            x: sx - childWx * seamlessZoom,
                            y: sy - childWy * seamlessZoom,
                            zoom: seamlessZoom
                        };
                    }

                    // Restore comfortable parent zoom before leaving parent scope
                    const comfortableParentZoom = Math.min(oldZoom, 1.8);
                    this.store.setCurrentViewport(
                        rect.width / 2 - (b.x + b.w / 2) * comfortableParentZoom,
                        rect.height / 2 - (b.y + b.h / 2) * comfortableParentZoom,
                        comfortableParentZoom
                    );
                    this.lastAutoScopeAt = now;
                    this.diveHint = null;
                    this.clearGhostPreview();
                    this.store.enterContainerScope(hit.id);
                    if (nextChildVp) {
                        this.store.setCurrentViewport(nextChildVp.x, nextChildVp.y, nextChildVp.zoom);
                        this.render();
                        this.callbacks.onZoomChanged?.(nextChildVp.zoom);
                    } else {
                        this.fitView();
                    }
                    return;
                }

                // Approaching dive threshold on a collapsed container: show subtle capsule hint!
                if (hit.isCollapsed && newZoom >= 1.85) {
                    this.diveHint = { x: b.x + b.w / 2, y: b.y - 12 / newZoom, nodeId: hit.id };
                }
            }
        }

        // Seamless Zoom Pop-Out: zooming far out inside a sub-scope returns smoothly to parent scope
        if (canAutoScope && factor < 1 && this.store.currentScopeParentId && newZoom < 0.35) {
            const exitedId = this.store.currentScopeParentId;
            this.lastAutoScopeAt = now;
            this.clearGhostPreview();
            this.store.exitToParentScope();
            const exitedNode = d.nodes.find(n => n.id === exitedId);
            if (exitedNode) {
                const b = getEffectiveBox(exitedNode);
                const fitZoom = Math.max(0.65, Math.min(1.8, Math.min((rect.width * 0.45) / b.w, (rect.height * 0.45) / b.h)));
                this.store.setCurrentViewport(
                    rect.width / 2 - (b.x + b.w / 2) * fitZoom,
                    rect.height / 2 - (b.y + b.h / 2) * fitZoom,
                    fitZoom
                );
                this.render();
                this.callbacks.onZoomChanged?.(fitZoom);
            }
            return;
        }

        this.store.setCurrentViewport(newVx, newVy, newZoom);
        this.closeQuickEditPopover();
        this.updateViewportTransform();

        // Re-render layers when expanded containers exist in scope so screen-pixel LOD updates live
        const hasExpandedContainers = this.store.getScopeNodes().some(n => n.nodeType === 'container' && !n.isCollapsed);
        if (hasExpandedContainers) {
            this.renderDiagramLayers();
        }
        this.renderOverlayLayer();
        this.renderHtmlOverlay();
        this.callbacks.onZoomChanged?.(newZoom);
    }

    zoomByStep(factor) {
        const rect = this.svg.getBoundingClientRect();
        this.zoomAtClientPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
    }

    resetZoom() {
        if (!this.store.diagram) return;
        const rect = this.svg.getBoundingClientRect();
        const vp = this.store.getCurrentViewport();
        const oldZoom = vp.zoom || 1;
        const sx = rect.width / 2;
        const sy = rect.height / 2;
        const wx = (sx - vp.x) / oldZoom;
        const wy = (sy - vp.y) / oldZoom;
        this.store.setCurrentViewport(sx - wx, sy - wy, 1);
        this.updateViewportTransform();
        this.renderHtmlOverlay();
        this.callbacks.onZoomChanged?.(1);
    }

    fitView() {
        if (!this.store.diagram) return;
        const rect = this.svg.getBoundingClientRect();
        const scopeNodes = this.store.getScopeNodes();
        const scopeEdges = this.store.getScopeEdges();
        if (scopeNodes.length === 0) {
            this.store.setCurrentViewport(rect.width / 2 - 200, rect.height / 2 - 150, 1);
            this.updateViewportTransform();
            this.renderHtmlOverlay();
            this.callbacks.onZoomChanged?.(1);
            return;
        }

        const box = computeNodesBoundingBox(scopeNodes, scopeEdges);
        const pad = 64;
        const contentW = Math.max(120, box.w + pad * 2);
        const contentH = Math.max(120, box.h + pad * 2);
        const zoom = Math.max(0.2, Math.min(1.5, Math.min(rect.width / contentW, rect.height / contentH)));
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;

        this.store.setCurrentViewport(rect.width / 2 - cx * zoom, rect.height / 2 - cy * zoom, zoom);
        this.updateViewportTransform();
        this.renderHtmlOverlay();
        this.callbacks.onZoomChanged?.(zoom);
    }

    focusNode(nodeId) {
        const d = this.store.diagram;
        if (!d) return;
        const node = d.nodes.find(n => n.id === nodeId);
        if (!node) return;
        const rect = this.svg.getBoundingClientRect();
        const b = getEffectiveBox(node);
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2;
        const vp = this.store.getCurrentViewport();
        const zoom = Math.max(0.75, Math.min(1.3, vp.zoom || 1));
        this.store.setCurrentViewport(rect.width / 2 - cx * zoom, rect.height / 2 - cy * zoom, zoom);
        this.updateViewportTransform();
        this.renderHtmlOverlay();
        this.callbacks.onZoomChanged?.(zoom);
    }

    setHoveredEdgeId(edgeId) {
        const next = edgeId || null;
        if (this.hoveredEdgeId === next) return;
        this.hoveredEdgeId = next;
        this.renderOverlayLayer();
    }

    focusEdge(edgeId) {
        const d = this.store.diagram;
        if (!d) return;
        const edge = d.edges.find(e => e.id === edgeId);
        if (!edge) return;
        const rect = this.svg.getBoundingClientRect();
        let cx = 0, cy = 0;
        const geom = this.edgeGeomCache.get(edgeId);
        if (geom) {
            cx = geom.labelX;
            cy = geom.labelY;
        } else {
            const s = d.nodes.find(n => n.id === edge.sourceNodeId);
            const tg = d.nodes.find(n => n.id === edge.targetNodeId);
            if (!s || !tg) return;
            const sc = getNodeCenter(s);
            const tc = getNodeCenter(tg);
            cx = (sc.x + tc.x) / 2;
            cy = (sc.y + tc.y) / 2;
        }
        const vp = this.store.getCurrentViewport();
        const zoom = Math.max(0.75, Math.min(1.3, vp.zoom || 1));
        this.store.setCurrentViewport(rect.width / 2 - cx * zoom, rect.height / 2 - cy * zoom, zoom);
        this.updateViewportTransform();
        this.renderOverlayLayer();
        this.renderHtmlOverlay();
        this.callbacks.onZoomChanged?.(zoom);
    }

    startEdgeFromNode(nodeId) {
        if (!this.store.isEditMode()) return;
        const node = this.store.getScopeNodes().find(n => n.id === nodeId);
        if (!node) return;
        if (node.nodeType === 'sticky') {
            showToast(t('sticky.cannotConnect'), 'warning');
            return;
        }
        this.pendingEdgeSource = nodeId;
        this.clearGhostPreview();
        this.store.setTool('edge');
        this.renderOverlayLayer();
        this.renderHtmlOverlay();
        this.updateCursorClass();
    }

    cancelPendingTools() {
        this.pendingEdgeSource = null;
        this.interaction = null;
        this.hoverPortHint = null;
        this.ghostCursor = null;
        this.alignmentGuides = [];
        this.angleHint = null;
        this.store.setTool('select');
        this.renderOverlayLayer();
        this.updateCursorClass();
    }

    resolvePerimeterAnchor(node, worldX, worldY) {
        const ports = getDefaultPorts(node);
        const vp = this.store.getCurrentViewport();
        const threshold = 16 / (vp.zoom || 1);
        for (const p of ports) {
            if (Math.hypot(p.x - worldX, p.y - worldY) <= threshold) {
                return { mode: p.mode, normX: p.normX, normY: p.normY, x: p.x, y: p.y };
            }
        }
        const proj = projectToShapeBoundary(node, worldX, worldY);
        return { mode: 'custom', normX: proj.normX, normY: proj.normY, x: proj.x, y: proj.y };
    }

    findTopmostNodeAt(worldX, worldY) {
        const scopeNodes = this.store.getScopeNodes();
        const hits = scopeNodes.filter(n => {
            if (n.nodeType === 'sticky' && !this.store.showStickyNotes) return false;
            const b = getEffectiveBox(n);
            return worldX >= b.x && worldX <= b.x + b.w && worldY >= b.y && worldY <= b.y + b.h;
        });
        if (hits.length === 0) return null;
        hits.sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
        return hits[0];
    }

    createNodeAt(tool, worldX, worldY, ctrlKey = false) {
        const box = this.getPlacementBox(tool, worldX, worldY, ctrlKey);
        const isContainer = tool === 'container';
        const isImg = tool === 'image';
        const isSticky = tool === 'sticky';

        const newNode = {
            id: createUuid(),
            parentNodeId: this.store.currentScopeParentId || null,
            nodeType: isSticky ? 'sticky' : (isContainer ? 'container' : (isImg ? 'image' : 'node')),
            shape: isSticky ? 'rect' : 'rounded',
            title: isSticky
                ? t('node.defaultStickyTitle')
                : (isContainer
                    ? t('node.defaultContainerTitle')
                    : (isImg ? t('node.defaultImageTitle') : t('node.defaultTitle'))),
            content: '',
            imageSourceType: 'none',
            imageFileName: null,
            imageExternalUrl: null,
            imageFit: 'contain',
            posX: box.x,
            posY: box.y,
            width: box.w,
            height: box.h,
            zIndex: this.store.getNextZIndex(),
            fillColor: isSticky ? '#fef08a' : (this.getThemeVar('--node-default-fill') || '#1e293b'),
            textColor: isSticky ? '#422006' : (this.getThemeVar('--node-default-text') || '#f1f5f9'),
            borderColor: isSticky ? '#eab308' : (this.getThemeVar('--node-default-border') || '#38bdf8'),
            borderWidth: isSticky ? 1.5 : 2,
            borderStyle: 'solid',
            borderRadius: isSticky ? 4 : 8,
            fontSize: 14,
            isCollapsed: isContainer ? true : false,
            collapsedWidth: null,
            collapsedHeight: null,
            innerViewX: 0,
            innerViewY: 0,
            innerViewZoom: 1.0,
            showChildBadge: true,
            isChecked: false
        };

        if (isSticky && !this.store.showStickyNotes) {
            this.store.showStickyNotes = true;
        }

        this.store.mutate(diag => { diag.nodes.push(newNode); });
        this.store.selectNode(newNode.id);
        this.ghostCursor = null;
        this.store.setTool('select');
        if (isImg) {
            this.callbacks.openNodeModal?.(newNode.id, { focusImage: true });
        }
        return newNode;
    }

    onDoubleClick(e) {
        if (Date.now() - this._lastTouchDoubleTapAt < 450) return;
        const d = this.store.diagram;
        if (!d) return;

        if (this._viewClickTimer) {
            clearTimeout(this._viewClickTimer);
            this._viewClickTimer = null;
        }

        // 1. Double-click waypoint handle -> delete waypoint (Edit mode)
        const wpEl = e.target.closest('[data-waypoint-index]');
        if (wpEl && this.store.isEditMode() && this.store.selectedEdgeId) {
            e.stopPropagation();
            const idx = Number(wpEl.getAttribute('data-waypoint-index'));
            this.deleteEdgeWaypoint(this.store.selectedEdgeId, idx);
            return;
        }

        // 2. Double-click node / container
        const nodeEl = e.target.closest('[data-node-id]');
        if (nodeEl) {
            e.stopPropagation();
            this.handleDoubleActivateNode(nodeEl.getAttribute('data-node-id'));
        }
    }

    handleDoubleActivateNode(nid) {
        const d = this.store.diagram;
        if (!d || !nid) return;
        const node = d.nodes.find(n => n.id === nid);
        if (!node) return;
        if (node.nodeType === 'container') {
            if (this.store.isEditMode()) {
                // Edit mode: double-click/tap enters Focus Edit Mode smoothly
                this.enterScopeAndFitIfNeeded(node.id, { animate: true });
            } else {
                // View mode & Public Share: collapsed -> expand in-place (no isDirty);
                // expanded -> dive smoothly into container scope!
                if (node.isCollapsed) {
                    this.toggleContainerCollapse(node.id);
                } else {
                    this.enterScopeAndFitIfNeeded(node.id, { animate: true });
                }
            }
            return;
        }
        if (this.store.isEditMode()) {
            this.callbacks.openNodeModal?.(nid);
        } else {
            this.callbacks.openNodeViewer?.(nid);
        }
    }

    cancelLongPress() {
        if (this._shortHoldTimer) {
            clearTimeout(this._shortHoldTimer);
            this._shortHoldTimer = null;
        }
        if (this._longPressTimer) {
            clearTimeout(this._longPressTimer);
            this._longPressTimer = null;
        }
        this._longPressOrigin = null;
        if (this._holdArmedNodeId) {
            this._holdArmedNodeId = null;
            this.renderOverlayLayer();
        }
    }

    scheduleLongPress(e) {
        this.cancelLongPress();
        if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
        // Never trigger hold gestures on explicit interactive handles/buttons
        if (e.target.closest('[data-toggle-check-id], [data-enter-scope-id], [data-collapse-node-id], [data-resize-handle], [data-port-node-id], [data-edge-end], [data-waypoint-index], [data-insert-waypoint-index], [data-ortho-seg-index]')) {
            return;
        }
        const nodeEl = e.target.closest('[data-node-id]');
        const targetNodeId = nodeEl ? nodeEl.getAttribute('data-node-id') : null;
        const origin = {
            pointerId: e.pointerId,
            clientX: e.clientX,
            clientY: e.clientY,
            target: e.target,
            nodeId: targetNodeId
        };
        this._longPressOrigin = origin;

        // Stage 2 cue (250ms on a node in Edit mode): arm Short-Hold multi-select with haptic + visual ring
        if (targetNodeId && this.store.isEditMode() && this.store.tool === 'select') {
            this._shortHoldTimer = setTimeout(() => {
                this._shortHoldTimer = null;
                if (!this._longPressOrigin || this._longPressOrigin.pointerId !== origin.pointerId) return;
                if (this.activePointers.size !== 1 || !this.activePointers.has(origin.pointerId)) return;
                if (this.interaction && (this.interaction.moved || this.interaction.changed || this.interaction.panned || this.interaction.type === 'pinch')) {
                    return;
                }
                if (this.interaction && this.interaction.type === 'dragNode') {
                    this.interaction.shortHoldArmed = true;
                }
                this._holdArmedNodeId = targetNodeId;
                try { navigator.vibrate?.(15); } catch {}
                this.renderOverlayLayer();
            }, SHORT_HOLD_MIN_MS);
        }

        // Stage 3 (>= 650ms still holding): trigger Context Menu (Multi-Select menu if holding a multi-selected node)
        this._longPressTimer = setTimeout(() => {
            this._longPressTimer = null;
            if (!this._longPressOrigin || this._longPressOrigin.pointerId !== origin.pointerId) return;
            if (this.activePointers.size !== 1 || !this.activePointers.has(origin.pointerId)) return;
            if (this.interaction && (this.interaction.moved || this.interaction.changed || this.interaction.panned || this.interaction.type === 'pinch')) {
                return;
            }
            this._longPressFired = true;
            this._longPressOrigin = null;
            this._holdArmedNodeId = null;
            this.abortCurrentInteraction(false);
            try { navigator.vibrate?.(25); } catch {}
            if (targetNodeId && this.store.selectedNodeIds.size > 1 && this.store.isNodeSelected(targetNodeId)) {
                this.callbacks.openMultiContextMenu?.(origin.clientX, origin.clientY);
            } else {
                this.callbacks.openContextMenuAt?.(origin.clientX, origin.clientY, origin.target);
            }
        }, LONG_HOLD_CTX_MS);
    }

    restoreSnapshotSilently(snapshot) {
        if (!snapshot || !this.store.diagram) return;
        Object.assign(this.store.diagram, JSON.parse(JSON.stringify(snapshot)));
        this.store.ensureValidScopeAndSelection();
    }

    abortCurrentInteraction(rerender = true) {
        const inter = this.interaction;
        this.interaction = null;
        this.alignmentGuides = [];
        this.angleHint = null;
        this.diveHint = null;
        this.clearGhostPreview();
        if (this._viewClickTimer) {
            clearTimeout(this._viewClickTimer);
            this._viewClickTimer = null;
        }
        if (inter) {
            if (inter.pointerId != null) {
                this.releasePointer(inter.pointerId);
            }
            if (inter.beforeSnapshot && (inter.moved || inter.changed)) {
                this.restoreSnapshotSilently(inter.beforeSnapshot);
            }
        }
        this.updateCursorClass();
        if (rerender && this.store.diagram) {
            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
        }
    }

    startPinchInteraction() {
        const entries = Array.from(this.activePointers.entries());
        if (entries.length < 2) return;
        const [idA, pA] = entries[0];
        const [idB, pB] = entries[1];
        const rect = this.svg.getBoundingClientRect();
        const vp = this.store.getCurrentViewport();
        const midX = (pA.x + pB.x) / 2 - rect.left;
        const midY = (pA.y + pB.y) / 2 - rect.top;
        const startDist = Math.max(10, Math.hypot(pB.x - pA.x, pB.y - pA.y));
        const startZoom = vp.zoom || 1;
        this.interaction = {
            type: 'pinch',
            pointerIds: [idA, idB],
            startDist,
            startZoom,
            worldMidX: (midX - vp.x) / startZoom,
            worldMidY: (midY - vp.y) / startZoom
        };
        // Avoid HTML overlay layout thrashing while actively pinching
        this.closeQuickEditPopover();
        this.htmlOverlay.replaceChildren();
        this.updateCursorClass();
    }

    resetAllPointers() {
        this.cancelLongPress();
        for (const pid of this.activePointers.keys()) {
            this.releasePointer(pid);
        }
        this.activePointers.clear();
        if (this.interaction) {
            this.abortCurrentInteraction(true);
        }
    }

    enterScopeAndFitIfNeeded(containerId, { animate = true } = {}) {
        const d = this.store.diagram;
        const container = d?.nodes.find(n => n.id === containerId && n.nodeType === 'container');
        if (!container) return;

        if (this._viewClickTimer) {
            clearTimeout(this._viewClickTimer);
            this._viewClickTimer = null;
        }
        this.clearGhostPreview();
        this.alignmentGuides = [];
        this.angleHint = null;

        const finishEnter = () => {
            this.store.enterContainerScope(containerId);
            // Auto-fit on first entry when inner viewport is still default (0,0,1)
            if ((container.innerViewX || 0) === 0 && (container.innerViewY || 0) === 0 && (container.innerViewZoom || 1) === 1) {
                this.fitView();
            }
        };

        // Smooth zoom-in transition when entering a container visible in the current scope
        const isDirectChildOfCurrentScope = (container.parentNodeId || null) === (this.store.currentScopeParentId || null);
        if (animate && isDirectChildOfCurrentScope && !this.prefersReducedMotion()) {
            const rect = this.svg.getBoundingClientRect();
            const currVp = { ...this.store.getCurrentViewport() };
            const b = getEffectiveBox(container);
            const targetZoom = Math.max(currVp.zoom * 1.25, Math.min(5.0, Math.min((rect.width * 0.82) / b.w, (rect.height * 0.82) / b.h)));
            const targetVp = {
                x: rect.width / 2 - (b.x + b.w / 2) * targetZoom,
                y: rect.height / 2 - (b.y + b.h / 2) * targetZoom,
                zoom: targetZoom
            };
            this.htmlOverlay.replaceChildren();
            this.animateVisualTransform(currVp, targetVp, 210, finishEnter);
            return;
        }

        finishEnter();
    }

    exitScopeAnimated() {
        const d = this.store.diagram;
        if (!d || !this.store.currentScopeParentId) return;
        const exitedId = this.store.currentScopeParentId;
        this.clearGhostPreview();
        this.alignmentGuides = [];
        this.angleHint = null;

        this.store.exitToParentScope();

        if (!this.prefersReducedMotion()) {
            const exited = d.nodes.find(n => n.id === exitedId);
            if (exited && (exited.parentNodeId || null) === (this.store.currentScopeParentId || null)) {
                const rect = this.svg.getBoundingClientRect();
                const targetVp = { ...this.store.getCurrentViewport() };
                const b = getEffectiveBox(exited);
                const startZoom = Math.min(5.0, Math.max(targetVp.zoom * 1.3, Math.min((rect.width * 0.72) / b.w, (rect.height * 0.72) / b.h)));
                const startVp = {
                    x: rect.width / 2 - (b.x + b.w / 2) * startZoom,
                    y: rect.height / 2 - (b.y + b.h / 2) * startZoom,
                    zoom: startZoom
                };
                this.animateVisualTransform(startVp, targetVp, 190, () => {
                    this.updateViewportTransform();
                    this.renderHtmlOverlay();
                });
            }
        }
    }

    onPointerDown(e) {
        const d = this.store.diagram;
        if (!d) return;

        // Ignore mouse right-click / non-primary buttons (middle button = 1 allowed for pan)
        if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) {
            return;
        }

        this.callbacks.onCanvasPointerDown?.();
        this.closeQuickEditPopover();
        this._longPressFired = false;

        // Track active pointers for unified single/multi-touch gesture handling
        this.activePointers.set(e.pointerId, {
            x: e.clientX,
            y: e.clientY,
            pointerType: e.pointerType || 'mouse'
        });

        // 2+ active pointers -> immediately abort any in-flight node/edge drag & enter Pinch-to-Zoom!
        if (this.activePointers.size >= 2) {
            e.preventDefault();
            this.cancelLongPress();
            this._lastTap = null;
            this.capturePointer(e.pointerId);
            if (this.interaction?.type !== 'pinch') {
                this.abortCurrentInteraction(true);
            }
            this.startPinchInteraction();
            return;
        }

        const world = this.screenToWorld(e.clientX, e.clientY);
        const vp = this.store.getCurrentViewport();

        // Middle mouse, Spacebar, or Pan tool -> Pan
        if (e.button === 1 || this.spaceHeld || this.store.tool === 'pan') {
            e.preventDefault();
            this.capturePointer(e.pointerId);
            this.interaction = {
                type: 'pan',
                pointerId: e.pointerId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                startVx: vp.x,
                startVy: vp.y
            };
            this.updateCursorClass();
            return;
        }

        if (e.button !== 0) return;

        // Bottom-right TODO checkbox click (never triggers drag, resize, edge draw, or viewer modal)
        const checkBtn = e.target.closest('[data-toggle-check-id]');
        if (checkBtn) {
            e.stopPropagation();
            e.preventDefault();
            this.activePointers.delete(e.pointerId);
            if (this.store.isEditMode()) {
                this.toggleNodeChecked(checkBtn.getAttribute('data-toggle-check-id'));
            }
            return;
        }

        // Enter-scope icon click on container header (works in Edit & View mode)
        const enterBtn = e.target.closest('[data-enter-scope-id]');
        if (enterBtn) {
            e.stopPropagation();
            this.activePointers.delete(e.pointerId);
            this.enterScopeAndFitIfNeeded(enterBtn.getAttribute('data-enter-scope-id'));
            return;
        }

        // Collapse / Expand internal preview toggle click (works in Edit & View mode)
        const collapseBtn = e.target.closest('[data-collapse-node-id]');
        if (collapseBtn) {
            e.stopPropagation();
            this.activePointers.delete(e.pointerId);
            this.toggleContainerCollapse(collapseBtn.getAttribute('data-collapse-node-id'));
            return;
        }

        // Schedule long-press context menu for touch / pen pointers
        this.scheduleLongPress(e);

        // View Mode interactions: defer modal open until pointerup so mobile pan/pinch starting on a node works smoothly!
        if (!this.store.isEditMode()) {
            this.capturePointer(e.pointerId);
            const nodeEl = e.target.closest('[data-node-id]');
            if (nodeEl) {
                const nid = nodeEl.getAttribute('data-node-id');
                this.interaction = {
                    type: 'viewTap',
                    pointerId: e.pointerId,
                    pointerType: e.pointerType || 'mouse',
                    nodeId: nid,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    startVx: vp.x,
                    startVy: vp.y,
                    panned: false
                };
                return;
            }
            if (this._viewClickTimer) {
                clearTimeout(this._viewClickTimer);
                this._viewClickTimer = null;
            }
            this.store.clearSelection();
            this.interaction = {
                type: 'pan',
                pointerId: e.pointerId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                startVx: vp.x,
                startVy: vp.y
            };
            this.updateCursorClass();
            return;
        }

        // --- EDIT MODE ---
        // 0. Orthogonal Edge Segment Direct Drag (drag horizontal edges vertically, vertical edges horizontally)
        const orthoSegEl = e.target.closest('[data-ortho-seg-index]');
        if (orthoSegEl && this.store.selectedEdgeId) {
            e.stopPropagation();
            const edge = d.edges.find(ed => ed.id === this.store.selectedEdgeId);
            const geom = this.edgeGeomCache.get(this.store.selectedEdgeId);
            if (!edge || !geom || edge.curveType !== 'orthogonal') return;
            const segIndex = Number(orthoSegEl.getAttribute('data-ortho-seg-index'));
            const basePoints = materializeOrthogonalPoints(geom);
            if (segIndex < 0 || segIndex >= basePoints.length - 1) return;
            const a = basePoints[segIndex];
            const b = basePoints[segIndex + 1];
            const orientation = Math.abs(a.y - b.y) <= Math.abs(a.x - b.x) ? 'h' : 'v';
            this.capturePointer(e.pointerId);
            this.interaction = {
                type: 'dragOrthoSegment',
                edgeId: edge.id,
                segIndex,
                orientation,
                basePoints,
                pointerId: e.pointerId,
                beforeSnapshot: this.store.captureSnapshotForUndo(),
                changed: false
            };
            return;
        }

        // 1. Existing Waypoint Handle drag
        const wpEl = e.target.closest('[data-waypoint-index]');
        if (wpEl && this.store.selectedEdgeId) {
            e.stopPropagation();
            const idx = Number(wpEl.getAttribute('data-waypoint-index'));
            this.capturePointer(e.pointerId);
            this.interaction = {
                type: 'dragWaypoint',
                edgeId: this.store.selectedEdgeId,
                waypointIndex: idx,
                pointerId: e.pointerId,
                pointerType: e.pointerType || 'mouse',
                startClientX: e.clientX,
                startClientY: e.clientY,
                beforeSnapshot: this.store.captureSnapshotForUndo(),
                changed: false
            };
            return;
        }

        // 2. Ghost '+' Insert Waypoint Handle -> insert immediately & drag!
        const insertWpEl = e.target.closest('[data-insert-waypoint-index]');
        if (insertWpEl && this.store.selectedEdgeId) {
            e.stopPropagation();
            const insertIdx = Number(insertWpEl.getAttribute('data-insert-waypoint-index'));
            const edge = d.edges.find(ed => ed.id === this.store.selectedEdgeId);
            if (!edge) return;
            const beforeSnap = this.store.captureSnapshotForUndo();
            const wps = parseWaypoints(edge);
            const sx = snapValue(world.x, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
            const sy = snapValue(world.y, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
            wps.splice(insertIdx, 0, { x: sx, y: sy });
            edge.waypointsJson = serializeWaypoints(wps);
            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            this.capturePointer(e.pointerId);
            this.interaction = {
                type: 'dragWaypoint',
                edgeId: edge.id,
                waypointIndex: insertIdx,
                pointerId: e.pointerId,
                pointerType: e.pointerType || 'mouse',
                startClientX: e.clientX,
                startClientY: e.clientY,
                beforeSnapshot: beforeSnap,
                changed: true
            };
            return;
        }

        // 3. Edge Label drag (reposition LabelPositionT along curve!)
        const edgeLabelEl = e.target.closest('[data-edge-label-id]');
        if (edgeLabelEl) {
            const eid = edgeLabelEl.getAttribute('data-edge-label-id');
            if (this.store.selectedEdgeId === eid) {
                e.stopPropagation();
                this.capturePointer(e.pointerId);
                this.interaction = {
                    type: 'dragEdgeLabel',
                    edgeId: eid,
                    pointerId: e.pointerId,
                    beforeSnapshot: this.store.captureSnapshotForUndo(),
                    changed: false
                };
                return;
            }
        }

        // 4. Resize Handle click
        const resizeEl = e.target.closest('[data-resize-handle]');
        if (resizeEl && this.store.selectedNodeId) {
            e.stopPropagation();
            const handle = resizeEl.getAttribute('data-resize-handle');
            const node = d.nodes.find(n => n.id === this.store.selectedNodeId);
            if (!node) return;
            this.capturePointer(e.pointerId);
            this.interaction = {
                type: 'resize',
                nodeId: node.id,
                handle,
                pointerId: e.pointerId,
                startWorldX: world.x,
                startWorldY: world.y,
                origX: node.posX,
                origY: node.posY,
                origW: node.width,
                origH: node.height,
                beforeSnapshot: this.store.captureSnapshotForUndo(),
                changed: false
            };
            return;
        }

        // 5. Edge Endpoint Drag Handle (re-attach perimeter OR re-target to another same-scope node!)
        const edgeEndEl = e.target.closest('[data-edge-end]');
        if (edgeEndEl && this.store.selectedEdgeId) {
            e.stopPropagation();
            const end = edgeEndEl.getAttribute('data-edge-end');
            const edge = d.edges.find(ed => ed.id === this.store.selectedEdgeId);
            if (!edge) return;
            this.capturePointer(e.pointerId);
            this.interaction = {
                type: 'dragEdgeEnd',
                edgeId: edge.id,
                end,
                pointerId: e.pointerId,
                beforeSnapshot: this.store.captureSnapshotForUndo(),
                changed: false
            };
            return;
        }

        // 6. Port Handle click -> start drawing edge
        const portEl = e.target.closest('[data-port-node-id]');
        if (portEl) {
            e.stopPropagation();
            const srcId = portEl.getAttribute('data-port-node-id');
            const mode = portEl.getAttribute('data-port-mode');
            const srcNode = d.nodes.find(n => n.id === srcId);
            if (!srcNode || srcNode.nodeType === 'sticky') return;
            const ports = getDefaultPorts(srcNode);
            const port = ports.find(p => p.mode === mode) || ports[1];
            this.capturePointer(e.pointerId);
            this.interaction = {
                type: 'drawEdge',
                pointerId: e.pointerId,
                sourceNodeId: srcId,
                sourceAnchor: { mode: port.mode, normX: port.normX, normY: port.normY, x: port.x, y: port.y },
                currX: world.x,
                currY: world.y,
                hoverTargetId: null,
                hoverTargetAnchor: null,
                forbidden: false
            };
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        // 7. Add Node / Container / Image / Sticky tool -> place at exact Ghost Preview box!
        if (this.store.tool === 'node' || this.store.tool === 'container' || this.store.tool === 'image' || this.store.tool === 'sticky') {
            this.cancelLongPress();
            this.activePointers.delete(e.pointerId);
            this.createNodeAt(this.store.tool, world.x, world.y, e.ctrlKey);
            return;
        }

        // 8. Edge Tool (or pendingEdgeSource)
        if (this.store.tool === 'edge' || this.pendingEdgeSource) {
            this.cancelLongPress();
            const hitNode = this.findTopmostNodeAt(world.x, world.y);
            if (hitNode && hitNode.nodeType === 'sticky') {
                this.activePointers.delete(e.pointerId);
                showToast(t('sticky.cannotConnect'), 'warning');
                return;
            }
            if (this.pendingEdgeSource && hitNode) {
                const srcNode = d.nodes.find(n => n.id === this.pendingEdgeSource);
                if (srcNode) {
                    const targetAnchor = this.resolvePerimeterAnchor(hitNode, world.x, world.y);
                    const srcAnchor = this.resolvePerimeterAnchor(srcNode, targetAnchor.x, targetAnchor.y);
                    this.tryCreateEdge(srcNode, hitNode, srcAnchor, targetAnchor);
                }
                this.pendingEdgeSource = null;
                this.activePointers.delete(e.pointerId);
                this.store.setTool('select');
                this.renderOverlayLayer();
                this.renderHtmlOverlay();
                return;
            }
            if (hitNode) {
                const srcAnchor = this.resolvePerimeterAnchor(hitNode, world.x, world.y);
                this.capturePointer(e.pointerId);
                this.interaction = {
                    type: 'drawEdge',
                    pointerId: e.pointerId,
                    sourceNodeId: hitNode.id,
                    sourceAnchor: srcAnchor,
                    currX: world.x,
                    currY: world.y,
                    hoverTargetId: null,
                    hoverTargetAnchor: null,
                    forbidden: false
                };
                this.renderOverlayLayer();
                this.renderHtmlOverlay();
            } else {
                this.pendingEdgeSource = null;
                this.activePointers.delete(e.pointerId);
                this.store.setTool('select');
                this.renderOverlayLayer();
                this.renderHtmlOverlay();
            }
            return;
        }

        // 9. Select Tool: Edge click?
        const edgeEl = e.target.closest('[data-edge-id]');
        if (edgeEl) {
            e.stopPropagation();
            const edgeId = edgeEl.getAttribute('data-edge-id');
            this.store.selectEdge(edgeId);
            return;
        }

        // 10. Select Tool: Node click & drag (single or collective multi-selection; 3-stage touch hold on mobile)
        const nodeEl = e.target.closest('[data-node-id]');
        if (nodeEl) {
            e.stopPropagation();
            const nid = nodeEl.getAttribute('data-node-id');
            const node = d.nodes.find(n => n.id === nid);
            if (!node) return;
            const pType = e.pointerType || 'mouse';

            if (pType === 'mouse') {
                if (e.shiftKey) {
                    this.store.toggleNodeSelection(nid);
                    return;
                }
                const alreadyInMulti = this.store.selectedNodeIds.size > 1 && this.store.isNodeSelected(nid);
                if (!alreadyInMulti) {
                    this.store.selectNode(nid);
                }
                this.capturePointer(e.pointerId);
                const dragIds = alreadyInMulti ? this.store.getSelectedNodeIds() : [nid];
                this.interaction = this.buildDragNodeInteraction(nid, dragIds, e, world, {
                    collapseToSingleOnClick: alreadyInMulti
                });
                return;
            }

            // Touch / Pen: defer selection mutation until drag start (>9px) or pointerup (Tap vs Short Hold vs Long Hold)
            this.capturePointer(e.pointerId);
            const inMulti = this.store.selectedNodeIds.size > 1 && this.store.isNodeSelected(nid);
            const dragIds = inMulti ? this.store.getSelectedNodeIds() : [nid];
            this.interaction = this.buildDragNodeInteraction(nid, dragIds, e, world, {
                downAt: performance.now(),
                shortHoldArmed: false,
                wasInMulti: inMulti
            });
            return;
        }

        // 11. Empty canvas click:
        // - Desktop mouse (Edit + Select tool): Left-drag Marquee Box Select (Space / Middle mouse / Pan tool still pans!)
        // - Touch / Pen: 1-finger Pan (tap clears selection & exits multi-select mode)
        if ((e.pointerType || 'mouse') === 'mouse') {
            this.capturePointer(e.pointerId);
            const baseSelected = e.shiftKey ? new Set(this.store.selectedNodeIds) : new Set();
            if (!e.shiftKey) {
                this.store.clearSelection();
            }
            this.interaction = {
                type: 'marquee',
                pointerId: e.pointerId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                startWorldX: world.x,
                startWorldY: world.y,
                currWorldX: world.x,
                currWorldY: world.y,
                shiftKey: Boolean(e.shiftKey),
                baseSelected,
                dragged: false
            };
            return;
        }

        this.capturePointer(e.pointerId);
        this.interaction = {
            type: 'pan',
            pointerId: e.pointerId,
            pointerType: e.pointerType || 'touch',
            startClientX: e.clientX,
            startClientY: e.clientY,
            startVx: vp.x,
            startVy: vp.y,
            panned: false
        };
        this.updateCursorClass();
    }

    filterTopLevelNodeIds(nodeIds) {
        const d = this.store.diagram;
        if (!d) return [];
        const idSet = new Set(nodeIds);
        const result = [];
        for (const id of idSet) {
            const ancestors = getAncestorIds(d.nodes, id);
            let hasSelectedAncestor = false;
            for (const aid of ancestors) {
                if (idSet.has(aid)) {
                    hasSelectedAncestor = true;
                    break;
                }
            }
            if (!hasSelectedAncestor) result.push(id);
        }
        return result;
    }

    buildDragNodeInteraction(primaryNodeId, selectedIds, e, world, extra = {}) {
        const d = this.store.diagram;
        const topIds = this.filterTopLevelNodeIds(selectedIds);
        const topIdSet = new Set(topIds);
        const nodeOrig = new Map();
        for (const id of topIds) {
            const n = d.nodes.find(x => x.id === id);
            if (n) nodeOrig.set(id, { x: n.posX, y: n.posY });
        }
        const edgeOrig = new Map();
        if (topIds.length > 1) {
            for (const ed of d.edges) {
                if (topIdSet.has(ed.sourceNodeId) && topIdSet.has(ed.targetNodeId) && ed.waypointsJson) {
                    const wps = parseWaypoints(ed);
                    if (wps.length > 0) {
                        edgeOrig.set(ed.id, wps.map(p => ({ x: p.x, y: p.y })));
                    }
                }
            }
        }
        const primary = d.nodes.find(x => x.id === primaryNodeId);
        return {
            type: 'dragNode',
            nodeId: primaryNodeId,
            dragIds: topIds,
            nodeOrig,
            edgeOrig,
            pointerId: e.pointerId,
            pointerType: e.pointerType || 'mouse',
            startClientX: e.clientX,
            startClientY: e.clientY,
            startWorldX: world.x,
            startWorldY: world.y,
            origX: primary ? primary.posX : 0,
            origY: primary ? primary.posY : 0,
            beforeSnapshot: this.store.captureSnapshotForUndo(),
            moved: false,
            ...extra
        };
    }

    onPointerMove(e) {
        const d = this.store.diagram;
        if (!d) return;

        if (this.activePointers.has(e.pointerId)) {
            const prev = this.activePointers.get(e.pointerId);
            prev.x = e.clientX;
            prev.y = e.clientY;
        }

        if (this._longPressOrigin && this._longPressOrigin.pointerId === e.pointerId) {
            if (Math.hypot(e.clientX - this._longPressOrigin.clientX, e.clientY - this._longPressOrigin.clientY) > LONG_PRESS_MOVE_LIMIT) {
                this.cancelLongPress();
            }
        }

        const ptrWorld = this.screenToWorld(e.clientX, e.clientY);
        this.lastPointerWorld = ptrWorld;

        if (!this.interaction) {
            // Ghost Preview for node / container / image / sticky placement tools (mouse/pen hover only)
            if (e.pointerType !== 'touch' && this.store.isEditMode() && (this.store.tool === 'node' || this.store.tool === 'container' || this.store.tool === 'image' || this.store.tool === 'sticky')) {
                const rect = this.svg.getBoundingClientRect();
                const inside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
                if (inside && !this.callbacks.isContextMenuOpen?.()) {
                    this.ghostCursor = { worldX: ptrWorld.x, worldY: ptrWorld.y, ctrlKey: e.ctrlKey };
                } else {
                    this.ghostCursor = null;
                }
                this.renderOverlayLayer();
                return;
            }

            if (e.pointerType !== 'touch' && this.store.isEditMode() && (this.store.tool === 'edge' || this.pendingEdgeSource)) {
                const hit = this.findTopmostNodeAt(ptrWorld.x, ptrWorld.y);
                this.hoverPortHint = (hit && hit.nodeType !== 'sticky')
                    ? { ...this.resolvePerimeterAnchor(hit, ptrWorld.x, ptrWorld.y), nodeId: hit.id }
                    : null;
                this.renderOverlayLayer();
                if (this.store.selectedNodeId) {
                    this.renderHtmlOverlay();
                }
            }
            return;
        }

        const inter = this.interaction;

        // Multi-touch Pinch-to-Zoom & 2-Finger Pan centered strictly at 2-finger midpoint
        if (inter.type === 'pinch') {
            const pA = this.activePointers.get(inter.pointerIds[0]);
            const pB = this.activePointers.get(inter.pointerIds[1]);
            if (!pA || !pB) return;
            const rect = this.svg.getBoundingClientRect();
            const midX = (pA.x + pB.x) / 2 - rect.left;
            const midY = (pA.y + pB.y) / 2 - rect.top;
            const currDist = Math.max(10, Math.hypot(pB.x - pA.x, pB.y - pA.y));
            const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, inter.startZoom * (currDist / inter.startDist)));
            const newVx = midX - inter.worldMidX * newZoom;
            const newVy = midY - inter.worldMidY * newZoom;
            this.store.setCurrentViewport(newVx, newVy, newZoom);
            this.updateViewportTransform();
            this.callbacks.onZoomChanged?.(newZoom);
            return;
        }

        // Ignore stray move events from unrelated pointers
        if (inter.pointerId != null && e.pointerId !== inter.pointerId) {
            return;
        }

        if (inter.type === 'viewTap') {
            const moveDist = Math.hypot(e.clientX - inter.startClientX, e.clientY - inter.startClientY);
            if (!inter.panned && moveDist < 8) return;
            inter.panned = true;
            this.cancelLongPress();
            const vp = this.store.getCurrentViewport();
            this.store.setCurrentViewport(
                inter.startVx + (e.clientX - inter.startClientX),
                inter.startVy + (e.clientY - inter.startClientY),
                vp.zoom
            );
            this.updateViewportTransform();
            return;
        }

        if (inter.type === 'pan') {
            this.closeQuickEditPopover();
            if (!inter.panned && Math.hypot(e.clientX - inter.startClientX, e.clientY - inter.startClientY) >= 6) {
                inter.panned = true;
                this.cancelLongPress();
            }
            const vp = this.store.getCurrentViewport();
            this.store.setCurrentViewport(
                inter.startVx + (e.clientX - inter.startClientX),
                inter.startVy + (e.clientY - inter.startClientY),
                vp.zoom
            );
            this.updateViewportTransform();
            this.renderHtmlOverlay();
            return;
        }

        const world = this.screenToWorld(e.clientX, e.clientY);

        if (inter.type === 'marquee') {
            const screenMove = Math.hypot(e.clientX - inter.startClientX, e.clientY - inter.startClientY);
            if (!inter.dragged && screenMove < 4) return;
            inter.dragged = true;
            inter.currWorldX = world.x;
            inter.currWorldY = world.y;

            const rx = Math.min(inter.startWorldX, inter.currWorldX);
            const ry = Math.min(inter.startWorldY, inter.currWorldY);
            const rw = Math.abs(inter.currWorldX - inter.startWorldX);
            const rh = Math.abs(inter.currWorldY - inter.startWorldY);

            const hitIds = new Set(inter.baseSelected);
            for (const n of this.store.getScopeNodes()) {
                if (n.nodeType === 'sticky' && !this.store.showStickyNotes) continue;
                const b = getEffectiveBox(n);
                const overlaps = !(b.x + b.w < rx || b.x > rx + rw || b.y + b.h < ry || b.y > ry + rh);
                if (overlaps) hitIds.add(n.id);
            }
            this.store.selectNodes(Array.from(hitIds));
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        if (inter.type === 'dragNode') {
            const screenMove = Math.hypot(e.clientX - inter.startClientX, e.clientY - inter.startClientY);
            const rawDx = world.x - inter.startWorldX;
            const rawDy = world.y - inter.startWorldY;
            const thresholdPx = inter.pointerType === 'touch' ? LONG_PRESS_MOVE_LIMIT : 3;
            if (!inter.moved && screenMove < thresholdPx) return;
            if (!inter.moved) {
                inter.moved = true;
                this.cancelLongPress();
                // On touch drag start, if dragging a single unselected node outside multi-select, select it cleanly
                if (inter.pointerType !== 'mouse' && !inter.wasInMulti && !this.store.isNodeSelected(inter.nodeId)) {
                    this.store.selectNode(inter.nodeId);
                }
            }

            const snappedPrimaryX = snapValue(inter.origX + rawDx, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
            const snappedPrimaryY = snapValue(inter.origY + rawDy, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
            const deltaX = snappedPrimaryX - inter.origX;
            const deltaY = snappedPrimaryY - inter.origY;

            for (const [id, orig] of inter.nodeOrig.entries()) {
                const target = d.nodes.find(n => n.id === id);
                if (target) {
                    target.posX = orig.x + deltaX;
                    target.posY = orig.y + deltaY;
                }
            }
            if (inter.edgeOrig && inter.edgeOrig.size > 0) {
                for (const [eid, origWps] of inter.edgeOrig.entries()) {
                    const edge = d.edges.find(ed => ed.id === eid);
                    if (edge) {
                        edge.waypointsJson = serializeWaypoints(origWps.map(p => ({ x: p.x + deltaX, y: p.y + deltaY })));
                    }
                }
            }

            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        if (inter.type === 'resize') {
            const node = d.nodes.find(n => n.id === inter.nodeId);
            if (!node) return;
            const minW = 60;
            const minH = 40;
            const dx = world.x - inter.startWorldX;
            const dy = world.y - inter.startWorldY;

            let x = inter.origX;
            let y = inter.origY;
            let w = inter.origW;
            let h = inter.origH;

            const hdl = inter.handle;
            if (hdl.includes('e')) {
                const right = snapValue(inter.origX + inter.origW + dx, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
                w = Math.max(minW, right - x);
            }
            if (hdl.includes('s')) {
                const bottom = snapValue(inter.origY + inter.origH + dy, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
                h = Math.max(minH, bottom - y);
            }
            if (hdl.includes('w')) {
                const left = snapValue(inter.origX + dx, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
                const maxLeft = inter.origX + inter.origW - minW;
                x = Math.min(left, maxLeft);
                w = inter.origX + inter.origW - x;
            }
            if (hdl.includes('n')) {
                const top = snapValue(inter.origY + dy, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
                const maxTop = inter.origY + inter.origH - minH;
                y = Math.min(top, maxTop);
                h = inter.origY + inter.origH - y;
            }

            node.posX = x;
            node.posY = y;
            node.width = w;
            node.height = h;
            inter.changed = true;

            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        if (inter.type === 'dragOrthoSegment') {
            const edge = d.edges.find(ed => ed.id === inter.edgeId);
            if (!edge) return;
            const vp = this.store.getCurrentViewport();
            const rawCoord = inter.orientation === 'h' ? world.y : world.x;
            let targetCoord = rawCoord;
            this.angleHint = null;

            if (!e.ctrlKey) {
                // Collect reference points excluding the two endpoints of the segment currently moving
                // (keep startPoint & endPoint so dragging first/last segment back to anchor aligns cleanly)
                const refPoints = [];
                inter.basePoints.forEach((pt, idx) => {
                    if (idx === 0 || idx === inter.basePoints.length - 1 || (idx !== inter.segIndex && idx !== inter.segIndex + 1)) {
                        refPoints.push(pt);
                    }
                });
                const threshold = 10 / (vp.zoom || 1);
                const snapRes = snapOrthogonalAxis(world, refPoints, threshold);
                if (inter.orientation === 'h') {
                    if (snapRes.snappedY) {
                        targetCoord = snapRes.y;
                        this.alignmentGuides = snapRes.guides.filter(g => g.orientation === 'h');
                    } else {
                        targetCoord = snapValue(world.y, d.gridSize, d.gridSnapEnabled, false);
                        this.alignmentGuides = [];
                    }
                } else {
                    if (snapRes.snappedX) {
                        targetCoord = snapRes.x;
                        this.alignmentGuides = snapRes.guides.filter(g => g.orientation === 'v');
                    } else {
                        targetCoord = snapValue(world.x, d.gridSize, d.gridSnapEnabled, false);
                        this.alignmentGuides = [];
                    }
                }
            } else {
                // Ctrl disables BOTH grid snap and magnetic axis alignment
                this.alignmentGuides = [];
                targetCoord = rawCoord;
            }

            const nextWps = applyOrthogonalSegmentDrag(inter.basePoints, inter.segIndex, targetCoord);
            edge.waypointsJson = serializeWaypoints(nextWps);
            inter.changed = true;
            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        if (inter.type === 'dragWaypoint') {
            const edge = d.edges.find(ed => ed.id === inter.edgeId);
            if (!edge) return;
            const wps = parseWaypoints(edge);
            if (inter.waypointIndex < 0 || inter.waypointIndex >= wps.length) return;
            const geom = this.edgeGeomCache.get(edge.id);
            const vp = this.store.getCurrentViewport();

            let nx = world.x;
            let ny = world.y;

            if (edge.curveType === 'orthogonal') {
                this.angleHint = null;
                if (!e.ctrlKey && geom) {
                    const refPoints = [geom.startPoint, geom.endPoint];
                    if (inter.waypointIndex > 0) refPoints.push(wps[inter.waypointIndex - 1]);
                    if (inter.waypointIndex < wps.length - 1) refPoints.push(wps[inter.waypointIndex + 1]);
                    const threshold = 10 / (vp.zoom || 1);
                    const snapRes = snapOrthogonalAxis(world, refPoints, threshold);
                    nx = snapRes.snappedX ? snapRes.x : snapValue(world.x, d.gridSize, d.gridSnapEnabled, false);
                    ny = snapRes.snappedY ? snapRes.y : snapValue(world.y, d.gridSize, d.gridSnapEnabled, false);
                    this.alignmentGuides = snapRes.guides;
                } else {
                    // Holding Ctrl disables BOTH grid snap and magnetic collinear snap
                    this.alignmentGuides = [];
                    nx = world.x;
                    ny = world.y;
                }
            } else {
                this.alignmentGuides = [];
                if (e.shiftKey && geom) {
                    // Shift 45-degree lock: do NOT separately grid-snap X & Y so exact 45° slope is preserved!
                    const origin = inter.waypointIndex > 0 ? wps[inter.waypointIndex - 1] : geom.startPoint;
                    const locked = snapAngleTo45Degrees(origin, world);
                    nx = locked.x;
                    ny = locked.y;
                    this.angleHint = { x: locked.x, y: locked.y, deg: locked.angleDeg };
                } else {
                    this.angleHint = null;
                    nx = snapValue(world.x, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
                    ny = snapValue(world.y, d.gridSize, d.gridSnapEnabled, e.ctrlKey);
                }
            }

            wps[inter.waypointIndex] = { x: nx, y: ny };
            edge.waypointsJson = serializeWaypoints(wps);
            inter.changed = true;
            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        if (inter.type === 'dragEdgeLabel') {
            const edge = d.edges.find(ed => ed.id === inter.edgeId);
            const geom = this.edgeGeomCache.get(inter.edgeId);
            if (!edge || !geom?.samples) return;
            edge.labelPositionT = projectPointToSamplesT(geom.samples, world.x, world.y);
            inter.changed = true;
            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        if (inter.type === 'drawEdge') {
            const hit = this.findTopmostNodeAt(world.x, world.y);
            const srcNode = d.nodes.find(n => n.id === inter.sourceNodeId);
            if (hit && srcNode) {
                inter.currX = world.x;
                inter.currY = world.y;
                inter.hoverTargetId = hit.id;
                inter.hoverTargetAnchor = this.resolvePerimeterAnchor(hit, world.x, world.y);
                inter.forbidden = hit.nodeType === 'sticky' || (srcNode.parentNodeId || null) !== (hit.parentNodeId || null);
                this.angleHint = null;
            } else {
                inter.hoverTargetId = null;
                inter.hoverTargetAnchor = null;
                inter.forbidden = false;
                if (e.shiftKey) {
                    const locked = snapAngleTo45Degrees(inter.sourceAnchor, world);
                    inter.currX = locked.x;
                    inter.currY = locked.y;
                    this.angleHint = { x: locked.x, y: locked.y, deg: locked.angleDeg };
                } else {
                    inter.currX = world.x;
                    inter.currY = world.y;
                    this.angleHint = null;
                }
            }
            this.renderOverlayLayer();
            return;
        }

        if (inter.type === 'dragEdgeEnd') {
            const edge = d.edges.find(ed => ed.id === inter.edgeId);
            if (!edge) return;
            const hitNode = this.findTopmostNodeAt(world.x, world.y);
            const currentEndNodeId = inter.end === 'source' ? edge.sourceNodeId : edge.targetNodeId;
            const otherEndNodeId = inter.end === 'source' ? edge.targetNodeId : edge.sourceNodeId;
            const otherNode = d.nodes.find(n => n.id === otherEndNodeId);

            // Allow re-targeting to another non-sticky node in the same scope!
            let targetNode = d.nodes.find(n => n.id === currentEndNodeId);
            if (hitNode && hitNode.nodeType !== 'sticky' && otherNode && (hitNode.parentNodeId || null) === (otherNode.parentNodeId || null)) {
                targetNode = hitNode;
                if (inter.end === 'source') edge.sourceNodeId = hitNode.id;
                else edge.targetNodeId = hitNode.id;
            }

            if (!targetNode) return;
            const anchor = this.resolvePerimeterAnchor(targetNode, world.x, world.y);
            if (inter.end === 'source') {
                edge.sourceAnchorMode = anchor.mode;
                edge.sourceAnchorX = anchor.normX;
                edge.sourceAnchorY = anchor.normY;
            } else {
                edge.targetAnchorMode = anchor.mode;
                edge.targetAnchorX = anchor.normX;
                edge.targetAnchorY = anchor.normY;
            }
            inter.changed = true;
            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
        }
    }

    capturePointer(pointerId) {
        if (pointerId != null && typeof this.svg.setPointerCapture === 'function') {
            try { this.svg.setPointerCapture(pointerId); } catch {}
        }
    }

    releasePointer(pointerId) {
        if (pointerId != null && typeof this.svg.releasePointerCapture === 'function') {
            try { this.svg.releasePointerCapture(pointerId); } catch {}
        }
    }

    onPointerCancel(e) {
        if (this._longPressOrigin?.pointerId === e.pointerId) {
            this.cancelLongPress();
        }
        this.activePointers.delete(e.pointerId);
        this.releasePointer(e.pointerId);

        if (!this.interaction) return;
        if (this.interaction.type === 'pinch') {
            this.handlePinchPointerEnd();
            return;
        }
        if (this.interaction.pointerId != null && e.pointerId !== this.interaction.pointerId) {
            return;
        }
        this.abortCurrentInteraction(true);
    }

    onLostPointerCapture(e) {
        if (!this.activePointers.has(e.pointerId)) return;
        this.onPointerCancel(e);
    }

    handlePinchPointerEnd() {
        if (this.activePointers.size >= 2) {
            this.startPinchInteraction();
            return;
        }
        if (this.activePointers.size === 1) {
            // Smooth transition from 2-finger pinch to 1-finger pan (zero jump, never drags a node)
            const [[remId, remPos]] = this.activePointers.entries();
            const vp = this.store.getCurrentViewport();
            this.interaction = {
                type: 'pan',
                pointerId: remId,
                startClientX: remPos.x,
                startClientY: remPos.y,
                startVx: vp.x,
                startVy: vp.y
            };
            this.renderDiagramLayers();
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            this.updateCursorClass();
            return;
        }
        this.interaction = null;
        this.renderDiagramLayers();
        this.renderOverlayLayer();
        this.renderHtmlOverlay();
        this.updateCursorClass();
    }

    checkTouchDoubleTap(kind, id, clientX, clientY) {
        const now = Date.now();
        const prev = this._lastTap;
        if (prev &&
            prev.kind === kind &&
            prev.id === id &&
            (now - prev.time) <= DOUBLE_TAP_MAX_MS &&
            Math.hypot(clientX - prev.clientX, clientY - prev.clientY) <= DOUBLE_TAP_MAX_DIST) {
            this._lastTap = null;
            this._lastTouchDoubleTapAt = now;
            return true;
        }
        this._lastTap = { kind, id, time: now, clientX, clientY };
        return false;
    }

    onPointerUp(e) {
        if (this._longPressOrigin?.pointerId === e.pointerId) {
            this.cancelLongPress();
        }
        this.activePointers.delete(e.pointerId);
        this.releasePointer(e.pointerId);

        if (this._longPressFired) {
            this._longPressFired = false;
            return;
        }

        if (!this.interaction) return;
        const inter = this.interaction;

        if (inter.type === 'pinch') {
            this.handlePinchPointerEnd();
            return;
        }

        if (inter.pointerId != null && e.pointerId !== inter.pointerId) {
            return;
        }

        const d = this.store.diagram;
        this.interaction = null;
        this.alignmentGuides = [];
        this.angleHint = null;

        if (inter.type === 'pan') {
            this.updateCursorClass();
            if (!inter.panned && inter.pointerType !== 'mouse') {
                // Single tap on empty canvas exits multi-select / clears selection
                this.store.clearSelection();
            }
            return;
        }

        if (inter.type === 'marquee') {
            if (!inter.dragged && !inter.shiftKey) {
                this.store.clearSelection();
            }
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        if (inter.type === 'viewTap') {
            this.updateCursorClass();
            if (inter.panned) return;
            const node = d?.nodes.find(n => n.id === inter.nodeId);
            if (!node) return;
            this.store.selectNode(inter.nodeId);
            if (this._viewClickTimer) {
                clearTimeout(this._viewClickTimer);
                this._viewClickTimer = null;
            }
            if (inter.pointerType !== 'mouse' && this.checkTouchDoubleTap('node', inter.nodeId, e.clientX, e.clientY)) {
                this.handleDoubleActivateNode(inter.nodeId);
                return;
            }
            if (node.nodeType === 'container') {
                this._viewClickTimer = setTimeout(() => {
                    this._viewClickTimer = null;
                    this.callbacks.openNodeViewer?.(inter.nodeId);
                }, 260);
            } else {
                this.callbacks.openNodeViewer?.(inter.nodeId);
            }
            return;
        }

        if (inter.type === 'dragNode') {
            if (inter.moved) {
                this.store.commitDeferredUndo(inter.beforeSnapshot);
            } else if (inter.pointerType !== 'mouse') {
                // Mobile 3-stage touch release:
                // - Short Hold (~250ms–580ms): toggle multi-selection & keep multi-select mode active
                // - Quick Tap (<250ms): double-tap activates node, single tap selects node (exits multi-select)
                const heldMs = inter.downAt ? (performance.now() - inter.downAt) : 0;
                if (inter.shortHoldArmed || (heldMs >= SHORT_HOLD_MIN_MS && heldMs <= SHORT_HOLD_MAX_MS)) {
                    this._lastTap = null;
                    this.store.toggleNodeSelection(inter.nodeId, { enableMobileMultiMode: true });
                } else if (this.checkTouchDoubleTap('node', inter.nodeId, e.clientX, e.clientY)) {
                    this.store.selectNode(inter.nodeId);
                    this.handleDoubleActivateNode(inter.nodeId);
                    return;
                } else {
                    this.store.selectNode(inter.nodeId);
                }
            } else if (inter.collapseToSingleOnClick) {
                // Desktop click without drag inside multi-selection collapses to that single node
                this.store.selectNode(inter.nodeId);
            }
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
            return;
        }

        if (inter.type === 'dragWaypoint' || inter.type === 'dragOrthoSegment') {
            if (inter.changed) {
                const edge = d.edges.find(ed => ed.id === inter.edgeId);
                const geom = this.edgeGeomCache.get(inter.edgeId);
                if (edge && edge.curveType === 'orthogonal' && geom) {
                    const wps = parseWaypoints(edge);
                    const simplified = simplifyOrthogonalWaypoints([geom.startPoint, ...wps, geom.endPoint], 3);
                    edge.waypointsJson = simplified.length > 0 ? serializeWaypoints(simplified) : null;
                    this.renderDiagramLayers();
                    this.renderHtmlOverlay();
                }
                this.store.commitDeferredUndo(inter.beforeSnapshot);
            } else if (inter.type === 'dragWaypoint' && inter.pointerType !== 'mouse' &&
                       this.checkTouchDoubleTap('waypoint', `${inter.edgeId}:${inter.waypointIndex}`, e.clientX, e.clientY)) {
                this.deleteEdgeWaypoint(inter.edgeId, inter.waypointIndex);
                return;
            }
            this.renderOverlayLayer();
            return;
        }

        if (inter.type === 'resize' || inter.type === 'dragEdgeEnd' || inter.type === 'dragEdgeLabel') {
            if (inter.changed) {
                this.store.commitDeferredUndo(inter.beforeSnapshot);
            }
            this.renderOverlayLayer();
            return;
        }

        if (inter.type === 'drawEdge') {
            const srcNode = d.nodes.find(n => n.id === inter.sourceNodeId);
            const tgtNode = inter.hoverTargetId ? d.nodes.find(n => n.id === inter.hoverTargetId) : null;
            if (srcNode && tgtNode) {
                this.tryCreateEdge(srcNode, tgtNode, inter.sourceAnchor, inter.hoverTargetAnchor);
            }
            this.pendingEdgeSource = null;
            if (this.store.tool === 'edge') {
                this.store.setTool('select');
            }
            this.renderOverlayLayer();
            this.renderHtmlOverlay();
        }
    }

    tryCreateEdge(srcNode, tgtNode, srcAnchor, tgtAnchor) {
        if (srcNode.nodeType === 'sticky' || tgtNode.nodeType === 'sticky') {
            showToast(t('sticky.cannotConnect'), 'warning');
            return false;
        }
        if ((srcNode.parentNodeId || null) !== (tgtNode.parentNodeId || null)) {
            showToast(t('edge.crossNestingDenied'), 'error');
            return false;
        }

        const d = this.store.diagram;
        const newEdge = {
            id: createUuid(),
            sourceNodeId: srcNode.id,
            targetNodeId: tgtNode.id,
            sourceAnchorMode: srcAnchor?.mode || 'auto',
            sourceAnchorX: srcAnchor?.normX ?? null,
            sourceAnchorY: srcAnchor?.normY ?? null,
            targetAnchorMode: tgtAnchor?.mode || 'auto',
            targetAnchorX: tgtAnchor?.normX ?? null,
            targetAnchorY: tgtAnchor?.normY ?? null,
            arrowType: d.defaultEdgeArrowType || 'forward',
            curveType: d.defaultEdgeCurve || 'bezier',
            lineStyle: d.defaultEdgeLineStyle || 'solid',
            color: this.getThemeVar('--edge-default-color') || '#94a3b8',
            strokeWidth: 2,
            label: '',
            waypointsJson: null,
            labelPositionT: 0.5
        };

        this.store.mutate(diag => { diag.edges.push(newEdge); });
        this.store.selectEdge(newEdge.id);
        return true;
    }

    deleteEdgeWaypoint(edgeId, waypointIndex) {
        this.store.mutate(diag => {
            const edge = diag.edges.find(e => e.id === edgeId);
            if (!edge) return;
            const wps = parseWaypoints(edge);
            if (waypointIndex >= 0 && waypointIndex < wps.length) {
                wps.splice(waypointIndex, 1);
                edge.waypointsJson = serializeWaypoints(wps);
            }
        });
    }

    insertEdgeWaypointAt(edgeId, insertIndex, worldX, worldY) {
        const d = this.store.diagram;
        if (!d) return;
        const sx = snapValue(worldX, d.gridSize, d.gridSnapEnabled, this.ctrlHeld);
        const sy = snapValue(worldY, d.gridSize, d.gridSnapEnabled, this.ctrlHeld);
        this.store.mutate(diag => {
            const edge = diag.edges.find(e => e.id === edgeId);
            if (!edge) return;
            const wps = parseWaypoints(edge);
            wps.splice(Math.max(0, Math.min(wps.length, insertIndex)), 0, { x: sx, y: sy });
            edge.waypointsJson = serializeWaypoints(wps);
        });
        this.store.selectEdge(edgeId);
    }

    resetEdgeWaypoints(edgeId) {
        this.store.mutate(diag => {
            const edge = diag.edges.find(e => e.id === edgeId);
            if (!edge) return;
            edge.waypointsJson = null;
            edge.labelPositionT = 0.5;
        });
    }

    toggleNodeChecked(nodeId) {
        if (!this.store.isEditMode() || !this.store.diagram) return;
        const exists = this.store.diagram.nodes.some(n => n.id === nodeId);
        if (!exists) return;
        this.store.mutate(diag => {
            const target = diag.nodes.find(n => n.id === nodeId);
            if (target) target.isChecked = !target.isChecked;
        });
    }

    toggleContainerCollapse(nodeId) {
        const d = this.store.diagram;
        if (!d) return;
        const node = d.nodes.find(n => n.id === nodeId);
        if (!node || node.nodeType !== 'container') return;

        if (this.store.isEditMode()) {
            this.store.mutate(diag => {
                const target = diag.nodes.find(n => n.id === nodeId);
                if (target) target.isCollapsed = !target.isCollapsed;
            });
        } else {
            node.isCollapsed = !node.isCollapsed;
            this.render();
            this.callbacks.onViewCollapseToggle?.();
        }
    }

    // =========================================================================
    // FULL SVG RENDERING (Current Scope Only + Scaled Nested SVG Previews)
    // =========================================================================
    render() {
        const d = this.store.diagram;
        if (!d) return;

        this.updateCursorClass();
        this.updateBackgroundAndGrid();
        this.updateViewportTransform();
        this.renderDiagramLayers();
        this.renderOverlayLayer();
        this.renderHtmlOverlay();
    }

    updateBackgroundAndGrid() {
        const d = this.store.diagram;
        this.bgRect.setAttribute('fill', d.backgroundColor || 'transparent');

        const gs = Math.max(8, d.gridSize || 20);
        const dotPat = document.getElementById('grid-pattern-dots');
        const linePat = document.getElementById('grid-pattern-lines');
        dotPat.setAttribute('width', gs);
        dotPat.setAttribute('height', gs);
        linePat.setAttribute('width', gs);
        linePat.setAttribute('height', gs);
        linePat.querySelector('path').setAttribute('d', `M ${gs} 0 L 0 0 0 ${gs}`);

        if (d.gridEnabled) {
            this.gridRect.setAttribute('visibility', 'visible');
            this.gridRect.setAttribute('fill', d.gridStyle === 'lines' ? 'url(#grid-pattern-lines)' : 'url(#grid-pattern-dots)');
        } else {
            this.gridRect.setAttribute('visibility', 'hidden');
        }
    }

    updateViewportTransform() {
        if (!this.store.diagram) return;
        const vp = this.store.getCurrentViewport();
        this.viewport.setAttribute('transform', `translate(${vp.x}, ${vp.y}) scale(${vp.zoom})`);
    }

    ensureArrowMarkers(allEdges) {
        this.defs.querySelectorAll('[data-dynamic-def="1"]').forEach(el => el.remove());

        const colors = new Set(allEdges.map(e => e.color || '#94a3b8'));
        colors.add('#ef4444');
        colors.add('#38bdf8');

        for (const color of colors) {
            const key = this.colorToKey(color);
            const mEnd = svgEl('marker', {
                id: `nm-arrow-end-${key}`,
                viewBox: '0 0 10 10',
                refX: '9',
                refY: '5',
                markerWidth: '7',
                markerHeight: '7',
                orient: 'auto',
                'data-dynamic-def': '1'
            });
            mEnd.appendChild(svgEl('path', { d: 'M 0 1.2 L 9.2 5 L 0 8.8 z', fill: color }));
            this.defs.appendChild(mEnd);

            const mStart = svgEl('marker', {
                id: `nm-arrow-start-${key}`,
                viewBox: '0 0 10 10',
                refX: '1',
                refY: '5',
                markerWidth: '7',
                markerHeight: '7',
                orient: 'auto',
                'data-dynamic-def': '1'
            });
            mStart.appendChild(svgEl('path', { d: 'M 10 1.2 L 0.8 5 L 10 8.8 z', fill: color }));
            this.defs.appendChild(mStart);
        }
    }

    colorToKey(color) {
        return String(color || 'default').replace(/[^a-zA-Z0-9]/g, '_');
    }

    buildRenderIndex(diagram) {
        const childrenByParent = new Map();
        const nodeParentById = new Map();
        for (const n of diagram.nodes) {
            const pid = n.parentNodeId || null;
            nodeParentById.set(n.id, pid);
            let list = childrenByParent.get(pid);
            if (!list) {
                list = [];
                childrenByParent.set(pid, list);
            }
            list.push(n);
        }

        const edgesByParent = new Map();
        for (const e of diagram.edges) {
            const srcPid = nodeParentById.get(e.sourceNodeId);
            const tgtPid = nodeParentById.get(e.targetNodeId);
            if (srcPid === undefined || tgtPid === undefined || srcPid !== tgtPid) continue;
            let list = edgesByParent.get(srcPid);
            if (!list) {
                list = [];
                edgesByParent.set(srcPid, list);
            }
            list.push(e);
        }

        const descCountMemo = new Map();
        const countDescendants = (id, stack = new Set()) => {
            if (descCountMemo.has(id)) return descCountMemo.get(id);
            if (stack.has(id)) return 0;
            stack.add(id);
            const kids = childrenByParent.get(id);
            let total = 0;
            if (kids) {
                for (const k of kids) {
                    total += 1 + countDescendants(k.id, stack);
                }
            }
            stack.delete(id);
            descCountMemo.set(id, total);
            return total;
        };

        return { childrenByParent, edgesByParent, countDescendants };
    }

    renderDiagramLayers() {
        const d = this.store.diagram;
        if (!d) return;

        this.layerContainers.replaceChildren();
        this.layerEdges.replaceChildren();
        this.layerNodes.replaceChildren();
        this.edgeGeomCache.clear();

        // Register markers for all diagram edges so nested scaled previews share markers seamlessly
        this.ensureArrowMarkers(d.edges);

        // Pre-index parent -> children & edges ONCE per render (turns nested container rendering from O(N^3) to O(N))
        const renderCtx = this.buildRenderIndex(d);
        const scopeParentId = this.store.currentScopeParentId || null;
        const scopeNodes = (renderCtx.childrenByParent.get(scopeParentId) || [])
            .slice()
            .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
        const nodeById = new Map(scopeNodes.map(n => [n.id, n]));
        const scopeEdges = renderCtx.edgesByParent.get(scopeParentId) || [];

        // 1. Edges in active scope (batch insert via DocumentFragment)
        const parallelMap = groupParallelEdges(scopeEdges);
        const edgeFrag = document.createDocumentFragment();
        for (const edge of scopeEdges) {
            const src = nodeById.get(edge.sourceNodeId);
            const tgt = nodeById.get(edge.targetNodeId);
            if (!src || !tgt) continue;
            const info = parallelMap.get(edge.id) || { index: 0, count: 1 };
            const geom = computeEdgeGeometry(edge, src, tgt, info);
            this.edgeGeomCache.set(edge.id, geom);
            edgeFrag.appendChild(this.buildEdgeSvgElement(edge, geom, false));
        }
        this.layerEdges.appendChild(edgeFrag);

        // 2. All nodes, containers & visible sticky notes in active scope (batch insert via DocumentFragment)
        const vpZoom = this.store.getCurrentViewport().zoom || 1;
        const nodeFrag = document.createDocumentFragment();
        for (const n of scopeNodes) {
            if (n.nodeType === 'sticky' && !this.store.showStickyNotes) continue;
            nodeFrag.appendChild(this.buildNodeSvgElement(n, 0, vpZoom, new Set(), 'full', renderCtx));
        }
        this.layerNodes.appendChild(nodeFrag);
    }

    buildShapeElement(node, b, shapeAttrs) {
        const shape = node.shape === 'container' ? 'rounded' : node.shape;
        if (shape === 'ellipse') {
            return svgEl('ellipse', { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: b.w / 2, ry: b.h / 2, ...shapeAttrs });
        }
        if (shape === 'diamond') {
            const pts = `${b.x + b.w / 2},${b.y} ${b.x + b.w},${b.y + b.h / 2} ${b.x + b.w / 2},${b.y + b.h} ${b.x},${b.y + b.h / 2}`;
            return svgEl('polygon', { points: pts, ...shapeAttrs });
        }
        if (shape === 'pill') {
            const r = Math.min(b.w, b.h) / 2;
            return svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: r, ry: r, ...shapeAttrs });
        }
        if (shape === 'rect') {
            return svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 0, ry: 0, ...shapeAttrs });
        }
        const r = Math.min(node.borderRadius ?? 8, b.w / 2, b.h / 2);
        return svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: r, ry: r, ...shapeAttrs });
    }

    buildNodeSvgElement(node, depth = 0, effectiveScale = 1, visitedIds = new Set(), lodDetail = 'full', renderCtx = null) {
        const d = this.store.diagram;
        const b = getEffectiveBox(node);
        const isPreview = depth > 0;
        const g = svgEl('g', isPreview ? {} : {
            class: 'nm-node-group',
            'data-node-id': node.id
        });

        const fill = (!node.fillColor || node.fillColor === 'transparent' || node.fillColor === 'none')
            ? 'none'
            : node.fillColor;
        const stroke = node.borderStyle === 'none' ? 'none' : (node.borderColor || '#38bdf8');
        const strokeWidth = node.borderStyle === 'none' ? 0 : (node.borderWidth ?? 2);
        const dash = getStrokeDashArray(node.borderStyle, strokeWidth);

        const shapeAttrs = {
            fill,
            stroke,
            'stroke-width': strokeWidth,
            'stroke-dasharray': dash
        };

        const screenW = b.w * effectiveScale;
        const screenH = b.h * effectiveScale;
        const minScreenDim = Math.min(screenW, screenH);
        const effectiveDetail = (lodDetail === 'simple' || (isPreview && minScreenDim < 28)) ? 'simple' : 'full';

        // ---------------------------------------------------------------------
        // STICKY NOTE (Req 8: Marker-only annotation, folded corner, excluded from SVG/PNG)
        // ---------------------------------------------------------------------
        if (node.nodeType === 'sticky') {
            const fold = Math.min(18, b.w * 0.2, b.h * 0.25);
            const stickyFill = fill === 'none' ? '#fef08a' : fill;
            const stickyStroke = stroke === 'none' ? '#eab308' : stroke;
            const bodyPath = `M ${b.x} ${b.y} L ${b.x + b.w - fold} ${b.y} L ${b.x + b.w} ${b.y + fold} L ${b.x + b.w} ${b.y + b.h} L ${b.x} ${b.y + b.h} Z`;
            g.appendChild(svgEl('path', {
                d: bodyPath,
                fill: stickyFill,
                stroke: stickyStroke,
                'stroke-width': strokeWidth || 1.5,
                'stroke-dasharray': dash,
                'stroke-linejoin': 'round'
            }));
            // Folded corner flap
            g.appendChild(svgEl('polygon', {
                points: `${b.x + b.w - fold},${b.y} ${b.x + b.w},${b.y + fold} ${b.x + b.w - fold},${b.y + fold}`,
                fill: 'rgba(0,0,0,0.12)',
                stroke: stickyStroke,
                'stroke-width': 1,
                'stroke-linejoin': 'round',
                'pointer-events': 'none'
            }));
            if (effectiveDetail === 'full') {
                // Subtle top-left marker pill tag (non-export indicator)
                if (!isPreview && b.w >= 96 && b.h >= 54) {
                    const tagTxt = svgEl('text', {
                        x: b.x + 8,
                        y: b.y + 14,
                        fill: node.textColor || '#422006',
                        'font-size': 9.5,
                        'font-weight': '600',
                        opacity: 0.65,
                        'pointer-events': 'none'
                    });
                    tagTxt.textContent = `📌 ${t('sticky.tagShort')}`;
                    g.appendChild(tagTxt);
                    this.appendNodeText(g, node, b, b.y + 18, Math.max(20, b.h - 22));
                } else {
                    this.appendNodeText(g, node, b, b.y + 4, Math.max(20, b.h - 8));
                }
            }
            this.appendNodeCheckBadge(g, node, b, isPreview);
            return g;
        }

        // ---------------------------------------------------------------------
        // CONTAINER NODE (v3/v5 Screen-Pixel LOD + Unlimited Safe Nesting + Clean Expanded Header):
        // - Collapsed: IDENTICAL appearance to a normal node + refined corner child badge
        // - Expanded: SAME fixed outer Width/Height + Scaled nested <svg viewBox> inside!
        //   Req 5: Hide redundant default "群組容器" placeholder title when expanded!
        // ---------------------------------------------------------------------
        if (node.nodeType === 'container') {
            const rawDirectKids = renderCtx
                ? (renderCtx.childrenByParent.get(node.id) || [])
                : getDirectChildren(d.nodes, node.id);
            const directKids = this.store.showStickyNotes
                ? rawDirectKids
                : rawDirectKids.filter(c => c.nodeType !== 'sticky');

            const allowPreview = !node.isCollapsed &&
                depth < MAX_LOD_DEPTH &&
                !visitedIds.has(node.id) &&
                (!isPreview || minScreenDim >= LOD_MIN_PREVIEW_PX);

            if (allowPreview) {
                const nextVisited = new Set(visitedIds);
                nextVisited.add(node.id);
                const effShape = (!node.shape || node.shape === 'container') ? 'rounded' : node.shape;
                const r = Math.min(node.borderRadius ?? 8, b.w / 2, b.h / 2);

                // Compute shape-safe inner content frame so title, preview, and corner buttons stay inside non-rect shapes
                let frameX = b.x;
                let frameY = b.y;
                let frameW = b.w;
                let frameH = b.h;
                let innerPadX = 6;
                let innerPadY = 6;
                let centerTitle = false;

                if (effShape === 'ellipse') {
                    const padX = Math.max(12, b.w * 0.145);
                    const padY = Math.max(8, b.h * 0.13);
                    frameX = b.x + padX;
                    frameY = b.y + padY;
                    frameW = Math.max(24, b.w - padX * 2);
                    frameH = Math.max(24, b.h - padY * 2);
                    innerPadX = 4;
                    innerPadY = 4;
                    centerTitle = true;
                } else if (effShape === 'diamond') {
                    const padX = Math.max(14, b.w * 0.23);
                    const padY = Math.max(12, b.h * 0.22);
                    frameX = b.x + padX;
                    frameY = b.y + padY;
                    frameW = Math.max(24, b.w - padX * 2);
                    frameH = Math.max(24, b.h - padY * 2);
                    innerPadX = 4;
                    innerPadY = 4;
                    centerTitle = true;
                } else if (effShape === 'pill') {
                    const pillR = Math.min(b.w, b.h) / 2;
                    const padX = Math.max(8, Math.min(b.w * 0.14, pillR * 0.42));
                    frameX = b.x + padX;
                    frameY = b.y;
                    frameW = Math.max(24, b.w - padX * 2);
                    frameH = b.h;
                    innerPadX = 4;
                    innerPadY = 6;
                }

                // Base outer shape (receives hit-testing and renders fill + border)
                const baseShapeAttrs = { ...shapeAttrs, stroke: 'none' };
                g.appendChild(this.buildShapeElement({ ...node, shape: effShape }, b, baseShapeAttrs));

                // Clip interior layers to outer shape so divider / preview never bleed past curves or corners
                const outerClipId = `nm-cclip-${depth}-${node.id.replace(/[^a-zA-Z0-9]/g, '')}`;
                const outerClip = svgEl('clipPath', { id: outerClipId, 'data-dynamic-def': '1' });
                outerClip.appendChild(this.buildShapeElement({ ...node, shape: effShape }, b, {}));
                this.defs.appendChild(outerClip);

                const interiorG = svgEl('g', { 'clip-path': `url(#${outerClipId})` });

                const rawTitle = (node.title || '').trim();
                const isPlaceholderTitle = !rawTitle || rawTitle === '群組容器' || rawTitle === 'Group Container' || rawTitle === t('node.defaultContainerTitle');
                const showCustomHeader = !isPlaceholderTitle;
                const headerFs = Math.max(8, Math.min(200, Number(node.fontSize) || 14));
                const headerH = showCustomHeader
                    ? Math.min(frameH * 0.62, Math.max(26, headerFs * 1.25 + 8))
                    : 0;

                if (showCustomHeader) {
                    // Subtle header divider clipped by outer shape
                    interiorG.appendChild(svgEl('line', {
                        x1: b.x, y1: frameY + headerH, x2: b.x + b.w, y2: frameY + headerH,
                        stroke: stroke === 'none' ? 'rgba(148,163,184,0.35)' : stroke,
                        'stroke-width': 1,
                        opacity: 0.45,
                        'pointer-events': 'none'
                    }));

                    // Header title (skip unreadable header text when LOD is simplified)
                    if (!isPreview || minScreenDim >= LOD_FULL_DETAIL_PX) {
                        const titleRightReserve = isPreview ? 10 : (centerTitle ? 48 : 54);
                        const titleLeftPad = centerTitle ? 10 : 10;
                        const maxTitleW = Math.max(20, frameW - titleLeftPad - titleRightReserve);
                        const clipHdrId = `nm-hdr-${depth}-${node.id.replace(/[^a-zA-Z0-9]/g, '')}`;
                        const hdrClip = svgEl('clipPath', { id: clipHdrId, 'data-dynamic-def': '1' });
                        hdrClip.appendChild(svgEl('rect', { x: frameX + 6, y: frameY, width: maxTitleW, height: headerH }));
                        this.defs.appendChild(hdrClip);

                        const titleEl = svgEl('text', {
                            x: centerTitle ? (frameX + 6 + maxTitleW / 2) : (frameX + 10),
                            y: frameY + headerH / 2 + headerFs * 0.34,
                            'text-anchor': centerTitle ? 'middle' : 'start',
                            fill: node.textColor || '#f1f5f9',
                            'font-size': headerFs,
                            'font-weight': '600',
                            'clip-path': `url(#${clipHdrId})`,
                            'pointer-events': 'none'
                        });
                        titleEl.textContent = rawTitle;
                        interiorG.appendChild(titleEl);
                    }
                }

                // Inner Scaled SVG Viewport (vector proportional fit! Maximum space when default title is hidden)
                const innerX = frameX + innerPadX;
                const innerY = showCustomHeader ? (frameY + headerH + 4) : (frameY + innerPadY);
                const innerW = Math.max(20, frameW - innerPadX * 2);
                const innerH = showCustomHeader ? Math.max(16, frameH - headerH - innerPadY - 4) : Math.max(16, frameH - innerPadY * 2);

                // Subtle recessed preview background
                const innerRx = effShape === 'rect' ? 0 : Math.max(2, Math.min(r - 3, 10));
                interiorG.appendChild(svgEl('rect', {
                    x: innerX, y: innerY, width: innerW, height: innerH, rx: innerRx,
                    fill: 'rgba(15,23,42,0.22)',
                    'pointer-events': 'none'
                }));

                if (directKids.length === 0) {
                    if (!isPreview || minScreenDim >= LOD_FULL_DETAIL_PX) {
                        const emptyTxt = svgEl('text', {
                            x: innerX + innerW / 2,
                            y: innerY + innerH / 2 + 4,
                            'text-anchor': 'middle',
                            fill: this.getThemeVar('--text-muted') || '#64748b',
                            'font-size': 11,
                            'pointer-events': 'none'
                        });
                        emptyTxt.textContent = t('container.emptyHint');
                        interiorG.appendChild(emptyTxt);
                    }
                } else {
                    const childIds = new Set(directKids.map(c => c.id));
                    const rawChildEdges = renderCtx
                        ? (renderCtx.edgesByParent.get(node.id) || [])
                        : d.edges.filter(e => childIds.has(e.sourceNodeId) && childIds.has(e.targetNodeId));
                    const childEdges = this.store.showStickyNotes
                        ? rawChildEdges
                        : rawChildEdges.filter(e => childIds.has(e.sourceNodeId) && childIds.has(e.targetNodeId));
                    const bbox = computeNodesBoundingBox(directKids, childEdges);
                    const vbScale = Math.min(innerW / bbox.w, innerH / bbox.h);
                    const childEffectiveScale = effectiveScale * vbScale;
                    const childLodDetail = (!isPreview || minScreenDim >= LOD_FULL_DETAIL_PX) ? 'full' : 'simple';

                    const nestedSvg = svgEl('svg', {
                        x: innerX,
                        y: innerY,
                        width: innerW,
                        height: innerH,
                        viewBox: `${bbox.x} ${bbox.y} ${bbox.w} ${bbox.h}`,
                        preserveAspectRatio: 'xMidYMid meet',
                        'pointer-events': 'none'
                    });

                    const childById = new Map(directKids.map(c => [c.id, c]));
                    const childPar = groupParallelEdges(childEdges);
                    for (const ce of childEdges) {
                        const cs = childById.get(ce.sourceNodeId);
                        const ct = childById.get(ce.targetNodeId);
                        if (!cs || !ct) continue;
                        const cGeom = computeEdgeGeometry(ce, cs, ct, childPar.get(ce.id));
                        nestedSvg.appendChild(this.buildEdgeSvgElement(ce, cGeom, true, childLodDetail));
                    }

                    const sortedKids = directKids.slice().sort((a, c) => (a.zIndex || 0) - (c.zIndex || 0));
                    for (const kid of sortedKids) {
                        nestedSvg.appendChild(this.buildNodeSvgElement(kid, depth + 1, childEffectiveScale, nextVisited, childLodDetail, renderCtx));
                    }

                    interiorG.appendChild(nestedSvg);
                }

                g.appendChild(interiorG);

                // Crisp outer shape border rendered on top of clipped interior
                if (stroke !== 'none' && (node.borderWidth ?? 2) > 0) {
                    const borderAttrs = { ...shapeAttrs, fill: 'none', 'pointer-events': 'none' };
                    g.appendChild(this.buildShapeElement({ ...node, shape: effShape }, b, borderAttrs));
                }

                // Compact top-right corner controls (Collapse + Enter) rendered on top at depth 0 inside shape-safe frame
                if (!isPreview) {
                    const isTouch = this.isCoarsePointer();
                    const btnSize = isTouch ? 22 : 18;
                    const btnY = showCustomHeader ? (frameY + Math.max(3, (headerH - btnSize) / 2)) : (frameY + 6);
                    const hitPad = isTouch ? 6 : 2;
                    const rightAnchor = frameX + frameW;

                    // Collapse button
                    const cx = rightAnchor - (btnSize * 2 + 10);
                    const toggleG = svgEl('g', { 'data-collapse-node-id': node.id, style: 'cursor:pointer' });
                    const toggleTitle = svgEl('title');
                    toggleTitle.textContent = t('ring.collapsePreview');
                    toggleG.appendChild(toggleTitle);
                    toggleG.appendChild(svgEl('rect', {
                        x: cx - hitPad, y: btnY - hitPad, width: btnSize + hitPad * 2, height: btnSize + hitPad * 2, rx: 6,
                        fill: 'transparent'
                    }));
                    toggleG.appendChild(svgEl('rect', {
                        x: cx, y: btnY, width: btnSize, height: btnSize, rx: 4,
                        fill: 'rgba(15,23,42,0.55)',
                        stroke: 'rgba(148,163,184,0.35)',
                        'stroke-width': 0.8
                    }));
                    toggleG.appendChild(svgEl('path', {
                        d: `M ${cx + btnSize * 0.28} ${btnY + btnSize * 0.39} L ${cx + btnSize * 0.5} ${btnY + btnSize * 0.61} L ${cx + btnSize * 0.72} ${btnY + btnSize * 0.39}`,
                        fill: 'none', stroke: node.textColor || '#f1f5f9', 'stroke-width': 1.6, 'stroke-linecap': 'round'
                    }));
                    g.appendChild(toggleG);

                    // Enter subflow button
                    const ex = rightAnchor - (btnSize + 6);
                    const enterG = svgEl('g', { 'data-enter-scope-id': node.id, style: 'cursor:pointer' });
                    const enterTitle = svgEl('title');
                    enterTitle.textContent = t('ring.focusEditContainer');
                    enterG.appendChild(enterTitle);
                    enterG.appendChild(svgEl('rect', {
                        x: ex - hitPad, y: btnY - hitPad, width: btnSize + hitPad * 2, height: btnSize + hitPad * 2, rx: 6,
                        fill: 'transparent'
                    }));
                    enterG.appendChild(svgEl('rect', {
                        x: ex, y: btnY, width: btnSize, height: btnSize, rx: 4,
                        fill: 'rgba(56,189,248,0.28)',
                        stroke: 'rgba(56,189,248,0.55)',
                        'stroke-width': 0.8
                    }));
                    enterG.appendChild(svgEl('path', {
                        d: `M ${ex + btnSize * 0.33} ${btnY + btnSize * 0.67} L ${ex + btnSize * 0.67} ${btnY + btnSize * 0.33} M ${ex + btnSize * 0.44} ${btnY + btnSize * 0.33} H ${ex + btnSize * 0.67} V ${btnY + btnSize * 0.56}`,
                        fill: 'none', stroke: node.textColor || '#f1f5f9', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
                    }));
                    g.appendChild(enterG);
                }

                this.appendNodeCheckBadge(g, node, b, isPreview);
                return g;
            }

            // Collapsed Container (or screen-pixel LOD < 40px): Normal Node Appearance + Refined Corner Badge
            const totalDesc = renderCtx
                ? renderCtx.countDescendants(node.id)
                : getDescendantIds(d.nodes, node.id).size;
            g.appendChild(this.buildShapeElement(node, b, shapeAttrs));
            if (effectiveDetail === 'full') {
                this.appendNodeText(g, node, b, b.y, b.h);
            }

            if (node.showChildBadge !== false && (!isPreview || minScreenDim >= 22)) {
                const badgeTextStr = `▣ ${totalDesc}`;
                const badgeW = Math.max(36, measureTextWidth(badgeTextStr, 10.5) + 12);
                const badgeH = 18;
                // Shifted left of the bottom-right TODO checkbox so they never overlap!
                const bx = Math.max(b.x + 6, b.x + b.w - badgeW - 30);
                const by = b.y + b.h - badgeH - 6;
                const badgeG = svgEl('g', isPreview ? { 'pointer-events': 'none' } : {
                    'data-collapse-node-id': node.id,
                    style: 'cursor:pointer'
                });
                badgeG.appendChild(svgEl('rect', {
                    x: bx, y: by, width: badgeW, height: badgeH, rx: 9,
                    fill: 'rgba(56,189,248,0.2)',
                    stroke: 'rgba(56,189,248,0.55)',
                    'stroke-width': 1
                }));
                const bt = svgEl('text', {
                    x: bx + badgeW / 2,
                    y: by + 12.5,
                    'text-anchor': 'middle',
                    fill: node.textColor || '#f1f5f9',
                    'font-size': 10.5,
                    'font-weight': '600',
                    'pointer-events': 'none'
                });
                bt.textContent = badgeTextStr;
                badgeG.appendChild(bt);
                g.appendChild(badgeG);
            }

            this.appendNodeCheckBadge(g, node, b, isPreview);
            return g;
        }

        // Regular Node & Image Node
        g.appendChild(this.buildShapeElement(node, b, shapeAttrs));

        // Simplified LOD (40..119px container preview or tiny child): keep crisp vector outline + checked state
        if (effectiveDetail === 'simple') {
            if (node.isChecked) {
                this.appendNodeCheckBadge(g, node, b, true);
            }
            return g;
        }

        const imgUrl = this.getImageUrl(node);
        const hasTitle = Boolean(node.title && node.title.trim().length > 0);
        let textAreaTop = b.y;
        let textAreaHeight = b.h;

        if (imgUrl) {
            const clipId = `nm-clip-${depth}-${node.id.replace(/[^a-zA-Z0-9]/g, '')}`;
            const cp = svgEl('clipPath', { id: clipId, 'data-dynamic-def': '1' });
            const pad = Math.max(2, strokeWidth);
            const imgH = hasTitle ? Math.max(24, b.h * 0.68 - pad) : Math.max(24, b.h - pad * 2);
            const imgW = Math.max(24, b.w - pad * 2);
            const r = node.shape === 'rect' ? 0 : Math.max(0, (node.borderRadius ?? 8) - 2);
            cp.appendChild(svgEl('rect', { x: b.x + pad, y: b.y + pad, width: imgW, height: imgH, rx: r, ry: r }));
            this.defs.appendChild(cp);

            g.appendChild(svgEl('image', {
                href: imgUrl,
                x: b.x + pad,
                y: b.y + pad,
                width: imgW,
                height: imgH,
                preserveAspectRatio: node.imageFit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet',
                'clip-path': `url(#${clipId})`,
                'pointer-events': 'none'
            }));

            textAreaTop = b.y + pad + imgH;
            textAreaHeight = Math.max(20, b.y + b.h - textAreaTop);
        }

        if (hasTitle) {
            this.appendNodeText(g, node, b, textAreaTop, textAreaHeight);
        }

        if (!isPreview && node.content && node.content.trim().length > 0) {
            g.appendChild(svgEl('circle', {
                cx: b.x + b.w - 10,
                cy: b.y + 10,
                r: 3.2,
                fill: 'var(--accent)',
                opacity: 0.85,
                'pointer-events': 'none'
            }));
        }

        this.appendNodeCheckBadge(g, node, b, isPreview);
        return g;
    }

    appendNodeCheckBadge(g, node, b, isPreview = false) {
        if (b.w < 34 || b.h < 28) return;
        const checked = Boolean(node.isChecked);
        // In nested thumbnails or View mode, only display checked badges loudly; keep unchecked very subtle
        if (isPreview && !checked) return;

        const size = 16;
        // Inset 7px from bottom-right corner so it stays cleanly clear of the SE resize handle at (b.x+b.w, b.y+b.h)
        const inset = node.shape === 'diamond' ? Math.min(18, b.w * 0.16) : (node.shape === 'ellipse' ? 12 : 7);
        const cx = b.x + b.w - size - inset;
        const cy = b.y + b.h - size - inset;

        const isEdit = this.store.isEditMode();
        const checkG = svgEl('g', isPreview ? { 'pointer-events': 'none' } : {
            class: 'nm-node-check-btn' + (checked ? ' is-checked' : ''),
            'data-toggle-check-id': node.id,
            style: isEdit ? 'cursor:pointer' : 'cursor:default'
        });

        if (!isPreview) {
            const ttl = svgEl('title');
            ttl.textContent = checked ? t('ctx.markUnchecked') : t('ctx.markChecked');
            checkG.appendChild(ttl);
            const hitExpand = this.isCoarsePointer() ? 8 : 4;
            checkG.appendChild(svgEl('rect', {
                x: cx - hitExpand,
                y: cy - hitExpand,
                width: size + hitExpand * 2,
                height: size + hitExpand * 2,
                rx: 6,
                fill: 'transparent'
            }));
        }

        if (checked) {
            checkG.appendChild(svgEl('rect', {
                x: cx,
                y: cy,
                width: size,
                height: size,
                rx: 4.5,
                fill: '#10b981',
                stroke: '#059669',
                'stroke-width': 1.2
            }));
            checkG.appendChild(svgEl('path', {
                d: `M ${cx + 3.5} ${cy + 8.3} L ${cx + 6.7} ${cy + 11.4} L ${cx + 12.6} ${cy + 4.9}`,
                fill: 'none',
                stroke: '#ffffff',
                'stroke-width': 2.1,
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
                'pointer-events': 'none'
            }));
        } else {
            const isLightSticky = node.nodeType === 'sticky';
            checkG.appendChild(svgEl('rect', {
                x: cx,
                y: cy,
                width: size,
                height: size,
                rx: 4.5,
                fill: isLightSticky ? 'rgba(66,32,6,0.08)' : 'rgba(15,23,42,0.22)',
                stroke: isLightSticky ? 'rgba(113,63,18,0.55)' : 'rgba(148,163,184,0.68)',
                'stroke-width': 1.3,
                opacity: isEdit ? 0.78 : 0.35
            }));
        }

        g.appendChild(checkG);
    }

    appendNodeText(g, node, b, areaTop, areaHeight) {
        if (!node.title || !node.title.trim()) return;
        const fontSize = Math.max(8, Math.min(200, Number(node.fontSize) || 14));
        const lineHeight = fontSize * 1.28;
        const horizPad = node.shape === 'diamond' ? b.w * 0.28 : (node.shape === 'ellipse' ? b.w * 0.16 : 12);
        const maxTextW = Math.max(24, b.w - horizPad * 2);
        const maxLines = Math.max(1, Math.floor((areaHeight - 6) / lineHeight));
        const lines = wrapTextLines(node.title, maxTextW, fontSize, maxLines);

        const totalTextH = lines.length * lineHeight;
        const startY = areaTop + (areaHeight - totalTextH) / 2 + fontSize * 0.85;

        const textEl = svgEl('text', {
            x: b.x + b.w / 2,
            y: startY,
            'text-anchor': 'middle',
            fill: node.textColor || '#f1f5f9',
            'font-size': fontSize,
            'font-weight': '500',
            'pointer-events': 'none'
        });

        lines.forEach((line, idx) => {
            const tspan = svgEl('tspan', {
                x: b.x + b.w / 2,
                dy: idx === 0 ? 0 : lineHeight
            });
            tspan.textContent = line;
            textEl.appendChild(tspan);
        });
        g.appendChild(textEl);
    }

    buildEdgeSvgElement(edge, geom, isPreview = false, lodDetail = 'full') {
        const g = svgEl('g', isPreview ? {} : { 'data-edge-id': edge.id });

        const color = edge.color || '#94a3b8';
        const sw = edge.strokeWidth || 2;
        const dash = getStrokeDashArray(edge.lineStyle, sw);
        const key = this.colorToKey(color);
        const isSelected = !isPreview && this.store.selectedEdgeId === edge.id;

        if (!isPreview) {
            const zoom = this.store.getCurrentViewport().zoom || 1;
            g.appendChild(svgEl('path', {
                d: geom.d,
                fill: 'none',
                stroke: 'transparent',
                'stroke-width': Math.max(16 / zoom, sw + 10),
                class: 'nm-edge-hit'
            }));
        }

        if (isSelected) {
            g.appendChild(svgEl('path', {
                d: geom.d,
                fill: 'none',
                stroke: 'var(--accent)',
                'stroke-width': sw + 5,
                opacity: 0.35,
                'pointer-events': 'none'
            }));
        }

        const pathAttrs = {
            d: geom.d,
            fill: 'none',
            stroke: color,
            'stroke-width': sw,
            'stroke-dasharray': dash,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'pointer-events': 'none'
        };

        if (lodDetail !== 'simple') {
            if (edge.arrowType === 'forward' || edge.arrowType === 'both') {
                pathAttrs['marker-end'] = `url(#nm-arrow-end-${key})`;
            }
            if (edge.arrowType === 'backward' || edge.arrowType === 'both') {
                pathAttrs['marker-start'] = `url(#nm-arrow-start-${key})`;
            }
        }

        g.appendChild(svgEl('path', pathAttrs));

        // Edge Label Badge (skip tiny labels when LOD is simplified; draggable in Edit Mode)
        if (lodDetail !== 'simple' && edge.label && edge.label.trim().length > 0) {
            const fontSize = 12;
            const textW = measureTextWidth(edge.label, fontSize);
            const boxW = textW + 16;
            const boxH = 22;
            const labelG = svgEl('g', isPreview ? { 'pointer-events': 'none' } : {
                'data-edge-label-id': edge.id,
                style: isSelected && this.store.isEditMode() ? 'cursor:grab' : 'cursor:pointer'
            });
            labelG.appendChild(svgEl('rect', {
                x: geom.labelX - boxW / 2,
                y: geom.labelY - boxH / 2,
                width: boxW,
                height: boxH,
                rx: 5,
                fill: this.getThemeVar('--edge-label-bg') || 'rgba(15,23,42,0.9)',
                stroke: isSelected ? 'var(--accent)' : color,
                'stroke-width': isSelected ? 1.5 : 0.9
            }));
            const lbl = svgEl('text', {
                x: geom.labelX,
                y: geom.labelY + 4,
                'text-anchor': 'middle',
                fill: this.getThemeVar('--text-primary') || '#f1f5f9',
                'font-size': fontSize,
                'font-weight': '500',
                'pointer-events': 'none'
            });
            lbl.textContent = edge.label;
            labelG.appendChild(lbl);
            g.appendChild(labelG);
        }

        return g;
    }

    renderOverlayLayer() {
        this.layerOverlay.replaceChildren();
        const d = this.store.diagram;
        if (!d) return;

        const vp = this.store.getCurrentViewport();
        const zoom = vp.zoom || 1;

        // Visible in BOTH Edit & View / Share modes:
        // A. Outline Edge Hover Glow (Req 3)
        if (this.hoveredEdgeId) {
            const hoverGeom = this.edgeGeomCache.get(this.hoveredEdgeId);
            if (hoverGeom) {
                this.layerOverlay.appendChild(svgEl('path', {
                    d: hoverGeom.d,
                    fill: 'none',
                    stroke: '#38bdf8',
                    'stroke-width': 7 / zoom,
                    opacity: 0.45,
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    'pointer-events': 'none'
                }));
            }
        }

        // B. Collapsed Container Zoom Dive-In Hint Capsule (Req 6)
        if (this.diveHint) {
            const hintText = t('container.zoomDiveHint');
            const fs = 11.5 / zoom;
            const bw = (measureTextWidth(hintText, 11.5) + 22) / zoom;
            const bh = 22 / zoom;
            const bx = this.diveHint.x - bw / 2;
            const by = this.diveHint.y - bh;
            const hg = svgEl('g', { 'pointer-events': 'none' });
            hg.appendChild(svgEl('rect', {
                x: bx, y: by, width: bw, height: bh, rx: 11 / zoom,
                fill: this.getThemeVar('--bg-surface') || '#0f172a',
                stroke: '#38bdf8',
                'stroke-width': 1.2 / zoom,
                opacity: 0.94
            }));
            const txt = svgEl('text', {
                x: bx + bw / 2,
                y: by + 14.5 / zoom,
                'text-anchor': 'middle',
                fill: '#38bdf8',
                'font-size': fs,
                'font-weight': '600'
            });
            txt.textContent = hintText;
            hg.appendChild(txt);
            this.layerOverlay.appendChild(hg);
        }

        if (!this.store.isEditMode()) return;

        // 0. Ghost Preview (Change 1 + Sticky Note) for node / container / image / sticky placement tools
        if (this.ghostCursor && !this.interaction && (this.store.tool === 'node' || this.store.tool === 'container' || this.store.tool === 'image' || this.store.tool === 'sticky')) {
            const box = this.getPlacementBox(this.store.tool, this.ghostCursor.worldX, this.ghostCursor.worldY, this.ghostCursor.ctrlKey);
            const isStickyTool = this.store.tool === 'sticky';
            const ghostG = svgEl('g', { 'pointer-events': 'none' });
            ghostG.appendChild(svgEl('rect', {
                x: box.x, y: box.y, width: box.w, height: box.h, rx: isStickyTool ? 4 : 8, ry: isStickyTool ? 4 : 8,
                fill: isStickyTool ? 'rgba(254, 240, 138, 0.35)' : 'rgba(56, 189, 248, 0.14)',
                stroke: isStickyTool ? '#eab308' : 'var(--accent)',
                'stroke-width': 2 / zoom,
                'stroke-dasharray': `${6 / zoom} ${4 / zoom}`
            }));

            const coordLabel = `${Math.round(box.x)}, ${Math.round(box.y)} · ${box.w}×${box.h}`;
            const fs = 11 / zoom;
            const badgeW = (coordLabel.length * 6.5 + 14) / zoom;
            const badgeH = 19 / zoom;
            const bx = box.x + box.w - badgeW;
            const by = box.y + box.h + 6 / zoom;
            ghostG.appendChild(svgEl('rect', {
                x: bx, y: by, width: badgeW, height: badgeH, rx: 4 / zoom,
                fill: this.getThemeVar('--bg-surface') || '#0f172a',
                stroke: isStickyTool ? '#eab308' : 'var(--accent)',
                'stroke-width': 1 / zoom,
                opacity: 0.92
            }));
            const ct = svgEl('text', {
                x: bx + badgeW / 2,
                y: by + 13 / zoom,
                'text-anchor': 'middle',
                fill: this.getThemeVar('--text-primary') || '#f1f5f9',
                'font-size': fs,
                'font-weight': '600'
            });
            ct.textContent = coordLabel;
            ghostG.appendChild(ct);

            this.layerOverlay.appendChild(ghostG);
        }

        // 0b. Marquee Box Selection rectangle
        if (this.interaction?.type === 'marquee' && this.interaction.dragged) {
            const rx = Math.min(this.interaction.startWorldX, this.interaction.currWorldX);
            const ry = Math.min(this.interaction.startWorldY, this.interaction.currWorldY);
            const rw = Math.abs(this.interaction.currWorldX - this.interaction.startWorldX);
            const rh = Math.abs(this.interaction.currWorldY - this.interaction.startWorldY);
            this.layerOverlay.appendChild(svgEl('rect', {
                x: rx, y: ry, width: rw, height: rh, rx: 4 / zoom,
                fill: 'rgba(56, 189, 248, 0.14)',
                stroke: 'var(--accent)',
                'stroke-width': 1.6 / zoom,
                'stroke-dasharray': `${6 / zoom} ${4 / zoom}`,
                'pointer-events': 'none'
            }));
        }

        // 0c. Mobile Short-Hold Armed Pulse Cue (250ms–650ms)
        if (this._holdArmedNodeId) {
            const armed = this.store.getScopeNodes().find(n => n.id === this._holdArmedNodeId);
            if (armed) {
                const b = getEffectiveBox(armed);
                this.layerOverlay.appendChild(svgEl('rect', {
                    x: b.x - 6 / zoom, y: b.y - 6 / zoom,
                    width: b.w + 12 / zoom, height: b.h + 12 / zoom,
                    rx: 10 / zoom,
                    fill: 'rgba(16, 185, 129, 0.12)',
                    stroke: '#10b981',
                    'stroke-width': 2.4 / zoom,
                    'pointer-events': 'none'
                }));
            }
        }

        // 1. Multi-Selection Highlight OR Single Selected Node highlight + 8 Resize Handles + 4 Ports
        const selectedIds = this.store.getSelectedNodeIds();
        if (selectedIds.length > 1 || (this.store.mobileMultiSelectMode && selectedIds.length > 0)) {
            const scopeById = new Map(this.store.getScopeNodes().map(n => [n.id, n]));
            const selNodes = [];
            for (const sid of selectedIds) {
                const sn = scopeById.get(sid);
                if (!sn || (sn.nodeType === 'sticky' && !this.store.showStickyNotes)) continue;
                selNodes.push(sn);
                const b = getEffectiveBox(sn);
                this.layerOverlay.appendChild(svgEl('rect', {
                    x: b.x - 3, y: b.y - 3, width: b.w + 6, height: b.h + 6,
                    rx: 6,
                    fill: 'rgba(56, 189, 248, 0.08)',
                    stroke: 'var(--accent)',
                    'stroke-width': 2 / zoom,
                    'pointer-events': 'none'
                }));
            }
            if (selNodes.length > 1) {
                const gbox = computeNodesBoundingBox(selNodes);
                this.layerOverlay.appendChild(svgEl('rect', {
                    x: gbox.x - 8 / zoom, y: gbox.y - 8 / zoom,
                    width: gbox.w + 16 / zoom, height: gbox.h + 16 / zoom,
                    rx: 8 / zoom,
                    fill: 'none',
                    stroke: 'var(--accent)',
                    'stroke-width': 1.4 / zoom,
                    'stroke-dasharray': `${6 / zoom} ${4 / zoom}`,
                    opacity: 0.72,
                    'pointer-events': 'none'
                }));
            }
        } else if (this.store.selectedNodeId) {
            const node = this.store.getScopeNodes().find(n => n.id === this.store.selectedNodeId);
            if (node && (node.nodeType !== 'sticky' || this.store.showStickyNotes)) {
                const b = getEffectiveBox(node);
                this.layerOverlay.appendChild(svgEl('rect', {
                    x: b.x - 3, y: b.y - 3, width: b.w + 6, height: b.h + 6,
                    rx: 6, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 1.8 / zoom,
                    'stroke-dasharray': `${5 / zoom} ${3 / zoom}`, 'pointer-events': 'none'
                }));

                const isTouch = this.isCoarsePointer();
                const hs = (isTouch ? 11 : 8) / zoom;
                const hitHs = (isTouch ? 34 : 16) / zoom;
                const handles = [
                    { id: 'nw', x: b.x, y: b.y, cur: 'nwse-resize' },
                    { id: 'n', x: b.x + b.w / 2, y: b.y, cur: 'ns-resize' },
                    { id: 'ne', x: b.x + b.w, y: b.y, cur: 'nesw-resize' },
                    { id: 'e', x: b.x + b.w, y: b.y + b.h / 2, cur: 'ew-resize' },
                    { id: 'se', x: b.x + b.w, y: b.y + b.h, cur: 'nwse-resize' },
                    { id: 's', x: b.x + b.w / 2, y: b.y + b.h, cur: 'ns-resize' },
                    { id: 'sw', x: b.x, y: b.y + b.h, cur: 'nesw-resize' },
                    { id: 'w', x: b.x, y: b.y + b.h / 2, cur: 'ew-resize' }
                ];
                for (const h of handles) {
                    const hg = svgEl('g', { 'data-resize-handle': h.id, style: `cursor:${h.cur}` });
                    hg.appendChild(svgEl('rect', {
                        x: h.x - hitHs / 2, y: h.y - hitHs / 2, width: hitHs, height: hitHs, rx: 4 / zoom,
                        fill: 'transparent'
                    }));
                    hg.appendChild(svgEl('rect', {
                        x: h.x - hs / 2, y: h.y - hs / 2, width: hs, height: hs, rx: 1.5 / zoom,
                        class: 'nm-resize-handle',
                        'stroke-width': 2 / zoom
                    }));
                    this.layerOverlay.appendChild(hg);
                }

                if (node.nodeType !== 'sticky') {
                    const portR = (isTouch ? 7.5 : 5.5) / zoom;
                    const portHitR = (isTouch ? 18 : 10) / zoom;
                    const portOffset = (isTouch ? 18 : 14) / zoom;
                    const ports = getDefaultPorts(node);
                    const offsets = {
                        top: { dx: 0, dy: -portOffset },
                        right: { dx: portOffset, dy: 0 },
                        bottom: { dx: 0, dy: portOffset },
                        left: { dx: -portOffset, dy: 0 }
                    };
                    for (const p of ports) {
                        const off = offsets[p.mode];
                        const pg = svgEl('g', {
                            'data-port-node-id': node.id,
                            'data-port-mode': p.mode,
                            style: 'cursor:crosshair'
                        });
                        pg.appendChild(svgEl('circle', {
                            cx: p.x + off.dx,
                            cy: p.y + off.dy,
                            r: portHitR,
                            fill: 'transparent'
                        }));
                        pg.appendChild(svgEl('circle', {
                            cx: p.x + off.dx,
                            cy: p.y + off.dy,
                            r: portR,
                            class: 'nm-port-handle',
                            'stroke-width': 2 / zoom
                        }));
                        this.layerOverlay.appendChild(pg);
                    }
                }
            }
        }

        // 2. Selected Edge Interactive Overlay (elevated ABOVE all nodes & containers!)
        if (this.store.selectedEdgeId) {
            const edge = d.edges.find(e => e.id === this.store.selectedEdgeId);
            const geom = this.edgeGeomCache.get(this.store.selectedEdgeId);
            if (edge && geom) {
                const r = 6 / zoom;
                const color = edge.color || '#94a3b8';
                const sw = edge.strokeWidth || 2;
                const dash = getStrokeDashArray(edge.lineStyle, sw);
                const key = this.colorToKey(color);

                // 2a. Elevated visible highlight + crisp path + wide hit stroke so edges passing behind containers stay editable
                const elevG = svgEl('g', { 'data-edge-id': edge.id });
                elevG.appendChild(svgEl('path', {
                    d: geom.d,
                    fill: 'none',
                    stroke: 'transparent',
                    'stroke-width': Math.max(18 / zoom, sw + 10),
                    class: 'nm-edge-hit'
                }));
                elevG.appendChild(svgEl('path', {
                    d: geom.d,
                    fill: 'none',
                    stroke: 'var(--accent)',
                    'stroke-width': sw + 5 / zoom,
                    opacity: 0.36,
                    'pointer-events': 'none'
                }));
                const topPathAttrs = {
                    d: geom.d,
                    fill: 'none',
                    stroke: color,
                    'stroke-width': sw,
                    'stroke-dasharray': dash,
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    'pointer-events': 'none'
                };
                if (edge.arrowType === 'forward' || edge.arrowType === 'both') {
                    topPathAttrs['marker-end'] = `url(#nm-arrow-end-${key})`;
                }
                if (edge.arrowType === 'backward' || edge.arrowType === 'both') {
                    topPathAttrs['marker-start'] = `url(#nm-arrow-start-${key})`;
                }
                elevG.appendChild(svgEl('path', topPathAttrs));
                this.layerOverlay.appendChild(elevG);

                if (edge.curveType === 'orthogonal') {
                    // 2b. Orthogonal Direct Segment Dragging (wide segment hit line + centered capsule drag bars)
                    const segs = geom.orthoSegments || [];
                    for (const seg of segs) {
                        const screenLen = seg.length * zoom;
                        const cursor = seg.orientation === 'h' ? 'ns-resize' : 'ew-resize';
                        const inset = Math.min(seg.length * 0.22, 11 / zoom);
                        let x1 = seg.a.x, y1 = seg.a.y, x2 = seg.b.x, y2 = seg.b.y;
                        if (seg.orientation === 'h') {
                            const dir = x2 >= x1 ? 1 : -1;
                            x1 += dir * inset;
                            x2 -= dir * inset;
                        } else {
                            const dir = y2 >= y1 ? 1 : -1;
                            y1 += dir * inset;
                            y2 -= dir * inset;
                        }

                        // Invisible wide drag hit target along segment
                        if (screenLen >= 16) {
                            this.layerOverlay.appendChild(svgEl('line', {
                                x1, y1, x2, y2,
                                stroke: 'transparent',
                                'stroke-width': Math.max(16 / zoom, 10),
                                'data-ortho-seg-index': seg.index,
                                style: `cursor:${cursor}`
                            }));
                        }

                        // Refined capsule drag handle at midpoint when segment screen length >= 36px
                        if (screenLen >= 36) {
                            const isHoriz = seg.orientation === 'h';
                            const pillW = (isHoriz ? 24 : 9) / zoom;
                            const pillH = (isHoriz ? 9 : 24) / zoom;
                            const pillG = svgEl('g', {
                                class: 'nm-ortho-seg-handle',
                                'data-ortho-seg-index': seg.index,
                                style: `cursor:${cursor}`
                            });
                            pillG.appendChild(svgEl('rect', {
                                x: seg.midX - pillW / 2,
                                y: seg.midY - pillH / 2,
                                width: pillW,
                                height: pillH,
                                rx: 4.5 / zoom,
                                fill: this.getThemeVar('--bg-surface') || '#0f172a',
                                stroke: '#38bdf8',
                                'stroke-width': 1.6 / zoom
                            }));
                            // Subtle center grip line
                            if (isHoriz) {
                                pillG.appendChild(svgEl('line', {
                                    x1: seg.midX - 6 / zoom, y1: seg.midY,
                                    x2: seg.midX + 6 / zoom, y2: seg.midY,
                                    stroke: '#38bdf8', 'stroke-width': 1.5 / zoom, 'stroke-linecap': 'round', 'pointer-events': 'none'
                                }));
                            } else {
                                pillG.appendChild(svgEl('line', {
                                    x1: seg.midX, y1: seg.midY - 6 / zoom,
                                    x2: seg.midX, y2: seg.midY + 6 / zoom,
                                    stroke: '#38bdf8', 'stroke-width': 1.5 / zoom, 'stroke-linecap': 'round', 'pointer-events': 'none'
                                }));
                            }
                            this.layerOverlay.appendChild(pillG);
                        }
                    }

                    // Existing corner waypoint handles (smaller subtle circles so they complement segment drag bars)
                    (geom.waypoints || []).forEach((wp, idx) => {
                        this.layerOverlay.appendChild(svgEl('circle', {
                            cx: wp.x, cy: wp.y, r: 4.8 / zoom,
                            fill: '#f59e0b',
                            stroke: '#ffffff',
                            'stroke-width': 1.6 / zoom,
                            style: 'cursor:move',
                            'data-waypoint-index': idx,
                            'data-waypoint-edge-id': edge.id
                        }));
                    });
                } else {
                    // 2c. Straight / Bezier: Ghost '+' insert handles (hidden on short <44px segments or <18px from handles!)
                    const anchors = [geom.startPoint, ...(geom.waypoints || []), geom.endPoint];
                    for (const mid of geom.segmentMidpoints || []) {
                        const segA = anchors[mid.insertIndex];
                        const segB = anchors[mid.insertIndex + 1];
                        const segScreenLen = (segA && segB) ? Math.hypot(segB.x - segA.x, segB.y - segA.y) * zoom : 999;
                        if (segScreenLen < 44) continue;

                        let tooClose = false;
                        for (const pt of anchors) {
                            if (Math.hypot(mid.x - pt.x, mid.y - pt.y) * zoom < 18) {
                                tooClose = true;
                                break;
                            }
                        }
                        if (tooClose) continue;

                        const plusG = svgEl('g', {
                            'data-insert-waypoint-index': mid.insertIndex,
                            style: 'cursor:copy',
                            opacity: 0.85
                        });
                        plusG.appendChild(svgEl('circle', {
                            cx: mid.x, cy: mid.y, r: 7.5 / zoom,
                            fill: this.getThemeVar('--bg-surface') || '#0f172a',
                            stroke: '#38bdf8',
                            'stroke-width': 1.5 / zoom,
                            'stroke-dasharray': `${2 / zoom} ${2 / zoom}`
                        }));
                        const arm = 3.2 / zoom;
                        plusG.appendChild(svgEl('path', {
                            d: `M ${mid.x - arm} ${mid.y} H ${mid.x + arm} M ${mid.x} ${mid.y - arm} V ${mid.y + arm}`,
                            stroke: '#38bdf8',
                            'stroke-width': 1.6 / zoom,
                            'stroke-linecap': 'round',
                            'pointer-events': 'none'
                        }));
                        this.layerOverlay.appendChild(plusG);
                    }

                    // Existing draggable waypoint handles (with expanded touch hit circles)
                    const wpHitR = (this.isCoarsePointer() ? 18 : 10) / zoom;
                    (geom.waypoints || []).forEach((wp, idx) => {
                        const wg = svgEl('g', {
                            style: 'cursor:move',
                            'data-waypoint-index': idx,
                            'data-waypoint-edge-id': edge.id
                        });
                        wg.appendChild(svgEl('circle', { cx: wp.x, cy: wp.y, r: wpHitR, fill: 'transparent' }));
                        wg.appendChild(svgEl('circle', {
                            cx: wp.x, cy: wp.y, r: 6.5 / zoom,
                            fill: '#f59e0b',
                            stroke: '#ffffff',
                            'stroke-width': 2 / zoom
                        }));
                        this.layerOverlay.appendChild(wg);
                    });
                }

                // 2d. Source & Target endpoint handles on top (with expanded touch hit circles)
                const endHitR = (this.isCoarsePointer() ? 18 : 10) / zoom;
                const srcEndG = svgEl('g', { style: 'cursor:grab', 'data-edge-end': 'source' });
                srcEndG.appendChild(svgEl('circle', { cx: geom.startPoint.x, cy: geom.startPoint.y, r: endHitR, fill: 'transparent' }));
                srcEndG.appendChild(svgEl('circle', { cx: geom.startPoint.x, cy: geom.startPoint.y, r, fill: '#38bdf8', stroke: '#ffffff', 'stroke-width': 2 / zoom }));
                this.layerOverlay.appendChild(srcEndG);

                const tgtEndG = svgEl('g', { style: 'cursor:grab', 'data-edge-end': 'target' });
                tgtEndG.appendChild(svgEl('circle', { cx: geom.endPoint.x, cy: geom.endPoint.y, r: endHitR, fill: 'transparent' }));
                tgtEndG.appendChild(svgEl('circle', { cx: geom.endPoint.x, cy: geom.endPoint.y, r, fill: '#818cf8', stroke: '#ffffff', 'stroke-width': 2 / zoom }));
                this.layerOverlay.appendChild(tgtEndG);
            }
        }

        // 3. Active Edge Drawing Preview
        if (this.interaction?.type === 'drawEdge') {
            const inter = this.interaction;
            const endX = inter.hoverTargetAnchor ? inter.hoverTargetAnchor.x : inter.currX;
            const endY = inter.hoverTargetAnchor ? inter.hoverTargetAnchor.y : inter.currY;
            const color = inter.forbidden ? '#ef4444' : '#38bdf8';
            const key = this.colorToKey(color);

            this.layerOverlay.appendChild(svgEl('line', {
                x1: inter.sourceAnchor.x, y1: inter.sourceAnchor.y,
                x2: endX, y2: endY,
                stroke: color,
                'stroke-width': 2.4 / zoom,
                'stroke-dasharray': inter.forbidden ? `${6 / zoom} ${4 / zoom}` : `${4 / zoom} ${3 / zoom}`,
                'marker-end': `url(#nm-arrow-end-${key})`,
                'pointer-events': 'none'
            }));

            if (inter.hoverTargetAnchor) {
                this.layerOverlay.appendChild(svgEl('circle', {
                    cx: endX, cy: endY, r: 6 / zoom,
                    fill: color, stroke: '#fff', 'stroke-width': 2 / zoom, 'pointer-events': 'none'
                }));
            }
        }

        // 4. Perimeter hover indicator in Edge mode
        if (!this.interaction && this.hoverPortHint && (this.store.tool === 'edge' || this.pendingEdgeSource)) {
            this.layerOverlay.appendChild(svgEl('circle', {
                cx: this.hoverPortHint.x,
                cy: this.hoverPortHint.y,
                r: 5.5 / zoom,
                fill: '#38bdf8',
                stroke: '#fff',
                'stroke-width': 1.8 / zoom,
                'pointer-events': 'none'
            }));
        }

        // 5. Orthogonal Magnetic Alignment Guides (hidden when Ctrl disables snap)
        if (this.alignmentGuides && this.alignmentGuides.length > 0) {
            for (const gLine of this.alignmentGuides) {
                const lineAttrs = gLine.orientation === 'v'
                    ? { x1: gLine.coord, y1: gLine.from, x2: gLine.coord, y2: gLine.to }
                    : { x1: gLine.from, y1: gLine.coord, x2: gLine.to, y2: gLine.coord };
                this.layerOverlay.appendChild(svgEl('line', {
                    ...lineAttrs,
                    stroke: '#38bdf8',
                    'stroke-width': 1.25 / zoom,
                    'stroke-dasharray': `${5 / zoom} ${4 / zoom}`,
                    opacity: 0.8,
                    'pointer-events': 'none'
                }));
            }
        }

        // 6. Shift 45° Angle Lock Pill Hint
        if (this.angleHint) {
            const label = `${this.angleHint.deg}°`;
            const fs = 11 / zoom;
            const bw = (label.length * 7 + 14) / zoom;
            const bh = 20 / zoom;
            const bx = this.angleHint.x + 12 / zoom;
            const by = this.angleHint.y - 26 / zoom;
            const hintG = svgEl('g', { 'pointer-events': 'none' });
            hintG.appendChild(svgEl('rect', {
                x: bx, y: by, width: bw, height: bh, rx: 10 / zoom,
                fill: this.getThemeVar('--bg-surface') || '#0f172a',
                stroke: '#38bdf8',
                'stroke-width': 1.2 / zoom,
                opacity: 0.94
            }));
            const txt = svgEl('text', {
                x: bx + bw / 2,
                y: by + 14 / zoom,
                'text-anchor': 'middle',
                fill: '#38bdf8',
                'font-size': fs,
                'font-weight': '700'
            });
            txt.textContent = label;
            hintG.appendChild(txt);
            this.layerOverlay.appendChild(hintG);
        }
    }

    clampActionBarToStage(bar, rawX, rawY, anchorMode = 'top') {
        const stageRect = this.stage?.getBoundingClientRect();
        if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return;
        const barW = bar.offsetWidth || 0;
        const barH = bar.offsetHeight || 0;
        const pad = 8;
        const halfW = barW / 2;
        const minX = Math.min(stageRect.width / 2, halfW + pad);
        const maxX = Math.max(stageRect.width / 2, stageRect.width - halfW - pad);
        const clampedX = Math.max(minX, Math.min(maxX, rawX));

        let clampedY = rawY;
        if (anchorMode === 'top') {
            clampedY = Math.max(barH + pad, Math.min(stageRect.height - pad, rawY));
        } else if (anchorMode === 'bottom') {
            clampedY = Math.max(pad, Math.min(stageRect.height - barH - pad, rawY));
        } else {
            clampedY = Math.max(barH / 2 + pad, Math.min(stageRect.height - barH / 2 - pad, rawY));
        }
        bar.style.left = `${Math.round(clampedX)}px`;
        bar.style.top = `${Math.round(clampedY)}px`;
    }

    renderHtmlOverlay() {
        this.htmlOverlay.replaceChildren();
        const d = this.store.diagram;
        if (!d || !this.store.isEditMode()) return;

        // Hide floating action rings during active edge drawing / endpoint dragging / pinch zoom / marquee
        if (this.interaction?.type === 'drawEdge' ||
            this.interaction?.type === 'dragEdgeEnd' ||
            this.interaction?.type === 'pinch' ||
            (this.interaction?.type === 'marquee' && this.interaction.dragged)) {
            this.closeQuickEditPopover();
            return;
        }

        // Multi-Selection Floating Batch Bar (Desktop & Mobile)
        if (this.store.hasMultiSelection()) {
            this.closeQuickEditPopover();
            const count = this.store.selectedNodeIds.size;
            const bar = document.createElement('div');
            bar.className = 'nm-multi-bar';
            bar.setAttribute('role', 'toolbar');
            bar.addEventListener('pointerdown', (ev) => ev.stopPropagation());

            const badge = document.createElement('span');
            badge.className = 'nm-multi-count';
            badge.textContent = t('multi.selectedCount', { count });
            bar.appendChild(badge);

            const addMultiBtn = (label, onClick, extraClass = '') => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `nm-ring-btn ${extraClass}`.trim();
                btn.textContent = label;
                btn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
                btn.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(ev); });
                bar.appendChild(btn);
            };

            addMultiBtn(t('multi.duplicate'), () => this.callbacks.duplicateSelectedNodes?.());
            addMultiBtn(t('multi.group'), () => this.groupSelectedNodes());
            addMultiBtn(t('ring.delete'), () => this.requestDeleteSelectedNodes(), 'nm-ring-btn-danger');
            addMultiBtn(t('multi.done'), () => this.store.clearSelection(), 'nm-ring-btn-primary');

            this.htmlOverlay.appendChild(bar);
            return;
        }

        // Selected Single Node Floating Action Ring
        if (this.store.selectedNodeId) {
            if (this._quickEditEdgeId) {
                this.closeQuickEditPopover();
            }
            const node = this.store.getScopeNodes().find(n => n.id === this.store.selectedNodeId);
            if (!node || (node.nodeType === 'sticky' && !this.store.showStickyNotes)) {
                this.closeQuickEditPopover();
                return;
            }
            if (this._quickEditNodeId && this._quickEditNodeId !== node.id) {
                this.closeQuickEditPopover();
            }
            const b = getEffectiveBox(node);
            const topCenter = this.worldToStage(b.x + b.w / 2, b.y);
            const bottomCenter = this.worldToStage(b.x + b.w / 2, b.y + b.h);

            // Req 7: In Edge tool mode, dynamically dodge whichever half (top or bottom) the cursor is near!
            const isEdgeTool = this.store.tool === 'edge' || Boolean(this.pendingEdgeSource);
            const midY = b.y + b.h / 2;
            const dodgeTop = isEdgeTool && this.lastPointerWorld && this.lastPointerWorld.y <= midY;
            const dodgeBottom = isEdgeTool && this.lastPointerWorld && this.lastPointerWorld.y > midY;

            const addBtn = (bar, label, onClick, isDanger = false, extraClass = '') => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `${isDanger ? 'nm-ring-btn nm-ring-btn-danger' : 'nm-ring-btn'} ${extraClass}`.trim();
                btn.textContent = label;
                btn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
                btn.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(ev); });
                bar.appendChild(btn);
                return btn;
            };

            if (!dodgeTop) {
                const topBar = document.createElement('div');
                topBar.className = 'nm-action-ring';
                const desiredTopY = Math.max(46, topCenter.y - 18);
                topBar.style.left = `${topCenter.x}px`;
                topBar.style.top = `${desiredTopY}px`;

                if (node.nodeType === 'container') {
                    addBtn(topBar, t('ring.focusEditContainer'), () => this.enterScopeAndFitIfNeeded(node.id, { animate: true }));
                    addBtn(topBar, node.isCollapsed ? t('ring.expandPreview') : t('ring.collapsePreview'), () => this.toggleContainerCollapse(node.id));
                    addBtn(topBar, t('ring.ungroup'), () => this.ungroupContainer(node.id));
                }

                // Edit button with hover (desktop) & long-press (mobile) Quick Shape + Font Size expansion!
                const editBtn = document.createElement('button');
                editBtn.type = 'button';
                editBtn.className = 'nm-ring-btn nm-ring-btn-edit';
                editBtn.textContent = node.nodeType === 'container' ? t('ring.containerSettings') : t('ring.edit');
                editBtn.title = t('quickEdit.editBtnHint');

                let holdTimer = null;
                let holdOpened = false;
                let holdStartX = 0;
                let holdStartY = 0;

                const clearHold = () => {
                    if (holdTimer) {
                        clearTimeout(holdTimer);
                        holdTimer = null;
                    }
                };

                editBtn.addEventListener('contextmenu', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                });

                editBtn.addEventListener('pointerenter', (ev) => {
                    if (ev.pointerType !== 'mouse') return;
                    this.cancelQuickEditCloseTimer();
                    this.openQuickEditPopover(node.id, editBtn, { pinned: false });
                });

                editBtn.addEventListener('pointerleave', (ev) => {
                    if (ev.pointerType !== 'mouse') return;
                    if (!this._quickEditPinned) {
                        this.scheduleQuickEditClose();
                    }
                });

                editBtn.addEventListener('pointerdown', (ev) => {
                    ev.stopPropagation();
                    holdOpened = false;
                    clearHold();
                    if (ev.pointerType === 'touch' || ev.pointerType === 'pen') {
                        holdStartX = ev.clientX;
                        holdStartY = ev.clientY;
                        holdTimer = setTimeout(() => {
                            holdTimer = null;
                            holdOpened = true;
                            try { navigator.vibrate?.(12); } catch {}
                            this.openQuickEditPopover(node.id, editBtn, { pinned: true });
                        }, QUICK_EDIT_HOLD_MS);
                    }
                });

                editBtn.addEventListener('pointermove', (ev) => {
                    if (holdTimer && Math.hypot(ev.clientX - holdStartX, ev.clientY - holdStartY) > 8) {
                        clearHold();
                    }
                });

                editBtn.addEventListener('pointerup', clearHold);
                editBtn.addEventListener('pointercancel', clearHold);

                editBtn.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    clearHold();
                    if (holdOpened) {
                        holdOpened = false;
                        return;
                    }
                    this.closeQuickEditPopover();
                    this.callbacks.openNodeModal?.(node.id);
                });

                topBar.appendChild(editBtn);

                if (node.nodeType !== 'sticky') {
                    addBtn(topBar, t('ring.connect'), () => this.startEdgeFromNode(node.id));
                }
                if (node.parentNodeId) {
                    addBtn(topBar, t('ring.moveUpScope'), () => this.moveNodeToParentScope(node.id));
                }
                this.htmlOverlay.appendChild(topBar);
                this.clampActionBarToStage(topBar, topCenter.x, desiredTopY, 'top');

                // Keep already-open quick edit popover aligned with the newly rendered Edit button
                if (this._quickEditEl && !this._quickEditEl.hidden && this._quickEditNodeId === node.id) {
                    this._quickEditAnchorBtn = editBtn;
                    this.positionQuickEditPopover(editBtn);
                }
            }

            if (!dodgeBottom) {
                const bottomBar = document.createElement('div');
                bottomBar.className = 'nm-action-ring nm-action-ring-bottom';
                const desiredBotY = bottomCenter.y + 18;
                bottomBar.style.left = `${bottomCenter.x}px`;
                bottomBar.style.top = `${desiredBotY}px`;

                addBtn(bottomBar, t('ring.duplicate'), () => this.callbacks.duplicateNodeTree?.(node.id));
                addBtn(bottomBar, t('ring.bringFront'), () => {
                    this.store.mutate(diag => {
                        const target = diag.nodes.find(n => n.id === node.id);
                        if (target) target.zIndex = this.store.getNextZIndex();
                    });
                });
                addBtn(bottomBar, t('ring.sendBack'), () => {
                    this.store.mutate(diag => {
                        const target = diag.nodes.find(n => n.id === node.id);
                        if (target) target.zIndex = this.store.getMinZIndex();
                    });
                });
                addBtn(bottomBar, t('ring.more'), (ev) => {
                    const r = ev.currentTarget.getBoundingClientRect();
                    this.callbacks.openNodeContextMenu?.(node.id, r.left, r.bottom + 4);
                });
                addBtn(bottomBar, t('ring.delete'), () => this.requestDeleteNode(node.id), true);
                this.htmlOverlay.appendChild(bottomBar);
                this.clampActionBarToStage(bottomBar, bottomCenter.x, desiredBotY, 'bottom');
            }
            return;
        }

        // Selected Edge Floating Action Bar (Smart Non-Overlapping Placement + Quick Edit Popover!)
        if (this.store.selectedEdgeId) {
            if (this._quickEditNodeId || (this._quickEditEdgeId && this._quickEditEdgeId !== this.store.selectedEdgeId)) {
                this.closeQuickEditPopover();
            }
            const edge = d.edges.find(e => e.id === this.store.selectedEdgeId);
            const geom = this.edgeGeomCache.get(this.store.selectedEdgeId);
            if (!edge || !geom) {
                this.closeQuickEditPopover();
                return;
            }

            const rect = this.stage?.getBoundingClientRect() || { width: 1000, height: 640 };
            const vp = this.store.getCurrentViewport();
            const isQuickEdgeOpen = Boolean(
                this._quickEditEl &&
                !this._quickEditEl.hidden &&
                this._quickEditEdgeId === edge.id &&
                this._edgeRingLockedPos
            );
            const pos = isQuickEdgeOpen
                ? this._edgeRingLockedPos
                : computeSmartEdgeToolbarPosition(
                    geom,
                    vp,
                    { width: rect.width, height: rect.height },
                    { w: 248, h: 42 },
                    Boolean(edge.label && edge.label.trim().length > 0)
                );
            const bar = document.createElement('div');
            bar.className = 'nm-action-ring nm-action-ring-center';
            bar.style.left = `${pos.x}px`;
            bar.style.top = `${pos.y}px`;

            // Enhanced Edge Edit button: Click -> full modal; Desktop hover / Mobile long-press -> Quick Edge Popover
            const edgeEditBtn = document.createElement('button');
            edgeEditBtn.type = 'button';
            edgeEditBtn.className = 'nm-ring-btn nm-ring-btn-edge-edit';
            edgeEditBtn.textContent = t('ring.edit');
            edgeEditBtn.title = t('quickEdit.edgeEditBtnHint');

            let edgeHoldTimer = null;
            let edgeHoldOpened = false;
            let edgeHoldStartX = 0;
            let edgeHoldStartY = 0;

            const clearEdgeHold = () => {
                if (edgeHoldTimer) {
                    clearTimeout(edgeHoldTimer);
                    edgeHoldTimer = null;
                }
            };

            edgeEditBtn.addEventListener('contextmenu', (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
            });

            edgeEditBtn.addEventListener('pointerenter', (ev) => {
                if (ev.pointerType !== 'mouse') return;
                this.cancelQuickEditCloseTimer();
                this.openEdgeQuickEditPopover(edge.id, edgeEditBtn, { pinned: false });
            });

            edgeEditBtn.addEventListener('pointerleave', (ev) => {
                if (ev.pointerType !== 'mouse') return;
                if (!this._quickEditPinned) {
                    this.scheduleQuickEditClose();
                }
            });

            edgeEditBtn.addEventListener('pointerdown', (ev) => {
                ev.stopPropagation();
                edgeHoldOpened = false;
                clearEdgeHold();
                if (ev.pointerType === 'touch' || ev.pointerType === 'pen') {
                    edgeHoldStartX = ev.clientX;
                    edgeHoldStartY = ev.clientY;
                    edgeHoldTimer = setTimeout(() => {
                        edgeHoldTimer = null;
                        edgeHoldOpened = true;
                        try { navigator.vibrate?.(12); } catch {}
                        this.openEdgeQuickEditPopover(edge.id, edgeEditBtn, { pinned: true });
                    }, QUICK_EDIT_HOLD_MS);
                }
            });

            edgeEditBtn.addEventListener('pointermove', (ev) => {
                if (edgeHoldTimer && Math.hypot(ev.clientX - edgeHoldStartX, ev.clientY - edgeHoldStartY) > 8) {
                    clearEdgeHold();
                }
            });

            edgeEditBtn.addEventListener('pointerup', clearEdgeHold);
            edgeEditBtn.addEventListener('pointercancel', clearEdgeHold);

            edgeEditBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                clearEdgeHold();
                if (edgeHoldOpened) {
                    edgeHoldOpened = false;
                    return;
                }
                this.closeQuickEditPopover();
                this.callbacks.openEdgeModal?.(edge.id);
            });

            bar.appendChild(edgeEditBtn);

            const addEdgeBtn = (label, onClick, isDanger = false) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = isDanger ? 'nm-ring-btn nm-ring-btn-danger' : 'nm-ring-btn';
                btn.textContent = label;
                btn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
                btn.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(ev); });
                bar.appendChild(btn);
            };

            addEdgeBtn(t('edge.resetPath'), () => this.resetEdgeWaypoints(edge.id));
            addEdgeBtn(t('ring.more'), (ev) => {
                const r = ev.currentTarget.getBoundingClientRect();
                this.callbacks.openEdgeContextMenu?.(edge.id, r.left, r.bottom + 4);
            });
            addEdgeBtn(t('ring.delete'), () => {
                this.closeQuickEditPopover();
                this.store.mutate(diag => {
                    diag.edges = diag.edges.filter(ed => ed.id !== edge.id);
                });
                this.store.clearSelection();
            }, true);

            this.htmlOverlay.appendChild(bar);
            this.clampActionBarToStage(bar, pos.x, pos.y, 'center');

            if (this._quickEditEl && !this._quickEditEl.hidden && this._quickEditEdgeId === edge.id) {
                this._quickEditAnchorBtn = edgeEditBtn;
                // Keep popover strictly locked at its snapshotted coordinates during consecutive edits!
                if (this._quickEditLockedPos) {
                    this._quickEditEl.style.left = `${this._quickEditLockedPos.left}px`;
                    this._quickEditEl.style.top = `${this._quickEditLockedPos.top}px`;
                }
            }
            return;
        }

        this.closeQuickEditPopover();
    }

    // Add child directly inside container's local coordinate space (centered nicely)
    addChildToContainer(containerId) {
        const d = this.store.diagram;
        const parent = d?.nodes.find(n => n.id === containerId && n.nodeType === 'container');
        if (!parent) return;

        const existingChildren = getDirectChildren(d.nodes, containerId);
        const col = existingChildren.length % 3;
        const row = Math.floor(existingChildren.length / 3);
        const newNode = {
            id: createUuid(),
            parentNodeId: containerId,
            nodeType: 'node',
            shape: 'rounded',
            title: t('node.defaultTitle'),
            content: '',
            imageSourceType: 'none',
            imageFileName: null,
            imageExternalUrl: null,
            imageFit: 'contain',
            posX: 40 + col * 220,
            posY: 40 + row * 120,
            width: 180,
            height: 76,
            zIndex: this.store.getNextZIndex(containerId),
            fillColor: this.getThemeVar('--node-default-fill') || '#1e293b',
            textColor: this.getThemeVar('--node-default-text') || '#f1f5f9',
            borderColor: this.getThemeVar('--node-default-border') || '#38bdf8',
            borderWidth: 2,
            borderStyle: 'solid',
            borderRadius: 8,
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

        this.store.mutate(diag => { diag.nodes.push(newNode); });
        showToast(t('container.childAdded'), 'success');
    }

    moveNodesToTargetScope(nodeIds, targetParentId) {
        const d = this.store.diagram;
        if (!d) return;
        const rawIds = Array.isArray(nodeIds) ? nodeIds : [nodeIds];
        const cleanTarget = targetParentId || null;

        if (cleanTarget) {
            const targetContainer = d.nodes.find(n => n.id === cleanTarget && n.nodeType === 'container');
            if (!targetContainer) return;
        }

        const topIds = this.filterTopLevelNodeIds(rawIds).filter(id => {
            const n = d.nodes.find(x => x.id === id);
            if (!n) return false;
            if ((n.parentNodeId || null) === cleanTarget) return false;
            if (cleanTarget && (n.id === cleanTarget || isCircularNesting(d.nodes, n.id, cleanTarget))) {
                return false;
            }
            return true;
        });

        if (topIds.length === 0) return;

        const movingSet = new Set(topIds);
        const movingNodes = topIds.map(id => d.nodes.find(x => x.id === id)).filter(Boolean);
        const internalEdges = d.edges.filter(e => movingSet.has(e.sourceNodeId) && movingSet.has(e.targetNodeId));
        const movingBox = computeNodesBoundingBox(movingNodes, internalEdges);

        const targetSiblings = getDirectChildren(d.nodes, cleanTarget).filter(s => !movingSet.has(s.id));
        let destX = 120;
        let destY = 100;
        if (targetSiblings.length > 0) {
            const sibBox = computeNodesBoundingBox(targetSiblings);
            destX = Math.round(sibBox.x + sibBox.w + 40);
            destY = Math.round(sibBox.y);
        }

        const dx = Math.round(destX - movingBox.x);
        const dy = Math.round(destY - movingBox.y);
        let nextZ = this.store.getNextZIndex(cleanTarget);
        let prunedEdges = 0;

        this.store.mutate(diag => {
            for (const id of topIds) {
                const target = diag.nodes.find(n => n.id === id);
                if (!target) continue;
                target.parentNodeId = cleanTarget;
                target.posX = Math.round(target.posX + dx);
                target.posY = Math.round(target.posY + dy);
                target.zIndex = nextZ++;
            }

            // Preserve waypoints of internal edges moved together as a batch
            if (dx !== 0 || dy !== 0) {
                for (const ed of diag.edges) {
                    if (movingSet.has(ed.sourceNodeId) && movingSet.has(ed.targetNodeId) && ed.waypointsJson) {
                        const wps = parseWaypoints(ed);
                        if (wps.length > 0) {
                            ed.waypointsJson = serializeWaypoints(wps.map(p => ({ x: p.x + dx, y: p.y + dy })));
                        }
                    }
                }
            }

            const before = diag.edges.length;
            diag.edges = diag.edges.filter(ed => {
                const s = diag.nodes.find(n => n.id === ed.sourceNodeId);
                const tg = diag.nodes.find(n => n.id === ed.targetNodeId);
                return s && tg && (s.parentNodeId || null) === (tg.parentNodeId || null);
            });
            prunedEdges = before - diag.edges.length;
        });

        if (prunedEdges > 0) {
            showToast(t('edge.crossNestingDenied'), 'warning');
        }
        showToast(t('node.movedToScope'), 'success');
    }

    moveNodeToTargetScope(nodeId, targetParentId) {
        this.moveNodesToTargetScope([nodeId], targetParentId);
    }

    moveNodeToParentScope(nodeId) {
        const d = this.store.diagram;
        const node = d?.nodes.find(n => n.id === nodeId);
        if (!node || !node.parentNodeId) return;
        const parent = d.nodes.find(n => n.id === node.parentNodeId);
        this.moveNodeToTargetScope(nodeId, parent ? (parent.parentNodeId || null) : null);
    }

    requestDeleteNode(nodeId) {
        const d = this.store.diagram;
        const node = d?.nodes.find(n => n.id === nodeId);
        if (!node) return;

        const descendants = node.nodeType === 'container' ? getDescendantIds(d.nodes, nodeId) : new Set();
        const executeDelete = () => {
            const toRemove = new Set([nodeId, ...descendants]);
            this.store.mutate(diag => {
                diag.edges = diag.edges.filter(e => !toRemove.has(e.sourceNodeId) && !toRemove.has(e.targetNodeId));
                diag.nodes = diag.nodes.filter(n => !toRemove.has(n.id));
            });
            this.store.clearSelection();
        };

        if (descendants.size > 0 && this.callbacks.confirmDeleteContainer) {
            this.callbacks.confirmDeleteContainer(descendants.size, executeDelete);
        } else {
            executeDelete();
        }
    }

    requestDeleteSelectedNodes() {
        const d = this.store.diagram;
        if (!d || !this.store.isEditMode()) return;
        const selected = this.filterTopLevelNodeIds(this.store.getSelectedNodeIds());
        if (selected.length === 0) return;
        if (selected.length === 1) {
            this.requestDeleteNode(selected[0]);
            return;
        }

        const toRemove = new Set(selected);
        let descCount = 0;
        for (const sid of selected) {
            const node = d.nodes.find(n => n.id === sid);
            if (node?.nodeType === 'container') {
                const desc = getDescendantIds(d.nodes, sid);
                for (const did of desc) {
                    if (!toRemove.has(did)) {
                        toRemove.add(did);
                        descCount++;
                    }
                }
            }
        }

        const executeDelete = () => {
            this.store.mutate(diag => {
                diag.edges = diag.edges.filter(e => !toRemove.has(e.sourceNodeId) && !toRemove.has(e.targetNodeId));
                diag.nodes = diag.nodes.filter(n => !toRemove.has(n.id));
            });
            this.store.clearSelection();
        };

        if (descCount > 0 && this.callbacks.confirmDeleteContainer) {
            this.callbacks.confirmDeleteContainer(descCount, executeDelete);
        } else {
            executeDelete();
        }
    }

    // =========================================================================
    // GROUP SELECTED NODES & UNGROUP CONTAINER (Atomic Single-Undo Operations)
    // =========================================================================
    groupSelectedNodes(explicitIds = null) {
        const d = this.store.diagram;
        if (!d || !this.store.isEditMode()) return null;

        const rawIds = explicitIds || this.store.getSelectedNodeIds();
        const scopeParentId = this.store.currentScopeParentId || null;
        const topIds = this.filterTopLevelNodeIds(rawIds).filter(id => {
            const n = d.nodes.find(x => x.id === id);
            return n && (n.parentNodeId || null) === scopeParentId;
        });

        if (topIds.length === 0) return null;
        const targets = topIds.map(id => d.nodes.find(n => n.id === id)).filter(Boolean);
        const topIdSet = new Set(topIds);
        const internalEdges = d.edges.filter(e => topIdSet.has(e.sourceNodeId) && topIdSet.has(e.targetNodeId));
        const bbox = computeNodesBoundingBox(targets, internalEdges);

        const padX = 28;
        const padY = 36;
        const containerW = Math.max(220, Math.round(bbox.w + padX * 2));
        const containerH = Math.max(140, Math.round(bbox.h + padY * 2));
        const containerX = Math.round((bbox.x + bbox.w / 2) - containerW / 2);
        const containerY = Math.round((bbox.y + bbox.h / 2) - containerH / 2);

        const newContainerId = createUuid();
        let removedCrossEdges = 0;

        this.store.mutate(diag => {
            const newContainer = {
                id: newContainerId,
                parentNodeId: scopeParentId,
                nodeType: 'container',
                shape: 'rounded',
                title: t('node.defaultContainerTitle'),
                content: '',
                imageSourceType: 'none',
                imageFileName: null,
                imageExternalUrl: null,
                imageFit: 'contain',
                posX: containerX,
                posY: containerY,
                width: containerW,
                height: containerH,
                zIndex: this.store.getNextZIndex(scopeParentId),
                fillColor: this.getThemeVar('--node-default-fill') || '#1e293b',
                textColor: this.getThemeVar('--node-default-text') || '#f1f5f9',
                borderColor: this.getThemeVar('--node-default-border') || '#38bdf8',
                borderWidth: 2,
                borderStyle: 'solid',
                borderRadius: 10,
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
            diag.nodes.push(newContainer);

            for (const id of topIds) {
                const n = diag.nodes.find(x => x.id === id);
                if (!n || isCircularNesting(diag.nodes, n.id, newContainerId)) continue;
                n.parentNodeId = newContainerId;
            }

            // Preserve internal edges (same parent = newContainerId); prune cross-level edges prohibited by schema
            const beforeEdgeCount = diag.edges.length;
            diag.edges = diag.edges.filter(ed => {
                const s = diag.nodes.find(x => x.id === ed.sourceNodeId);
                const tg = diag.nodes.find(x => x.id === ed.targetNodeId);
                return s && tg && (s.parentNodeId || null) === (tg.parentNodeId || null);
            });
            removedCrossEdges = beforeEdgeCount - diag.edges.length;
        });

        this.store.selectNode(newContainerId);
        showToast(
            removedCrossEdges > 0 ? t('multi.groupedWithPrunedEdges', { count: removedCrossEdges }) : t('multi.groupedSuccess'),
            removedCrossEdges > 0 ? 'warning' : 'success'
        );
        return newContainerId;
    }

    ungroupContainer(containerId) {
        const d = this.store.diagram;
        if (!d || !this.store.isEditMode()) return;
        const group = d.nodes.find(n => n.id === containerId && n.nodeType === 'container');
        if (!group) return;

        const targetParentId = group.parentNodeId || null;
        const directKids = getDirectChildren(d.nodes, group.id);
        const directKidIds = directKids.map(k => k.id);
        const kidIdSet = new Set(directKidIds);
        const wasInsideGroup = this.store.currentScopeParentId === group.id;

        // Compute offset so released children remain visually anchored at the group's exact center
        let dx = 0;
        let dy = 0;
        if (directKids.length > 0) {
            const internalEdges = d.edges.filter(e => kidIdSet.has(e.sourceNodeId) && kidIdSet.has(e.targetNodeId));
            const kidsBox = computeNodesBoundingBox(directKids, internalEdges);
            const groupCenterX = group.posX + group.width / 2;
            const groupCenterY = group.posY + group.height / 2;
            const kidsCenterX = kidsBox.x + kidsBox.w / 2;
            const kidsCenterY = kidsBox.y + kidsBox.h / 2;
            dx = Math.round(groupCenterX - kidsCenterX);
            dy = Math.round(groupCenterY - kidsCenterY);
        }

        let nextZ = this.store.getNextZIndex(targetParentId);

        this.store.mutate(diag => {
            // 1. Reparent direct children to group's parent (preserving any nested sub-containers intact!)
            for (const kid of diag.nodes) {
                if (kid.parentNodeId === group.id) {
                    kid.parentNodeId = targetParentId;
                    kid.posX += dx;
                    kid.posY += dy;
                    kid.zIndex = nextZ++;
                }
            }

            // 2. Shift waypoints of edges between released direct children by exact same (dx, dy)
            if (dx !== 0 || dy !== 0) {
                for (const ed of diag.edges) {
                    if (kidIdSet.has(ed.sourceNodeId) && kidIdSet.has(ed.targetNodeId) && ed.waypointsJson) {
                        const wps = parseWaypoints(ed);
                        if (wps.length > 0) {
                            ed.waypointsJson = serializeWaypoints(wps.map(p => ({ x: p.x + dx, y: p.y + dy })));
                        }
                    }
                }
            }

            // 3. Remove edges directly attached to the group container itself (prevent dangling edges)
            diag.edges = diag.edges.filter(e => e.sourceNodeId !== group.id && e.targetNodeId !== group.id);

            // 4. Remove the now-empty group container
            diag.nodes = diag.nodes.filter(n => n.id !== group.id);
        });

        if (wasInsideGroup) {
            this.store.setScope(targetParentId);
        }

        // Select all released elements immediately so user can move or re-group them
        if (directKidIds.length > 0) {
            this.store.selectNodes(directKidIds);
        } else {
            this.store.clearSelection();
        }
        showToast(t('multi.ungroupedSuccess'), 'success');
    }

    // =========================================================================
    // ACTION RING QUICK EDIT POPOVER (Shape + Font Size, Zero Modal, Full Undo)
    // =========================================================================
    cancelQuickEditCloseTimer() {
        if (this._quickEditCloseTimer) {
            clearTimeout(this._quickEditCloseTimer);
            this._quickEditCloseTimer = null;
        }
    }

    scheduleQuickEditClose(delayMs = 260) {
        this.cancelQuickEditCloseTimer();
        this._quickEditCloseTimer = setTimeout(() => {
            this._quickEditCloseTimer = null;
            if (!this._quickEditPinned) {
                this.closeQuickEditPopover();
            }
        }, delayMs);
    }

    closeQuickEditPopover() {
        this.cancelQuickEditCloseTimer();
        const hadLockedRing = Boolean(this._edgeRingLockedPos);
        this._quickEditNodeId = null;
        this._quickEditEdgeId = null;
        this._quickEditPinned = false;
        this._quickEditAnchorBtn = null;
        this._quickEditLockedPos = null;
        this._edgeRingLockedPos = null;
        if (this._quickEditEl) {
            this._quickEditEl.hidden = true;
            this._quickEditEl.replaceChildren();
        }
        if (hadLockedRing && this.store.selectedEdgeId) {
            this.renderHtmlOverlay();
        }
    }

    ensureQuickEditPopover() {
        if (this._quickEditEl && document.body.contains(this._quickEditEl)) {
            return this._quickEditEl;
        }
        const el = document.createElement('div');
        el.id = 'nm-quick-edit-popover';
        el.className = 'nm-quick-edit-popover';
        el.hidden = true;
        el.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        el.addEventListener('click', (ev) => ev.stopPropagation());
        el.addEventListener('pointerenter', (ev) => {
            if (ev.pointerType === 'mouse') this.cancelQuickEditCloseTimer();
        });
        el.addEventListener('pointerleave', (ev) => {
            if (ev.pointerType === 'mouse' && !this._quickEditPinned) {
                this.scheduleQuickEditClose();
            }
        });
        document.body.appendChild(el);
        this._quickEditEl = el;
        return el;
    }

    buildShapeGlyphSvg(shape) {
        const svg = svgEl('svg', { viewBox: '0 0 24 18', width: 22, height: 16, 'aria-hidden': 'true' });
        const attrs = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 };
        if (shape === 'rect') {
            svg.appendChild(svgEl('rect', { x: 2.5, y: 2.5, width: 19, height: 13, rx: 0, ...attrs }));
        } else if (shape === 'rounded') {
            svg.appendChild(svgEl('rect', { x: 2.5, y: 2.5, width: 19, height: 13, rx: 4, ...attrs }));
        } else if (shape === 'ellipse') {
            svg.appendChild(svgEl('ellipse', { cx: 12, cy: 9, rx: 9.5, ry: 6.5, ...attrs }));
        } else if (shape === 'diamond') {
            svg.appendChild(svgEl('polygon', { points: '12,2 22,9 12,16 2,9', ...attrs }));
        } else {
            svg.appendChild(svgEl('rect', { x: 2.5, y: 2.5, width: 19, height: 13, rx: 6.5, ...attrs }));
        }
        return svg;
    }

    openQuickEditPopover(nodeId, anchorBtn, { pinned = false } = {}) {
        const d = this.store.diagram;
        if (!d || !this.store.isEditMode()) return;
        const node = d.nodes.find(n => n.id === nodeId);
        if (!node) return;

        this.cancelQuickEditCloseTimer();
        this._quickEditNodeId = nodeId;
        this._quickEditEdgeId = null;
        this._quickEditLockedPos = null;
        this._edgeRingLockedPos = null;
        this._quickEditPinned = Boolean(pinned || this._quickEditPinned);
        this._quickEditAnchorBtn = anchorBtn;

        const pop = this.ensureQuickEditPopover();
        pop.replaceChildren();

        const isSticky = node.nodeType === 'sticky';

        // Upper strip: Shape Picker (5 visual shapes, available for both regular nodes and containers; hidden for sticky notes)
        if (!isSticky) {
            const shapeSec = document.createElement('div');
            shapeSec.className = 'nm-quick-edit-section';

            const shapeTitle = document.createElement('div');
            shapeTitle.className = 'nm-quick-edit-label';
            shapeTitle.textContent = t('node.shape');
            shapeSec.appendChild(shapeTitle);

            const shapeRow = document.createElement('div');
            shapeRow.className = 'nm-quick-shape-row';

            const currentShape = node.shape === 'container' ? 'rounded' : (node.shape || 'rounded');
            const shapes = [
                ['rect', 'node.shapeRect'],
                ['rounded', 'node.shapeRounded'],
                ['ellipse', 'node.shapeEllipse'],
                ['diamond', 'node.shapeDiamond'],
                ['pill', 'node.shapePill']
            ];

            for (const [val, labelKey] of shapes) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'nm-quick-shape-btn' + (currentShape === val ? ' is-active' : '');
                btn.title = t(labelKey);
                btn.setAttribute('aria-label', t(labelKey));
                btn.setAttribute('aria-pressed', String(currentShape === val));
                btn.appendChild(this.buildShapeGlyphSvg(val));
                btn.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    this.store.mutate(diag => {
                        const target = diag.nodes.find(x => x.id === nodeId);
                        if (target) target.shape = val;
                    });
                    // Keep popover live & refresh active highlight
                    if (this._quickEditAnchorBtn && document.body.contains(this._quickEditAnchorBtn)) {
                        this.openQuickEditPopover(nodeId, this._quickEditAnchorBtn, { pinned: this._quickEditPinned });
                    }
                });
                shapeRow.appendChild(btn);
            }

            shapeSec.appendChild(shapeRow);
            pop.appendChild(shapeSec);
        }

        // Lower strip: Font Size (A- / Input / A+ + Quick Presets)
        const fontSec = document.createElement('div');
        fontSec.className = 'nm-quick-edit-section';

        const fontTitle = document.createElement('div');
        fontTitle.className = 'nm-quick-edit-label';
        fontTitle.textContent = t('node.fontSize');
        fontSec.appendChild(fontTitle);

        const currFont = Math.max(8, Math.min(200, Number(node.fontSize) || 14));
        const applyFontSize = (nextVal) => {
            const clamped = Math.max(8, Math.min(200, Math.round(Number(nextVal) || 14)));
            const currentNode = this.store.diagram?.nodes.find(x => x.id === nodeId);
            if (!currentNode || currentNode.fontSize === clamped) return;
            this.store.mutate(diag => {
                const target = diag.nodes.find(x => x.id === nodeId);
                if (target) target.fontSize = clamped;
            });
            if (this._quickEditAnchorBtn && document.body.contains(this._quickEditAnchorBtn)) {
                this.openQuickEditPopover(nodeId, this._quickEditAnchorBtn, { pinned: this._quickEditPinned });
            }
        };

        const fontCtrlRow = document.createElement('div');
        fontCtrlRow.className = 'nm-quick-font-row';

        const decBtn = document.createElement('button');
        decBtn.type = 'button';
        decBtn.className = 'nm-btn nm-btn-sm nm-quick-font-step';
        decBtn.textContent = 'A-';
        decBtn.title = t('node.fontSmaller');
        decBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            applyFontSize(currFont - 2);
        });

        const sizeInput = document.createElement('input');
        sizeInput.type = 'number';
        sizeInput.className = 'nm-input nm-input-sm nm-quick-font-input';
        sizeInput.min = '8';
        sizeInput.max = '200';
        sizeInput.value = String(currFont);
        sizeInput.setAttribute('aria-label', t('node.fontSize'));
        sizeInput.addEventListener('change', () => applyFontSize(sizeInput.value));
        sizeInput.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') {
                ev.preventDefault();
                applyFontSize(sizeInput.value);
            }
        });

        const incBtn = document.createElement('button');
        incBtn.type = 'button';
        incBtn.className = 'nm-btn nm-btn-sm nm-quick-font-step';
        incBtn.textContent = 'A+';
        incBtn.title = t('node.fontLarger');
        incBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            applyFontSize(currFont + 2);
        });

        fontCtrlRow.append(decBtn, sizeInput, incBtn);
        fontSec.appendChild(fontCtrlRow);

        const presetsRow = document.createElement('div');
        presetsRow.className = 'nm-quick-font-presets';
        for (const sz of QUICK_FONT_PRESETS) {
            const pBtn = document.createElement('button');
            pBtn.type = 'button';
            pBtn.className = 'nm-quick-preset-btn' + (currFont === sz ? ' is-active' : '');
            pBtn.textContent = String(sz);
            pBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                applyFontSize(sz);
            });
            presetsRow.appendChild(pBtn);
        }
        fontSec.appendChild(presetsRow);
        pop.appendChild(fontSec);

        this.positionQuickEditPopover(anchorBtn);
    }

    buildEdgeCurveGlyphSvg(curveType) {
        const svg = svgEl('svg', { viewBox: '0 0 28 16', width: 24, height: 14, 'aria-hidden': 'true' });
        const attrs = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
        if (curveType === 'straight') {
            svg.appendChild(svgEl('path', { d: 'M 3 13 L 25 3', ...attrs }));
        } else if (curveType === 'orthogonal') {
            svg.appendChild(svgEl('path', { d: 'M 3 13 H 14 V 3 H 25', ...attrs }));
        } else {
            svg.appendChild(svgEl('path', { d: 'M 3 13 C 12 13, 16 3, 25 3', ...attrs }));
        }
        return svg;
    }

    buildEdgeLineStyleGlyphSvg(lineStyle) {
        const svg = svgEl('svg', { viewBox: '0 0 32 10', width: 26, height: 10, 'aria-hidden': 'true' });
        const attrs = { x1: 2, y1: 5, x2: 30, y2: 5, stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round' };
        if (lineStyle === 'dashed') {
            attrs['stroke-dasharray'] = '6 4';
        } else if (lineStyle === 'dotted') {
            attrs['stroke-dasharray'] = '1.5 4.5';
        }
        svg.appendChild(svgEl('line', attrs));
        return svg;
    }

    openEdgeQuickEditPopover(edgeId, anchorBtn, { pinned = false, preserveLockedPosition = false } = {}) {
        const d = this.store.diagram;
        if (!d || !this.store.isEditMode()) return;
        const edge = d.edges.find(e => e.id === edgeId);
        if (!edge) return;

        this.cancelQuickEditCloseTimer();
        const isSameEdgeAlreadyLocked = Boolean(
            preserveLockedPosition &&
            this._quickEditEdgeId === edgeId &&
            this._quickEditLockedPos &&
            this._quickEditEl &&
            !this._quickEditEl.hidden
        );

        this._quickEditNodeId = null;
        this._quickEditEdgeId = edgeId;
        this._quickEditPinned = Boolean(pinned || this._quickEditPinned);
        this._quickEditAnchorBtn = anchorBtn;

        if (!isSameEdgeAlreadyLocked) {
            this._quickEditLockedPos = null;
            const ringEl = anchorBtn?.closest?.('.nm-action-ring');
            if (ringEl) {
                const parsedLeft = parseFloat(ringEl.style.left);
                const parsedTop = parseFloat(ringEl.style.top);
                if (Number.isFinite(parsedLeft) && Number.isFinite(parsedTop)) {
                    this._edgeRingLockedPos = { x: parsedLeft, y: parsedTop };
                }
            }
        }

        const pop = this.ensureQuickEditPopover();
        pop.replaceChildren();

        const refreshAfterMutate = () => {
            if (this._quickEditEl && !this._quickEditEl.hidden && this._quickEditEdgeId === edgeId) {
                this.openEdgeQuickEditPopover(edgeId, this._quickEditAnchorBtn, {
                    pinned: this._quickEditPinned,
                    preserveLockedPosition: true
                });
            }
        };

        // Section 1: Curve Type (3 visual buttons)
        const curveSec = document.createElement('div');
        curveSec.className = 'nm-quick-edit-section';
        const curveTitle = document.createElement('div');
        curveTitle.className = 'nm-quick-edit-label';
        curveTitle.textContent = t('edge.curveType');
        curveSec.appendChild(curveTitle);

        const curveRow = document.createElement('div');
        curveRow.className = 'nm-quick-edge-grid-3';
        const curves = [
            ['bezier', 'edge.curveBezier', 'edge.curveBezierShort'],
            ['straight', 'edge.curveStraight', 'edge.curveStraightShort'],
            ['orthogonal', 'edge.curveOrthogonal', 'edge.curveOrthogonalShort']
        ];
        for (const [val, fullKey, shortKey] of curves) {
            const active = (edge.curveType || 'bezier') === val;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nm-quick-edge-btn' + (active ? ' is-active' : '');
            btn.title = t(fullKey);
            btn.setAttribute('aria-label', t(fullKey));
            btn.setAttribute('aria-pressed', String(active));
            btn.appendChild(this.buildEdgeCurveGlyphSvg(val));
            const txt = document.createElement('span');
            txt.textContent = t(shortKey);
            btn.appendChild(txt);
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                if (edge.curveType === val) return;
                this.store.mutate(diag => {
                    const target = diag.edges.find(x => x.id === edgeId);
                    if (target) target.curveType = val;
                });
                refreshAfterMutate();
            });
            curveRow.appendChild(btn);
        }
        curveSec.appendChild(curveRow);
        pop.appendChild(curveSec);

        // Section 2: Line Style (Solid / Dashed / Dotted)
        const styleSec = document.createElement('div');
        styleSec.className = 'nm-quick-edit-section';
        const styleTitle = document.createElement('div');
        styleTitle.className = 'nm-quick-edit-label';
        styleTitle.textContent = t('edge.lineStyle');
        styleSec.appendChild(styleTitle);

        const styleRow = document.createElement('div');
        styleRow.className = 'nm-quick-edge-grid-3';
        const styles = [
            ['solid', 'node.styleSolid'],
            ['dashed', 'node.styleDashed'],
            ['dotted', 'node.styleDotted']
        ];
        for (const [val, labelKey] of styles) {
            const active = (edge.lineStyle || 'solid') === val;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nm-quick-edge-btn' + (active ? ' is-active' : '');
            btn.title = t(labelKey);
            btn.setAttribute('aria-label', t(labelKey));
            btn.setAttribute('aria-pressed', String(active));
            btn.appendChild(this.buildEdgeLineStyleGlyphSvg(val));
            const txt = document.createElement('span');
            txt.textContent = t(labelKey);
            btn.appendChild(txt);
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                if (edge.lineStyle === val) return;
                this.store.mutate(diag => {
                    const target = diag.edges.find(x => x.id === edgeId);
                    if (target) target.lineStyle = val;
                });
                refreshAfterMutate();
            });
            styleRow.appendChild(btn);
        }
        styleSec.appendChild(styleRow);
        pop.appendChild(styleSec);

        // Section 3: Arrow Direction (Forward / Backward / Both / None + Flip Endpoints)
        const arrowSec = document.createElement('div');
        arrowSec.className = 'nm-quick-edit-section';
        const arrowTitle = document.createElement('div');
        arrowTitle.className = 'nm-quick-edit-label';
        arrowTitle.textContent = t('edge.arrowType');
        arrowSec.appendChild(arrowTitle);

        const arrowRow = document.createElement('div');
        arrowRow.className = 'nm-quick-edge-arrow-row';
        const arrows = [
            ['forward', '→', 'edge.arrowForward'],
            ['backward', '←', 'edge.arrowBackward'],
            ['both', '↔', 'edge.arrowBoth'],
            ['none', '—', 'edge.arrowNone']
        ];
        for (const [val, sym, labelKey] of arrows) {
            const active = (edge.arrowType || 'forward') === val;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'nm-quick-arrow-btn' + (active ? ' is-active' : '');
            btn.textContent = sym;
            btn.title = t(labelKey);
            btn.setAttribute('aria-label', t(labelKey));
            btn.setAttribute('aria-pressed', String(active));
            btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                if (edge.arrowType === val) return;
                this.store.mutate(diag => {
                    const target = diag.edges.find(x => x.id === edgeId);
                    if (target) target.arrowType = val;
                });
                refreshAfterMutate();
            });
            arrowRow.appendChild(btn);
        }

        // Extra convenience button: Flip source/target endpoints
        const flipBtn = document.createElement('button');
        flipBtn.type = 'button';
        flipBtn.className = 'nm-quick-arrow-btn';
        flipBtn.textContent = '⇄';
        flipBtn.title = t('ctx.reverseEdge');
        flipBtn.setAttribute('aria-label', t('ctx.reverseEdge'));
        flipBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.store.mutate(diag => {
                const ed = diag.edges.find(x => x.id === edgeId);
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
            });
            refreshAfterMutate();
        });
        arrowRow.appendChild(flipBtn);

        arrowSec.appendChild(arrowRow);
        pop.appendChild(arrowSec);

        if (isSameEdgeAlreadyLocked && this._quickEditLockedPos) {
            pop.hidden = false;
            pop.style.left = `${this._quickEditLockedPos.left}px`;
            pop.style.top = `${this._quickEditLockedPos.top}px`;
            pop.style.visibility = '';
        } else {
            const snapped = this.positionEdgeQuickEditPopoverSmart(edgeId, anchorBtn);
            if (snapped) {
                this._quickEditLockedPos = snapped;
            }
        }
    }

    positionEdgeQuickEditPopoverSmart(edgeId, anchorBtn) {
        if (!this._quickEditEl || !anchorBtn) return null;
        const pop = this._quickEditEl;
        const btnRect = anchorBtn.getBoundingClientRect();
        const ringEl = anchorBtn.closest?.('.nm-action-ring');
        const ringRect = ringEl ? ringEl.getBoundingClientRect() : btnRect;
        const stageRect = this.stage?.getBoundingClientRect() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

        const pad = 10;
        const gap = 18;
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        pop.style.left = '0px';
        pop.style.top = '0px';
        pop.style.visibility = 'hidden';
        pop.hidden = false;

        const popRect = pop.getBoundingClientRect();
        const popW = popRect.width || 262;
        const popH = popRect.height || 184;

        // Gather screen-space sample points of selected edge & neighboring visible edges
        const selectedPts = [];
        const otherPts = [];
        let edgeMinX = btnRect.left;
        let edgeMaxX = btnRect.right;
        let edgeMinY = btnRect.top;
        let edgeMaxY = btnRect.bottom;

        const toClient = (wx, wy) => {
            const st = this.worldToStage(wx, wy);
            return { x: stageRect.left + st.x, y: stageRect.top + st.y };
        };

        const selGeom = this.edgeGeomCache.get(edgeId);
        if (selGeom) {
            const rawSamples = Array.isArray(selGeom.samples) && selGeom.samples.length > 0
                ? selGeom.samples
                : [selGeom.startPoint, selGeom.endPoint].filter(Boolean);
            edgeMinX = Infinity;
            edgeMaxX = -Infinity;
            edgeMinY = Infinity;
            edgeMaxY = -Infinity;
            const step = Math.max(1, Math.floor(rawSamples.length / 28));
            for (let i = 0; i < rawSamples.length; i += step) {
                const cp = toClient(rawSamples[i].x, rawSamples[i].y);
                selectedPts.push(cp);
                if (cp.x < edgeMinX) edgeMinX = cp.x;
                if (cp.x > edgeMaxX) edgeMaxX = cp.x;
                if (cp.y < edgeMinY) edgeMinY = cp.y;
                if (cp.y > edgeMaxY) edgeMaxY = cp.y;
            }
            const lastRaw = rawSamples[rawSamples.length - 1];
            if (lastRaw) {
                const cp = toClient(lastRaw.x, lastRaw.y);
                selectedPts.push(cp);
                if (cp.x < edgeMinX) edgeMinX = cp.x;
                if (cp.x > edgeMaxX) edgeMaxX = cp.x;
                if (cp.y < edgeMinY) edgeMinY = cp.y;
                if (cp.y > edgeMaxY) edgeMaxY = cp.y;
            }
        }

        for (const [eid, g] of this.edgeGeomCache.entries()) {
            if (eid === edgeId || !g) continue;
            const rawSamples = Array.isArray(g.samples) && g.samples.length > 0
                ? g.samples
                : [g.startPoint, g.endPoint].filter(Boolean);
            const step = Math.max(1, Math.floor(rawSamples.length / 10));
            for (let i = 0; i < rawSamples.length; i += step) {
                const cp = toClient(rawSamples[i].x, rawSamples[i].y);
                if (cp.x >= -40 && cp.x <= vw + 40 && cp.y >= -40 && cp.y <= vh + 40) {
                    otherPts.push(cp);
                }
            }
        }

        const clampLeft = (x) => Math.max(pad, Math.min(vw - popW - pad, x));
        const clampTop = (y) => Math.max(pad, Math.min(vh - popH - pad, y));

        const btnCx = btnRect.left + btnRect.width / 2;
        const btnCy = btnRect.top + btnRect.height / 2;
        const ringTop = ringRect.top;
        const ringBottom = ringRect.bottom;

        // Candidate placements: upward default first, then pushed clear of edge top, then below & side offsets
        const rawCandidates = [
            { name: 'up-center', left: btnCx - popW / 2, top: ringTop - popH - gap, bias: 0 },
            { name: 'up-clear-edge', left: btnCx - popW / 2, top: Math.min(ringTop, edgeMinY) - popH - (gap + 4), bias: 1.5 },
            { name: 'up-left', left: edgeMinX - popW - gap, top: ringTop - popH - 12, bias: 4 },
            { name: 'up-right', left: edgeMaxX + gap, top: ringTop - popH - 12, bias: 4 },
            { name: 'down-center', left: btnCx - popW / 2, top: ringBottom + gap, bias: 5 },
            { name: 'down-clear-edge', left: btnCx - popW / 2, top: Math.max(ringBottom, edgeMaxY) + (gap + 4), bias: 6 },
            { name: 'side-left', left: Math.min(ringRect.left, edgeMinX) - popW - gap, top: btnCy - popH / 2, bias: 7 },
            { name: 'side-right', left: Math.max(ringRect.right, edgeMaxX) + gap, top: btnCy - popH / 2, bias: 7 },
            { name: 'down-left', left: edgeMinX - popW - gap, top: ringBottom + 12, bias: 8 },
            { name: 'down-right', left: edgeMaxX + gap, top: ringBottom + 12, bias: 8 }
        ];

        const rectsOverlapArea = (a, b) => {
            const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
            const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
            return ox * oy;
        };

        let best = null;
        let bestScore = Infinity;

        for (const cand of rawCandidates) {
            const left = clampLeft(cand.left);
            const top = clampTop(cand.top);
            const box = { left, top, right: left + popW, bottom: top + popH };
            const hitMargin = 8;

            let score = cand.bias;

            // Penalize if clamping pushed the popover onto the action ring itself
            const ringOverlap = rectsOverlapArea(box, {
                left: ringRect.left - 4,
                top: ringRect.top - 4,
                right: ringRect.right + 4,
                bottom: ringRect.bottom + 4
            });
            if (ringOverlap > 0) {
                score += 600 + ringOverlap * 0.1;
            }

            // Heavy penalty for covering the selected edge
            for (const pt of selectedPts) {
                if (pt.x >= box.left - hitMargin && pt.x <= box.right + hitMargin &&
                    pt.y >= box.top - hitMargin && pt.y <= box.bottom + hitMargin) {
                    score += 36;
                }
            }

            // Moderate penalty for covering other visible edges
            for (const pt of otherPts) {
                if (pt.x >= box.left - 4 && pt.x <= box.right + 4 &&
                    pt.y >= box.top - 4 && pt.y <= box.bottom + 4) {
                    score += 6;
                }
            }

            // Slight distance penalty so popover stays comfortably reachable from the Edit button
            const popCx = left + popW / 2;
            const popCy = top + popH / 2;
            score += Math.hypot(popCx - btnCx, popCy - btnCy) * 0.025;

            if (score < bestScore) {
                bestScore = score;
                best = { left: Math.round(left), top: Math.round(top) };
            }
        }

        const chosen = best || { left: Math.round(clampLeft(btnCx - popW / 2)), top: Math.round(clampTop(ringTop - popH - gap)) };
        pop.style.left = `${chosen.left}px`;
        pop.style.top = `${chosen.top}px`;
        pop.style.visibility = '';
        return chosen;
    }

    positionQuickEditPopover(anchorBtn) {
        if (!this._quickEditEl || !anchorBtn) return;
        const pop = this._quickEditEl;
        const rect = anchorBtn.getBoundingClientRect();
        const pad = 8;
        const gap = 8;
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        pop.style.left = '0px';
        pop.style.top = '0px';
        pop.style.visibility = 'hidden';
        pop.hidden = false;

        const popRect = pop.getBoundingClientRect();
        const popW = popRect.width || 226;
        const popH = popRect.height || 130;

        let left = rect.left + rect.width / 2 - popW / 2;
        if (left < pad) left = pad;
        if (left + popW > vw - pad) left = Math.max(pad, vw - popW - pad);

        // Prefer above the Edit button; auto-flip below when near top viewport edge
        const spaceAbove = rect.top - pad - gap;
        const spaceBelow = vh - rect.bottom - pad - gap;
        let top;
        if (spaceAbove >= popH || spaceAbove >= spaceBelow) {
            top = Math.max(pad, rect.top - popH - gap);
        } else {
            top = Math.min(vh - popH - pad, rect.bottom + gap);
        }

        pop.style.left = `${Math.round(left)}px`;
        pop.style.top = `${Math.round(top)}px`;
        pop.style.visibility = '';
    }
}
