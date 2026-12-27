import { t, getLang } from './i18n.js';
import { apiRequest, showToast } from './api.js';
import {
    getEffectiveBox,
    groupParallelEdges,
    computeEdgeGeometry,
    getStrokeDashArray,
    wrapTextLines,
    measureTextWidth,
    getDescendantIds,
    getDirectChildren,
    computeNodesBoundingBox
} from './geometry.js';

// High runaway-only protection cap (never truncates realistic trees; paired with ancestor-chain cycle detection)
const MAX_SAFE_TREE_DEPTH = 256;
const MAX_PNG_DIMENSION = 8192;
const MAX_PNG_PIXELS = 48_000_000;
const EXPORT_FONT_FAMILY = 'Inter, "Noto Sans TC", "Microsoft JhengHei", system-ui, -apple-system, sans-serif';

function xmlEscape(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function colorKey(color) {
    return String(color || 'default').replace(/[^a-zA-Z0-9]/g, '_');
}

function resolveCssValue(val, css, fallback) {
    const raw = String(val ?? '').trim();
    if (!raw) return fallback;
    const m = /^var\(\s*(--[a-zA-Z0-9-_]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(raw);
    if (m) {
        const resolved = css ? css.getPropertyValue(m[1]).trim() : '';
        return resolved || (m[2] ? m[2].trim() : fallback);
    }
    return raw;
}

function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFileSegment(raw, fallback = 'nodemind', maxLen = 64) {
    const cleaned = String(raw || '')
        .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
        .replace(/\s+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, maxLen);
    return cleaned || fallback;
}

function resolveScopeContext(storeOrDiagram, scope = 'all') {
    const isStore = Boolean(storeOrDiagram?.diagram);
    const d = isStore ? storeOrDiagram.diagram : storeOrDiagram;
    const activeScopeId = isStore ? (storeOrDiagram.currentScopeParentId || null) : null;
    const effectiveScope = scope === 'current' ? 'current' : 'all';
    const rootParentId = effectiveScope === 'current' ? activeScopeId : null;

    let scopeTitle = null;
    if (effectiveScope === 'current') {
        if (activeScopeId && d?.nodes) {
            const sc = d.nodes.find(n => n.id === activeScopeId);
            scopeTitle = (sc?.title || '').trim() || t('node.defaultContainerTitle');
        } else {
            scopeTitle = t('breadcrumb.root');
        }
    }

    return {
        isStore,
        d,
        shareToken: isStore ? storeOrDiagram.shareToken : (storeOrDiagram?.shareToken || null),
        effectiveScope,
        rootParentId,
        scopeTitle
    };
}

export function buildExportFileName(diagramTitle, ext, { scope = 'all', scopeTitle = null } = {}) {
    const base = sanitizeFileSegment(diagramTitle, 'nodemind', 72);
    if (scope === 'current') {
        const scopeSeg = sanitizeFileSegment(scopeTitle, 'root', 32);
        return `${base}_${scopeSeg}_current.${ext}`;
    }
    return `${base}.${ext}`;
}

/**
 * Pure JSON payload builder (exported for unit tests & direct JSON download).
 * - scope === 'all': exports full multi-level diagram (all nodes including stickies, all edges).
 * - scope === 'current': exports ONLY direct children & edges of currentScopeParentId,
 *   normalizing exported nodes' parentNodeId to null so the JSON can be re-imported cleanly as a standalone diagram.
 */
export function buildExportJsonPayload(storeOrDiagram, { scope = 'all' } = {}) {
    const ctx = resolveScopeContext(storeOrDiagram, scope);
    const d = ctx.d;
    if (!d) return null;

    const theme = typeof document !== 'undefined'
        ? (document.documentElement.getAttribute('data-theme') || 'dark')
        : 'dark';

    let outNodes;
    let outEdges;
    let outTitle = d.title || 'NodeMind';

    if (ctx.effectiveScope === 'current') {
        const directNodes = getDirectChildren(d.nodes || [], ctx.rootParentId);
        const directIds = new Set(directNodes.map(n => n.id));
        // Normalize parentNodeId -> null so re-importing never encounters dangling parent references
        outNodes = directNodes.map(n => ({
            ...n,
            parentNodeId: null
        }));
        outEdges = (d.edges || [])
            .filter(e => directIds.has(e.sourceNodeId) && directIds.has(e.targetNodeId))
            .map(e => ({ ...e }));

        if (ctx.rootParentId && ctx.scopeTitle) {
            const combined = `${outTitle} - ${ctx.scopeTitle}`;
            outTitle = combined.length > 120 ? combined.slice(0, 120) : combined;
        }
    } else {
        outNodes = d.nodes || [];
        outEdges = d.edges || [];
    }

    const payload = {
        schemaVersion: '2.1',
        exportedAt: new Date().toISOString(),
        exportScope: ctx.effectiveScope,
        exportScopeTitle: ctx.scopeTitle,
        theme,
        language: getLang(),
        title: outTitle,
        description: d.description,
        backgroundColor: d.backgroundColor,
        gridEnabled: d.gridEnabled,
        gridSnapEnabled: d.gridSnapEnabled,
        gridSize: d.gridSize,
        gridStyle: d.gridStyle,
        defaultEdgeCurve: d.defaultEdgeCurve,
        defaultEdgeLineStyle: d.defaultEdgeLineStyle,
        defaultEdgeArrowType: d.defaultEdgeArrowType,
        viewportX: d.viewportX,
        viewportY: d.viewportY,
        viewportZoom: d.viewportZoom,
        nodes: outNodes,
        edges: outEdges
    };

    return {
        payload,
        fileName: buildExportFileName(d.title, 'json', { scope: ctx.effectiveScope, scopeTitle: ctx.scopeTitle })
    };
}

export function exportDiagramJson(storeOrDiagram, { scope = 'all' } = {}) {
    const built = buildExportJsonPayload(storeOrDiagram, { scope });
    if (!built) return;

    if (storeOrDiagram?.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const blob = new Blob([JSON.stringify(built.payload, null, 2)], { type: 'application/json;charset=utf-8' });
    triggerDownload(blob, built.fileName);
    showToast(scope === 'current' ? t('export.jsonCurrentDone') : t('export.jsonDone'), 'success');
}

async function fetchExternalAsDataUri(url) {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

function isDefaultContainerPlaceholderTitle(title) {
    const clean = (title || '').trim();
    return !clean || clean === '群組容器' || clean === 'Group Container' || clean === '容器';
}

/**
 * Core shared standalone SVG builder used by BOTH SVG export AND PNG rasterization!
 * - Automatically excludes all sticky-note marker objects (`nodeType === 'sticky'`).
 * - Supports `scope: 'all'` (starts at root, arbitrarily deep recursion with ancestor-chain cycle detection)
 *   and `scope: 'current'` (exports ONLY direct nodes & edges of `currentScopeParentId`, keeping containers single-level).
 * - Supports `includeCollapsed: true` (when `scope === 'all'`) to expand collapsed containers during export WITHOUT mutating store state.
 * - Uses pure `<g clip-path><g transform="translate(...) scale(...)">` affine transforms instead of nested `<svg viewBox>`,
 *   preventing Chromium SVG->Canvas multi-level nested viewport clipping bugs while keeping 100% vector crispness at 10+ levels.
 * - Guarantees globally unique `<clipPath>` & `<marker>` IDs (`nm-exp-{seq}-...`) and zero unresolved `var(--...)` CSS variables.
 */
export async function buildStandaloneSvgPayload(
    storeOrDiagram,
    { stripUnsafeExternalImages = false, scope = 'all', includeCollapsed = false } = {}
) {
    const ctx = resolveScopeContext(storeOrDiagram, scope);
    const d = ctx.d;
    if (!d) return null;

    const effectiveScope = ctx.effectiveScope;
    const expandAllCollapsed = effectiveScope === 'all' && Boolean(includeCollapsed);
    const shareToken = ctx.shareToken;
    const scopeParentId = ctx.rootParentId;

    const css = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
    const isLightTheme = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light';
    const bgFill = resolveCssValue(d.backgroundColor, css, resolveCssValue('var(--bg-canvas)', css, isLightTheme ? '#f8fafc' : '#0b1120'));
    const textPrimary = resolveCssValue('var(--text-primary)', css, isLightTheme ? '#0f172a' : '#f1f5f9');
    const textMuted = resolveCssValue('var(--text-muted)', css, '#94a3b8');
    const edgeLabelBg = resolveCssValue('var(--edge-label-bg)', css, isLightTheme ? 'rgba(255,255,255,0.95)' : 'rgba(15,23,42,0.92)');
    const defaultEdgeColor = resolveCssValue('var(--edge-default-color)', css, '#94a3b8');
    const defaultBorderColor = resolveCssValue('var(--node-default-border)', css, '#38bdf8');
    const innerStageFill = isLightTheme ? 'rgba(15,23,42,0.035)' : 'rgba(15,23,42,0.16)';

    // Exclude sticky-note markers from SVG & PNG exports
    const exportableNodes = (d.nodes || []).filter(n => n.nodeType !== 'sticky');
    const scopeNodes = getDirectChildren(exportableNodes, scopeParentId);
    const scopeNodeIds = new Set(scopeNodes.map(n => n.id));
    const scopeEdges = (d.edges || []).filter(e => scopeNodeIds.has(e.sourceNodeId) && scopeNodeIds.has(e.targetNodeId));

    // Only pre-fetch images that belong to nodes actually eligible for rendering in this export
    const imageCandidateNodes = effectiveScope === 'current' ? scopeNodes : exportableNodes;
    const imageHrefMap = new Map();
    const corsSkippedNodeIds = new Set();
    let corsFallbackCount = 0;

    for (const node of imageCandidateNodes) {
        if (node.nodeType === 'container') continue;
        if (node.imageSourceType === 'upload' && node.imageFileName) {
            try {
                const q = shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : '';
                const res = await apiRequest(`/api/diagrams/${d.id}/images/${encodeURIComponent(node.imageFileName)}/data-uri${q}`, { skipAuthRedirect: true });
                if (res?.dataUri) imageHrefMap.set(node.id, res.dataUri);
            } catch {
                // Skip missing server file
            }
        } else if (node.imageSourceType === 'url' && node.imageExternalUrl) {
            try {
                imageHrefMap.set(node.id, await fetchExternalAsDataUri(node.imageExternalUrl));
            } catch {
                corsFallbackCount++;
                if (stripUnsafeExternalImages) {
                    corsSkippedNodeIds.add(node.id);
                } else {
                    imageHrefMap.set(node.id, node.imageExternalUrl);
                }
            }
        }
    }

    const baseBox = computeNodesBoundingBox(scopeNodes, scopeEdges);
    let minX = baseBox.x;
    let minY = baseBox.y;
    let maxX = baseBox.x + baseBox.w;
    let maxY = baseBox.y + baseBox.h;

    const expandBox = (x, y) => {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    };

    const scopeById = new Map(scopeNodes.map(n => [n.id, n]));
    const scopePar = groupParallelEdges(scopeEdges);
    for (const edge of scopeEdges) {
        const src = scopeById.get(edge.sourceNodeId);
        const tgt = scopeById.get(edge.targetNodeId);
        if (!src || !tgt) continue;
        const info = scopePar.get(edge.id) || { index: 0, count: 1 };
        const geom = computeEdgeGeometry(edge, src, tgt, info);
        expandBox(geom.labelX - 70, geom.labelY - 30);
        expandBox(geom.labelX + 70, geom.labelY + 30);
        if (edge.sourceNodeId === edge.targetNodeId) {
            const b = getEffectiveBox(src);
            const r = 60 + info.index * 28;
            expandBox(b.x - r, b.y - r);
            expandBox(b.x + b.w + r, b.y + b.h + r);
        }
    }

    const pad = 44;
    const vbX = Math.floor(minX - pad);
    const vbY = Math.floor(minY - pad);
    const vbW = Math.max(200, Math.ceil((maxX - minX) + pad * 2));
    const vbH = Math.max(150, Math.ceil((maxY - minY) + pad * 2));

    let uidSeq = 0;
    const nextUid = (prefix) => `nm-exp-${++uidSeq}-${prefix}`;

    let minEffectiveFontPx = Infinity;
    let maxRenderedDepth = 0;
    let hitDepthGuard = false;

    const recordFontSize = (fs, scale) => {
        const eff = fs * scale;
        if (eff > 0 && eff < minEffectiveFontPx) {
            minEffectiveFontPx = eff;
        }
    };

    const defsParts = [];
    const markerMap = new Map();
    const ensureMarkerKey = (rawColor) => {
        const concrete = resolveCssValue(rawColor, css, defaultEdgeColor);
        const k = colorKey(concrete);
        if (!markerMap.has(k)) {
            const endId = nextUid(`arrow-end-${k}`);
            const startId = nextUid(`arrow-start-${k}`);
            defsParts.push(
                `<marker id="${endId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">` +
                `<path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill="${xmlEscape(concrete)}" /></marker>`
            );
            defsParts.push(
                `<marker id="${startId}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto">` +
                `<path d="M 10 1.2 L 0.8 5 L 10 8.8 z" fill="${xmlEscape(concrete)}" /></marker>`
            );
            markerMap.set(k, { endId, startId, concrete });
        }
        return markerMap.get(k);
    };

    const renderShapeSvg = (node, b, fill, stroke, sw, dashAttr) => {
        const shape = node.shape === 'container' ? 'rounded' : node.shape;
        if (shape === 'ellipse') {
            return `<ellipse cx="${b.x + b.w / 2}" cy="${b.y + b.h / 2}" rx="${b.w / 2}" ry="${b.h / 2}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
        }
        if (shape === 'diamond') {
            const pts = `${b.x + b.w / 2},${b.y} ${b.x + b.w},${b.y + b.h / 2} ${b.x + b.w / 2},${b.y + b.h} ${b.x},${b.y + b.h / 2}`;
            return `<polygon points="${pts}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
        }
        if (shape === 'pill') {
            const r = Math.min(b.w, b.h) / 2;
            return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${r}" ry="${r}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
        }
        if (shape === 'rect') {
            return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
        }
        const r = Math.min(node.borderRadius ?? 8, b.w / 2, b.h / 2);
        return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${r}" ry="${r}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />`;
    };

    const renderCheckBadgeSvg = (node, b) => {
        if (!node.isChecked || b.w < 34 || b.h < 28) return '';
        const size = 16;
        const inset = node.shape === 'diamond' ? Math.min(18, b.w * 0.16) : (node.shape === 'ellipse' ? 12 : 7);
        const cx = b.x + b.w - size - inset;
        const cy = b.y + b.h - size - inset;
        return `<g>` +
            `<rect x="${cx}" y="${cy}" width="${size}" height="${size}" rx="4.5" fill="#10b981" stroke="#059669" stroke-width="1.2" />` +
            `<path d="M ${cx + 3.5} ${cy + 8.3} L ${cx + 6.7} ${cy + 11.4} L ${cx + 12.6} ${cy + 4.9}" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />` +
            `</g>`;
    };

    const renderTextSvg = (node, b, areaTop, areaH, textColor, currentScale) => {
        if (!node.title || !node.title.trim()) return '';
        const fs = Math.max(8, Math.min(200, Number(node.fontSize) || 14));
        recordFontSize(fs, currentScale);
        const lh = fs * 1.28;
        const hPad = node.shape === 'diamond' ? b.w * 0.28 : (node.shape === 'ellipse' ? b.w * 0.16 : 12);
        const lines = wrapTextLines(node.title, Math.max(28, b.w - hPad * 2), fs, Math.max(1, Math.floor((areaH - 6) / lh)));
        const totalH = lines.length * lh;
        const startY = areaTop + (areaH - totalH) / 2 + fs * 0.85;
        const tspans = lines.map((ln, idx) =>
            `<tspan x="${b.x + b.w / 2}" dy="${idx === 0 ? 0 : lh}">${xmlEscape(ln)}</tspan>`
        ).join('');
        return `<text x="${b.x + b.w / 2}" y="${startY}" text-anchor="middle" fill="${xmlEscape(textColor)}" font-size="${fs}" font-weight="500" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}">${tspans}</text>`;
    };

    const renderEdgeSvg = (edge, geom, currentScale) => {
        const mk = ensureMarkerKey(edge.color || defaultEdgeColor);
        const sw = edge.strokeWidth || 2;
        const dash = getStrokeDashArray(edge.lineStyle, sw);
        const attrs = [
            `d="${geom.d}"`,
            `fill="none"`,
            `stroke="${xmlEscape(mk.concrete)}"`,
            `stroke-width="${sw}"`,
            `stroke-linecap="round"`,
            `stroke-linejoin="round"`
        ];
        if (dash) attrs.push(`stroke-dasharray="${dash}"`);
        if (edge.arrowType === 'forward' || edge.arrowType === 'both') attrs.push(`marker-end="url(#${mk.endId})"`);
        if (edge.arrowType === 'backward' || edge.arrowType === 'both') attrs.push(`marker-start="url(#${mk.startId})"`);

        let labelSvg = '';
        if (edge.label && edge.label.trim()) {
            const fs = 12;
            recordFontSize(fs, currentScale);
            const textW = measureTextWidth(edge.label, fs);
            const boxW = textW + 16;
            const boxH = 22;
            labelSvg =
                `<rect x="${geom.labelX - boxW / 2}" y="${geom.labelY - boxH / 2}" width="${boxW}" height="${boxH}" rx="5" fill="${xmlEscape(edgeLabelBg)}" stroke="${xmlEscape(mk.concrete)}" stroke-width="0.9" />` +
                `<text x="${geom.labelX}" y="${geom.labelY + 4}" text-anchor="middle" fill="${xmlEscape(textPrimary)}" font-size="${fs}" font-weight="500" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}">${xmlEscape(edge.label)}</text>`;
        }
        return `<g><path ${attrs.join(' ')} />${labelSvg}</g>`;
    };

    const renderNodeSvg = (node, depth = 0, ancestorPath = new Set(), currentScale = 1) => {
        if (depth > maxRenderedDepth) maxRenderedDepth = depth;
        const b = getEffectiveBox(node);
        const rawFill = resolveCssValue(node.fillColor, css, isLightTheme ? '#ffffff' : '#1e293b');
        const fill = (!rawFill || rawFill === 'transparent' || rawFill === 'none') ? 'none' : rawFill;
        const stroke = node.borderStyle === 'none' ? 'none' : resolveCssValue(node.borderColor, css, defaultBorderColor);
        const sw = node.borderStyle === 'none' ? 0 : (node.borderWidth ?? 2);
        const dash = getStrokeDashArray(node.borderStyle, sw);
        const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';
        const textColor = resolveCssValue(node.textColor, css, textPrimary);

        // Container Node
        if (node.nodeType === 'container') {
            const directKids = getDirectChildren(exportableNodes, node.id);
            const totalDesc = getDescendantIds(exportableNodes, node.id).size;

            // In 'current' scope, containers are ALWAYS exported as single-level cards (no child recursion).
            // In 'all' scope, expanded containers (or collapsed containers when includeCollapsed === true) recurse arbitrarily deep.
            const wantsRecurse = effectiveScope === 'all' && (!node.isCollapsed || expandAllCollapsed);
            const isCycle = ancestorPath.has(node.id);
            if (wantsRecurse && depth >= MAX_SAFE_TREE_DEPTH) {
                hitDepthGuard = true;
            }

            if (wantsRecurse && !isCycle && depth < MAX_SAFE_TREE_DEPTH) {
                const nextAncestors = new Set(ancestorPath);
                nextAncestors.add(node.id);

                const effShape = (!node.shape || node.shape === 'container') ? 'rounded' : node.shape;
                const shapedNode = { ...node, shape: effShape };
                const r = Math.min(node.borderRadius ?? 8, b.w / 2, b.h / 2);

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

                const hasCustomTitle = !isDefaultContainerPlaceholderTitle(node.title);
                const headerFs = Math.max(8, Math.min(200, Number(node.fontSize) || 14));
                const headerH = hasCustomTitle ? Math.min(frameH * 0.62, Math.max(26, headerFs * 1.25 + 8)) : 0;
                const innerX = frameX + innerPadX;
                const innerY = hasCustomTitle ? (frameY + headerH + 4) : (frameY + innerPadY);
                const innerW = Math.max(20, frameW - innerPadX * 2);
                const innerH = hasCustomTitle ? Math.max(16, frameH - headerH - innerPadY - 4) : Math.max(16, frameH - innerPadY * 2);
                const innerR = effShape === 'rect' ? 0 : Math.max(2, Math.min(r - 3, 10));

                const outerClipId = nextUid('cclip');
                defsParts.push(`<clipPath id="${outerClipId}">${renderShapeSvg(shapedNode, b, '#000', 'none', 0, '')}</clipPath>`);

                let innerTransformGroup = '';
                if (directKids.length > 0) {
                    const childIds = new Set(directKids.map(c => c.id));
                    const childEdges = (d.edges || []).filter(e => childIds.has(e.sourceNodeId) && childIds.has(e.targetNodeId));
                    const rawBbox = computeNodesBoundingBox(directKids, childEdges);
                    const padIn = 14;
                    const bbox = {
                        x: rawBbox.x - padIn,
                        y: rawBbox.y - padIn,
                        w: Math.max(60, rawBbox.w + padIn * 2),
                        h: Math.max(40, rawBbox.h + padIn * 2)
                    };

                    // Exact aspect-preserving 'xMidYMid meet' affine transform (avoids nested <svg viewBox> Chromium rasterization bugs!)
                    const vbScale = Math.min(innerW / bbox.w, innerH / bbox.h);
                    const offsetX = innerX + (innerW - bbox.w * vbScale) / 2 - bbox.x * vbScale;
                    const offsetY = innerY + (innerH - bbox.h * vbScale) / 2 - bbox.y * vbScale;
                    const nextScale = currentScale * vbScale;

                    const childById = new Map(directKids.map(c => [c.id, c]));
                    const childPar = groupParallelEdges(childEdges);

                    const cEdgesSvg = childEdges.map(ce => {
                        const cs = childById.get(ce.sourceNodeId);
                        const ct = childById.get(ce.targetNodeId);
                        if (!cs || !ct) return '';
                        return renderEdgeSvg(ce, computeEdgeGeometry(ce, cs, ct, childPar.get(ce.id)), nextScale);
                    }).join('');

                    const cNodesSvg = directKids
                        .slice()
                        .sort((a, c) => (a.zIndex || 0) - (c.zIndex || 0))
                        .map(k => renderNodeSvg(k, depth + 1, nextAncestors, nextScale))
                        .join('');

                    const innerClipId = nextUid('inner');
                    defsParts.push(`<clipPath id="${innerClipId}"><rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" rx="${innerR}" ry="${innerR}" /></clipPath>`);
                    innerTransformGroup =
                        `<g clip-path="url(#${innerClipId})">` +
                        `<g transform="translate(${offsetX.toFixed(4)} ${offsetY.toFixed(4)}) scale(${vbScale.toFixed(6)})">` +
                        `${cEdgesSvg}${cNodesSvg}` +
                        `</g></g>`;
                }

                let headerSvg = '';
                if (hasCustomTitle) {
                    recordFontSize(headerFs, currentScale);
                    const hdrClipId = nextUid('hdr');
                    const maxTitleW = Math.max(20, frameW - 16);
                    defsParts.push(`<clipPath id="${hdrClipId}"><rect x="${frameX + 8}" y="${frameY}" width="${maxTitleW}" height="${headerH}" /></clipPath>`);
                    const textX = centerTitle ? (frameX + 8 + maxTitleW / 2) : (frameX + 12);
                    const anchorAttr = centerTitle ? ' text-anchor="middle"' : '';
                    headerSvg =
                        `<line x1="${b.x}" y1="${frameY + headerH}" x2="${b.x + b.w}" y2="${frameY + headerH}" stroke="${xmlEscape(stroke === 'none' ? '#64748b' : stroke)}" stroke-width="1" opacity="0.45" />` +
                        `<text x="${textX}" y="${frameY + headerH / 2 + headerFs * 0.35}"${anchorAttr} fill="${xmlEscape(textColor)}" font-size="${headerFs}" font-weight="600" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}" clip-path="url(#${hdrClipId})">${xmlEscape(node.title)}</text>`;
                }

                const baseFillSvg = renderShapeSvg(shapedNode, b, fill, 'none', 0, '');
                const borderOverlaySvg = (stroke !== 'none' && sw > 0)
                    ? renderShapeSvg(shapedNode, b, 'none', stroke, sw, dashAttr)
                    : '';

                return `<g>` +
                    baseFillSvg +
                    `<g clip-path="url(#${outerClipId})">` +
                    headerSvg +
                    `<rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" rx="${innerR}" fill="${innerStageFill}" />` +
                    innerTransformGroup +
                    `</g>` +
                    borderOverlaySvg +
                    renderCheckBadgeSvg(node, b) +
                    `</g>`;
            }

            // Collapsed container (or any container under scope === 'current'): render as single-level node + child count badge
            let badgeSvg = '';
            if (node.showChildBadge !== false) {
                const badgeText = `▣ ${totalDesc}`;
                const badgeW = Math.max(36, measureTextWidth(badgeText, 10.5) + 12);
                const badgeH = 18;
                const bx = node.isChecked ? Math.max(b.x + 6, b.x + b.w - badgeW - 30) : (b.x + b.w - badgeW - 6);
                const by = b.y + b.h - badgeH - 6;
                badgeSvg =
                    `<rect x="${bx}" y="${by}" width="${badgeW}" height="${badgeH}" rx="9" fill="rgba(56,189,248,0.2)" stroke="rgba(56,189,248,0.55)" stroke-width="1" />` +
                    `<text x="${bx + badgeW / 2}" y="${by + 12.5}" text-anchor="middle" fill="${xmlEscape(textColor)}" font-size="10.5" font-weight="600" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}">${xmlEscape(badgeText)}</text>`;
            }

            return `<g>${renderShapeSvg(node, b, fill, stroke, sw, dashAttr)}${renderTextSvg(node, b, b.y, b.h, textColor, currentScale)}${badgeSvg}${renderCheckBadgeSvg(node, b)}</g>`;
        }

        // Normal & Image nodes
        const parts = [renderShapeSvg(node, b, fill, stroke, sw, dashAttr)];
        const hasTitle = Boolean(node.title && node.title.trim().length > 0);
        let textTop = b.y;
        let textH = b.h;
        const imgHref = imageHrefMap.get(node.id);
        if (imgHref || corsSkippedNodeIds.has(node.id)) {
            const imgPad = Math.max(2, sw);
            const imgH = hasTitle ? Math.max(24, b.h * 0.68 - imgPad) : Math.max(24, b.h - imgPad * 2);
            const imgW = Math.max(24, b.w - imgPad * 2);
            const r = node.shape === 'rect' ? 0 : Math.max(0, (node.borderRadius ?? 8) - 2);
            if (imgHref) {
                const clipId = nextUid('img');
                defsParts.push(`<clipPath id="${clipId}"><rect x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" rx="${r}" ry="${r}" /></clipPath>`);
                const ratio = node.imageFit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet';
                parts.push(`<image href="${xmlEscape(imgHref)}" x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" preserveAspectRatio="${ratio}" clip-path="url(#${clipId})" />`);
            } else {
                parts.push(`<rect x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" rx="${r}" ry="${r}" fill="rgba(148,163,184,0.12)" stroke="rgba(148,163,184,0.4)" stroke-dasharray="4 3" />`);
                parts.push(`<text x="${b.x + imgPad + imgW / 2}" y="${b.y + imgPad + imgH / 2 + 4}" text-anchor="middle" fill="${xmlEscape(textMuted)}" font-size="11" font-family="${xmlEscape(EXPORT_FONT_FAMILY)}">IMG</text>`);
            }
            textTop = b.y + imgPad + imgH;
            textH = Math.max(20, b.y + b.h - textTop);
        }

        parts.push(renderTextSvg(node, b, textTop, textH, textColor, currentScale));
        parts.push(renderCheckBadgeSvg(node, b));
        return `<g>${parts.join('')}</g>`;
    };

    const edgeSvgs = scopeEdges.map(edge => {
        const src = scopeById.get(edge.sourceNodeId);
        const tgt = scopeById.get(edge.targetNodeId);
        if (!src || !tgt) return '';
        return renderEdgeSvg(edge, computeEdgeGeometry(edge, src, tgt, scopePar.get(edge.id)), 1);
    }).join('\n  ');

    const nodeSvgs = scopeNodes
        .slice()
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
        .map(n => renderNodeSvg(n, 0, new Set(), 1))
        .join('\n  ');

    const svgSource = `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">\n` +
        `  <defs>\n    ${defsParts.join('\n    ')}\n  </defs>\n` +
        `  <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${xmlEscape(bgFill)}" />\n` +
        `  ${edgeSvgs}\n` +
        `  ${nodeSvgs}\n` +
        `</svg>`;

    return {
        svgSource,
        vbW,
        vbH,
        bgFill,
        title: d.title,
        scope: effectiveScope,
        scopeTitle: ctx.scopeTitle,
        corsFallbackCount,
        hitDepthGuard,
        minEffectiveFontPx: Number.isFinite(minEffectiveFontPx) ? minEffectiveFontPx : null,
        maxRenderedDepth
    };
}

export async function exportDiagramSvg(storeOrDiagram, { scope = 'all', includeCollapsed = false } = {}) {
    const isStore = Boolean(storeOrDiagram?.diagram);
    if (isStore && storeOrDiagram.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const res = await buildStandaloneSvgPayload(storeOrDiagram, {
        stripUnsafeExternalImages: false,
        scope,
        includeCollapsed
    });
    if (!res) return;

    const blob = new Blob([res.svgSource], { type: 'image/svg+xml;charset=utf-8' });
    triggerDownload(blob, buildExportFileName(res.title, 'svg', { scope: res.scope, scopeTitle: res.scopeTitle }));

    if (res.hitDepthGuard) {
        showToast(t('export.depthCapWarn'), 'warning', 5600);
    } else if (res.corsFallbackCount > 0) {
        showToast(t('export.svgCorsWarn'), 'warning', 5200);
    } else {
        showToast(res.scope === 'current' ? t('export.svgCurrentDone') : t('export.svgDone'), 'success');
    }
}

export function computeAdaptivePngScale(vbW, vbH, minEffectiveFontPx, baseScale = 2) {
    let desiredScale = Math.max(2, Number(baseScale) || 2);
    if (Number.isFinite(minEffectiveFontPx) && minEffectiveFontPx > 0) {
        // Boost up to 4x when nested labels shrink below ~11px on root canvas
        const boost = Math.ceil(11 / minEffectiveFontPx);
        desiredScale = Math.max(desiredScale, Math.min(4, boost));
    }

    let effectiveScale = desiredScale;
    let outW = Math.round(vbW * effectiveScale);
    let outH = Math.round(vbH * effectiveScale);
    let scaledDown = false;

    if (outW > MAX_PNG_DIMENSION || outH > MAX_PNG_DIMENSION) {
        const ratio = Math.min(MAX_PNG_DIMENSION / outW, MAX_PNG_DIMENSION / outH);
        effectiveScale *= ratio;
        outW = Math.max(1, Math.round(vbW * effectiveScale));
        outH = Math.max(1, Math.round(vbH * effectiveScale));
        scaledDown = true;
    }
    if (outW * outH > MAX_PNG_PIXELS) {
        const ratio = Math.sqrt(MAX_PNG_PIXELS / (outW * outH));
        effectiveScale *= ratio;
        outW = Math.max(1, Math.round(vbW * effectiveScale));
        outH = Math.max(1, Math.round(vbH * effectiveScale));
        scaledDown = true;
    }

    const deepestTextStillSmall = Number.isFinite(minEffectiveFontPx) && (minEffectiveFontPx * effectiveScale < 7.5);
    return { effectiveScale, outW, outH, scaledDown, deepestTextStillSmall };
}

async function rasterizeImageToPngBlob(img, vbW, vbH, bgFill, startScale) {
    const attemptScales = [];
    let cur = startScale;
    for (let i = 0; i < 4; i++) {
        const w = Math.max(1, Math.round(vbW * cur));
        const h = Math.max(1, Math.round(vbH * cur));
        attemptScales.push({ scale: cur, w, h });
        if (cur <= 1) break;
        cur = Math.max(1, cur * 0.72);
    }

    let lastErr = null;
    for (const attempt of attemptScales) {
        try {
            const canvas = document.createElement('canvas');
            canvas.width = attempt.w;
            canvas.height = attempt.h;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('CANVAS_2D_UNAVAILABLE');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.fillStyle = bgFill || '#0b1120';
            ctx.fillRect(0, 0, attempt.w, attempt.h);
            ctx.drawImage(img, 0, 0, attempt.w, attempt.h);

            const blob = await new Promise((resolve, reject) => {
                canvas.toBlob((b) => {
                    if (b) resolve(b);
                    else reject(new Error('PNG_BLOB_FAILED'));
                }, 'image/png');
            });
            return { blob, actualScale: attempt.scale, retriedDown: attempt.scale < startScale };
        } catch (err) {
            lastErr = err;
        }
    }
    throw lastErr || new Error('PNG_RENDER_FAILED');
}

export async function exportDiagramToPng(storeOrDiagram, { scale = 2, scope = 'all', includeCollapsed = false } = {}) {
    const isStore = Boolean(storeOrDiagram?.diagram);
    if (isStore && storeOrDiagram.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const res = await buildStandaloneSvgPayload(storeOrDiagram, {
        stripUnsafeExternalImages: true,
        scope,
        includeCollapsed
    });
    if (!res) return;

    const { effectiveScale, scaledDown, deepestTextStillSmall } = computeAdaptivePngScale(
        res.vbW, res.vbH, res.minEffectiveFontPx, scale
    );

    const svgBlob = new Blob([res.svgSource], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    try {
        const img = await new Promise((resolve, reject) => {
            const image = new Image();
            image.decoding = 'async';
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('PNG_RENDER_FAILED'));
            image.src = svgUrl;
        });

        const { blob: pngBlob, actualScale, retriedDown } = await rasterizeImageToPngBlob(
            img, res.vbW, res.vbH, res.bgFill, effectiveScale
        );

        triggerDownload(pngBlob, buildExportFileName(res.title, 'png', { scope: res.scope, scopeTitle: res.scopeTitle }));

        const finalDeepTextSmall = deepestTextStillSmall ||
            (Number.isFinite(res.minEffectiveFontPx) && (res.minEffectiveFontPx * actualScale < 7.5));

        if (res.hitDepthGuard) {
            showToast(t('export.depthCapWarn'), 'warning', 5600);
        } else if (res.corsFallbackCount > 0) {
            showToast(t('export.pngCorsWarn'), 'warning', 5200);
        } else if (finalDeepTextSmall && res.scope === 'all') {
            showToast(t('export.pngDeepHint'), 'info', 6200);
        } else if (scaledDown || retriedDown) {
            showToast(t('export.pngScaledWarn'), 'info', 4600);
        } else {
            showToast(res.scope === 'current' ? t('export.pngCurrentDone') : t('export.pngDone'), 'success');
        }
    } catch {
        showToast(t('export.pngFailed'), 'error');
    } finally {
        URL.revokeObjectURL(svgUrl);
    }
}
