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

const MAX_EXPORT_PREVIEW_DEPTH = 8;
const MAX_PNG_DIMENSION = 8192;
const MAX_PNG_PIXELS = 32_000_000;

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

function safeFileName(title, ext) {
    const cleaned = String(title || 'nodemind')
        .replace(/[\\/:*?"<>|]+/g, '_')
        .trim()
        .slice(0, 80) || 'nodemind';
    return `${cleaned}.${ext}`;
}

export function exportDiagramJson(storeOrDiagram) {
    const d = storeOrDiagram?.diagram ? storeOrDiagram.diagram : storeOrDiagram;
    if (!d) return;

    if (storeOrDiagram?.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    const payload = {
        schemaVersion: '2.0',
        exportedAt: new Date().toISOString(),
        theme,
        language: getLang(),
        title: d.title,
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
        nodes: d.nodes,
        edges: d.edges
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    triggerDownload(blob, safeFileName(d.title, 'json'));
    showToast(t('export.jsonDone'), 'success');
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
 * - Respects full fontSize (10px-72px) and dynamic container header height.
 * - For PNG mode (`stripUnsafeExternalImages = true`), replaces non-CORS external image URLs
 *   with a clean vector placeholder so canvas.toBlob() NEVER fails with SecurityError!
 */
export async function buildStandaloneSvgPayload(storeOrDiagram, { stripUnsafeExternalImages = false } = {}) {
    const isStore = Boolean(storeOrDiagram?.diagram);
    const d = isStore ? storeOrDiagram.diagram : storeOrDiagram;
    if (!d) return null;

    const shareToken = isStore ? storeOrDiagram.shareToken : null;
    const scopeParentId = isStore ? (storeOrDiagram.currentScopeParentId || null) : null;

    const css = getComputedStyle(document.documentElement);
    const bgFill = d.backgroundColor || css.getPropertyValue('--bg-canvas').trim() || '#0b1120';
    const textPrimary = css.getPropertyValue('--text-primary').trim() || '#f1f5f9';
    const textMuted = css.getPropertyValue('--text-muted').trim() || '#94a3b8';
    const edgeLabelBg = css.getPropertyValue('--edge-label-bg').trim() || 'rgba(15,23,42,0.92)';

    // Exclude sticky-note markers from SVG & PNG exports (Requirement 8)
    const exportableNodes = (d.nodes || []).filter(n => n.nodeType !== 'sticky');
    const scopeNodes = getDirectChildren(exportableNodes, scopeParentId);
    const scopeNodeIds = new Set(scopeNodes.map(n => n.id));
    const scopeEdges = (d.edges || []).filter(e => scopeNodeIds.has(e.sourceNodeId) && scopeNodeIds.has(e.targetNodeId));

    const imageHrefMap = new Map();
    const corsSkippedNodeIds = new Set();
    let corsFallbackCount = 0;

    for (const node of exportableNodes) {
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
        expandBox(geom.labelX - 60, geom.labelY - 30);
        expandBox(geom.labelX + 60, geom.labelY + 30);
        if (edge.sourceNodeId === edge.targetNodeId) {
            const b = getEffectiveBox(src);
            const r = 60 + info.index * 28;
            expandBox(b.x - r, b.y - r);
            expandBox(b.x + b.w + r, b.y + b.h + r);
        }
    }

    const pad = 40;
    const vbX = Math.floor(minX - pad);
    const vbY = Math.floor(minY - pad);
    const vbW = Math.max(200, Math.ceil((maxX - minX) + pad * 2));
    const vbH = Math.max(150, Math.ceil((maxY - minY) + pad * 2));

    const defsParts = [];
    const arrowColors = new Set((d.edges || []).map(e => e.color || '#94a3b8'));
    for (const color of arrowColors) {
        const k = colorKey(color);
        defsParts.push(
            `<marker id="arrow-end-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">` +
            `<path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill="${xmlEscape(color)}" /></marker>`
        );
        defsParts.push(
            `<marker id="arrow-start-${k}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto">` +
            `<path d="M 10 1.2 L 0.8 5 L 10 8.8 z" fill="${xmlEscape(color)}" /></marker>`
        );
    }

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

    const renderTextSvg = (node, b, areaTop, areaH, textColor) => {
        if (!node.title || !node.title.trim()) return '';
        const fs = Math.max(10, Math.min(72, Number(node.fontSize) || 14));
        const lh = fs * 1.3;
        const hPad = node.shape === 'diamond' ? b.w * 0.28 : (node.shape === 'ellipse' ? b.w * 0.16 : 12);
        const lines = wrapTextLines(node.title, Math.max(28, b.w - hPad * 2), fs, Math.max(1, Math.floor((areaH - 6) / lh)));
        const totalH = lines.length * lh;
        const startY = areaTop + (areaH - totalH) / 2 + fs * 0.85;
        const tspans = lines.map((ln, idx) =>
            `<tspan x="${b.x + b.w / 2}" dy="${idx === 0 ? 0 : lh}">${xmlEscape(ln)}</tspan>`
        ).join('');
        return `<text x="${b.x + b.w / 2}" y="${startY}" text-anchor="middle" fill="${xmlEscape(textColor)}" font-size="${fs}" font-weight="500" font-family="Inter, Noto Sans TC, sans-serif">${tspans}</text>`;
    };

    const renderEdgeSvg = (edge, geom) => {
        const color = edge.color || '#94a3b8';
        const sw = edge.strokeWidth || 2;
        const dash = getStrokeDashArray(edge.lineStyle, sw);
        const k = colorKey(color);
        const attrs = [
            `d="${geom.d}"`,
            `fill="none"`,
            `stroke="${xmlEscape(color)}"`,
            `stroke-width="${sw}"`,
            `stroke-linecap="round"`,
            `stroke-linejoin="round"`
        ];
        if (dash) attrs.push(`stroke-dasharray="${dash}"`);
        if (edge.arrowType === 'forward' || edge.arrowType === 'both') attrs.push(`marker-end="url(#arrow-end-${k})"`);
        if (edge.arrowType === 'backward' || edge.arrowType === 'both') attrs.push(`marker-start="url(#arrow-start-${k})"`);

        let labelSvg = '';
        if (edge.label && edge.label.trim()) {
            const textW = measureTextWidth(edge.label, 12);
            const boxW = textW + 16;
            const boxH = 22;
            labelSvg =
                `<rect x="${geom.labelX - boxW / 2}" y="${geom.labelY - boxH / 2}" width="${boxW}" height="${boxH}" rx="5" fill="${xmlEscape(edgeLabelBg)}" stroke="${xmlEscape(color)}" stroke-width="0.9" />` +
                `<text x="${geom.labelX}" y="${geom.labelY + 4}" text-anchor="middle" fill="${xmlEscape(textPrimary)}" font-size="12" font-weight="500" font-family="Inter, Noto Sans TC, sans-serif">${xmlEscape(edge.label)}</text>`;
        }
        return `<g><path ${attrs.join(' ')} />${labelSvg}</g>`;
    };

    const renderNodeSvg = (node, depth = 0, visited = new Set()) => {
        const b = getEffectiveBox(node);
        const fill = (!node.fillColor || node.fillColor === 'transparent' || node.fillColor === 'none') ? 'none' : node.fillColor;
        const stroke = node.borderStyle === 'none' ? 'none' : (node.borderColor || '#38bdf8');
        const sw = node.borderStyle === 'none' ? 0 : (node.borderWidth ?? 2);
        const dash = getStrokeDashArray(node.borderStyle, sw);
        const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';
        const textColor = node.textColor || textPrimary;

        // Container Node: Expanded -> Nested standard <svg viewBox>; hide redundant default "群組容器" text!
        if (node.nodeType === 'container') {
            const directKids = getDirectChildren(exportableNodes, node.id);
            const totalDesc = getDescendantIds(exportableNodes, node.id).size;

            if (!node.isCollapsed && depth < MAX_EXPORT_PREVIEW_DEPTH && !visited.has(node.id)) {
                const nextVisited = new Set(visited);
                nextVisited.add(node.id);
                const r = Math.min(node.borderRadius ?? 8, b.w / 2, b.h / 2);
                const hasCustomTitle = !isDefaultContainerPlaceholderTitle(node.title);
                const headerFs = Math.max(10, Math.min(72, Number(node.fontSize) || 14));
                const headerH = hasCustomTitle ? Math.min(b.h * 0.48, Math.max(30, headerFs * 1.45 + 10)) : 8;
                const innerX = b.x + 6;
                const innerY = b.y + headerH + (hasCustomTitle ? 4 : 0);
                const innerW = Math.max(20, b.w - 12);
                const innerH = Math.max(16, b.h - headerH - (hasCustomTitle ? 10 : 12));

                let innerSvgStr = '';
                if (directKids.length > 0) {
                    const childIds = new Set(directKids.map(c => c.id));
                    const childEdges = (d.edges || []).filter(e => childIds.has(e.sourceNodeId) && childIds.has(e.targetNodeId));
                    const bbox = computeNodesBoundingBox(directKids, childEdges);
                    const childById = new Map(directKids.map(c => [c.id, c]));
                    const childPar = groupParallelEdges(childEdges);

                    const cEdgesSvg = childEdges.map(ce => {
                        const cs = childById.get(ce.sourceNodeId);
                        const ct = childById.get(ce.targetNodeId);
                        if (!cs || !ct) return '';
                        return renderEdgeSvg(ce, computeEdgeGeometry(ce, cs, ct, childPar.get(ce.id)));
                    }).join('');

                    const cNodesSvg = directKids
                        .slice()
                        .sort((a, c) => (a.zIndex || 0) - (c.zIndex || 0))
                        .map(k => renderNodeSvg(k, depth + 1, nextVisited))
                        .join('');

                    innerSvgStr = `<svg x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" viewBox="${bbox.x} ${bbox.y} ${bbox.w} ${bbox.h}" preserveAspectRatio="xMidYMid meet">${cEdgesSvg}${cNodesSvg}</svg>`;
                }

                const headerSvg = hasCustomTitle
                    ? `<line x1="${b.x}" y1="${b.y + headerH}" x2="${b.x + b.w}" y2="${b.y + headerH}" stroke="${xmlEscape(stroke === 'none' ? '#64748b' : stroke)}" stroke-width="1" opacity="0.45" />` +
                      `<text x="${b.x + 12}" y="${b.y + headerH / 2 + headerFs * 0.35}" fill="${xmlEscape(textColor)}" font-size="${headerFs}" font-weight="600" font-family="Inter, Noto Sans TC, sans-serif">${xmlEscape(node.title)}</text>`
                    : '';

                return `<g>` +
                    `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${r}" ry="${r}" fill="${xmlEscape(fill)}" stroke="${xmlEscape(stroke)}" stroke-width="${sw}"${dashAttr} />` +
                    headerSvg +
                    `<rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" rx="${Math.max(2, r - 3)}" fill="rgba(15,23,42,0.22)" />` +
                    innerSvgStr +
                    `</g>`;
            }

            let badgeSvg = '';
            if (node.showChildBadge !== false) {
                const badgeText = `▣ ${totalDesc}`;
                const badgeW = Math.max(36, measureTextWidth(badgeText, 10.5) + 12);
                const badgeH = 18;
                const bx = b.x + b.w - badgeW - 6;
                const by = b.y + b.h - badgeH - 6;
                badgeSvg =
                    `<rect x="${bx}" y="${by}" width="${badgeW}" height="${badgeH}" rx="9" fill="rgba(56,189,248,0.2)" stroke="rgba(56,189,248,0.55)" stroke-width="1" />` +
                    `<text x="${bx + badgeW / 2}" y="${by + 12.5}" text-anchor="middle" fill="${xmlEscape(textColor)}" font-size="10.5" font-weight="600" font-family="Inter, Noto Sans TC, sans-serif">${xmlEscape(badgeText)}</text>`;
            }

            return `<g>${renderShapeSvg(node, b, fill, stroke, sw, dashAttr)}${renderTextSvg(node, b, b.y, b.h, textColor)}${badgeSvg}</g>`;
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
                const clipId = `clip-${depth}-${node.id.replace(/[^a-zA-Z0-9]/g, '')}`;
                defsParts.push(`<clipPath id="${clipId}"><rect x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" rx="${r}" ry="${r}" /></clipPath>`);
                const ratio = node.imageFit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet';
                parts.push(`<image href="${xmlEscape(imgHref)}" x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" preserveAspectRatio="${ratio}" clip-path="url(#${clipId})" />`);
            } else {
                // Safe vector placeholder for non-CORS external images during PNG export
                parts.push(`<rect x="${b.x + imgPad}" y="${b.y + imgPad}" width="${imgW}" height="${imgH}" rx="${r}" ry="${r}" fill="rgba(148,163,184,0.12)" stroke="rgba(148,163,184,0.4)" stroke-dasharray="4 3" />`);
                parts.push(`<text x="${b.x + imgPad + imgW / 2}" y="${b.y + imgPad + imgH / 2 + 4}" text-anchor="middle" fill="${xmlEscape(textMuted)}" font-size="11" font-family="Inter, Noto Sans TC, sans-serif">IMG</text>`);
            }
            textTop = b.y + imgPad + imgH;
            textH = Math.max(20, b.y + b.h - textTop);
        }

        parts.push(renderTextSvg(node, b, textTop, textH, textColor));
        return `<g>${parts.join('')}</g>`;
    };

    const edgeSvgs = scopeEdges.map(edge => {
        const src = scopeById.get(edge.sourceNodeId);
        const tgt = scopeById.get(edge.targetNodeId);
        if (!src || !tgt) return '';
        return renderEdgeSvg(edge, computeEdgeGeometry(edge, src, tgt, scopePar.get(edge.id)));
    }).join('\n  ');

    const nodeSvgs = scopeNodes
        .slice()
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
        .map(n => renderNodeSvg(n, 0, new Set()))
        .join('\n  ');

    const svgSource = `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">\n` +
        `  <defs>\n    ${defsParts.join('\n    ')}\n  </defs>\n` +
        `  <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${xmlEscape(bgFill)}" />\n` +
        `  ${edgeSvgs}\n` +
        `  ${nodeSvgs}\n` +
        `</svg>`;

    return { svgSource, vbW, vbH, bgFill, title: d.title, corsFallbackCount };
}

export async function exportDiagramSvg(storeOrDiagram) {
    const isStore = Boolean(storeOrDiagram?.diagram);
    if (isStore && storeOrDiagram.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const res = await buildStandaloneSvgPayload(storeOrDiagram, { stripUnsafeExternalImages: false });
    if (!res) return;

    const blob = new Blob([res.svgSource], { type: 'image/svg+xml;charset=utf-8' });
    triggerDownload(blob, safeFileName(res.title, 'svg'));

    if (res.corsFallbackCount > 0) {
        showToast(t('export.svgCorsWarn'), 'warning', 5200);
    } else {
        showToast(t('export.svgDone'), 'success');
    }
}

export async function exportDiagramToPng(storeOrDiagram, { scale = 2 } = {}) {
    const isStore = Boolean(storeOrDiagram?.diagram);
    if (isStore && storeOrDiagram.isDirty) {
        showToast(t('export.unsavedNotice'), 'warning');
    }

    const res = await buildStandaloneSvgPayload(storeOrDiagram, { stripUnsafeExternalImages: true });
    if (!res) return;

    let effectiveScale = Math.max(1, Number(scale) || 2);
    let outW = Math.round(res.vbW * effectiveScale);
    let outH = Math.round(res.vbH * effectiveScale);
    let scaledDown = false;

    if (outW > MAX_PNG_DIMENSION || outH > MAX_PNG_DIMENSION) {
        const ratio = Math.min(MAX_PNG_DIMENSION / outW, MAX_PNG_DIMENSION / outH);
        effectiveScale *= ratio;
        outW = Math.max(1, Math.round(res.vbW * effectiveScale));
        outH = Math.max(1, Math.round(res.vbH * effectiveScale));
        scaledDown = true;
    }
    if (outW * outH > MAX_PNG_PIXELS) {
        const ratio = Math.sqrt(MAX_PNG_PIXELS / (outW * outH));
        effectiveScale *= ratio;
        outW = Math.max(1, Math.round(res.vbW * effectiveScale));
        outH = Math.max(1, Math.round(res.vbH * effectiveScale));
        scaledDown = true;
    }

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

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = res.bgFill || '#0b1120';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);

        const pngBlob = await new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
                if (blob) resolve(blob);
                else reject(new Error('PNG_BLOB_FAILED'));
            }, 'image/png');
        });

        triggerDownload(pngBlob, safeFileName(res.title, 'png'));
        if (res.corsFallbackCount > 0) {
            showToast(t('export.pngCorsWarn'), 'warning', 5200);
        } else if (scaledDown) {
            showToast(t('export.pngScaledWarn'), 'warning', 4500);
        } else {
            showToast(t('export.pngDone'), 'success');
        }
    } catch {
        showToast(t('export.pngFailed'), 'error');
    } finally {
        URL.revokeObjectURL(svgUrl);
    }
}
