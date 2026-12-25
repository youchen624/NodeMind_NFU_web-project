// Pure SVG Geometry, Perimeter Anchors, Flexible Waypoint Routing (Straight/Catmull-Rom Bezier/Orthogonal),
// Arc-Length Label Positioning, Hierarchy & Text Wrapping

const measureCanvas = document.createElement('canvas');
const measureCtx = measureCanvas.getContext('2d');

export function snapValue(val, gridSize, enabled, ctrlPressed) {
    if (!enabled || ctrlPressed || !gridSize || gridSize <= 1) {
        return Math.round(val);
    }
    return Math.round(val / gridSize) * gridSize;
}

// v2: Containers maintain fixed outer Width/Height whether collapsed or showing internal SVG preview!
export function getEffectiveBox(node) {
    return {
        x: node.posX,
        y: node.posY,
        w: Math.max(40, node.width),
        h: Math.max(30, node.height)
    };
}

export function getNodeCenter(node) {
    const b = getEffectiveBox(node);
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

export function getDefaultPorts(node) {
    const b = getEffectiveBox(node);
    return [
        { mode: 'top', x: b.x + b.w / 2, y: b.y, normX: 0.5, normY: 0 },
        { mode: 'right', x: b.x + b.w, y: b.y + b.h / 2, normX: 1, normY: 0.5 },
        { mode: 'bottom', x: b.x + b.w / 2, y: b.y + b.h, normX: 0.5, normY: 1 },
        { mode: 'left', x: b.x, y: b.y + b.h / 2, normX: 0, normY: 0.5 }
    ];
}

// Parse / serialize WaypointsJson safely
export function parseWaypoints(edge) {
    if (!edge || !edge.waypointsJson) return [];
    try {
        const arr = JSON.parse(edge.waypointsJson);
        if (!Array.isArray(arr)) return [];
        const pts = [];
        for (const item of arr) {
            if (item && Number.isFinite(item.x) && Number.isFinite(item.y)) {
                pts.push({ x: Number(item.x), y: Number(item.y) });
            }
        }
        return pts;
    } catch {
        return [];
    }
}

export function serializeWaypoints(points) {
    if (!points || points.length === 0) return null;
    const clean = points
        .filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))
        .map(p => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
    return clean.length > 0 ? JSON.stringify(clean) : null;
}

function intersectShapeRay(node, dx, dy) {
    const b = getEffectiveBox(node);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const rx = b.w / 2;
    const ry = b.h / 2;

    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
        return { x: b.x + b.w, y: cy, normX: 1, normY: 0.5 };
    }

    const shape = node.shape === 'container' ? 'rounded' : node.shape;

    let ix, iy;
    if (shape === 'ellipse') {
        const scale = 1 / Math.hypot(dx / rx, dy / ry);
        ix = cx + dx * scale;
        iy = cy + dy * scale;
    } else if (shape === 'diamond') {
        const scale = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry);
        ix = cx + dx * scale;
        iy = cy + dy * scale;
    } else {
        const tx = Math.abs(dx) > 1e-6 ? rx / Math.abs(dx) : Infinity;
        const ty = Math.abs(dy) > 1e-6 ? ry / Math.abs(dy) : Infinity;
        const t = Math.min(tx, ty);
        ix = cx + dx * t;
        iy = cy + dy * t;

        let r = 0;
        if (shape === 'pill') {
            r = Math.min(rx, ry);
        } else if (shape === 'rounded') {
            r = Math.min(node.borderRadius ?? 8, rx, ry);
        }

        if (r > 1) {
            const innerX = rx - r;
            const innerY = ry - r;
            const relX = ix - cx;
            const relY = iy - cy;
            if (Math.abs(relX) > innerX && Math.abs(relY) > innerY) {
                const cornerCx = cx + Math.sign(relX) * innerX;
                const cornerCy = cy + Math.sign(relY) * innerY;
                const ang = Math.atan2(iy - cornerCy, ix - cornerCx);
                ix = cornerCx + Math.cos(ang) * r;
                iy = cornerCy + Math.sin(ang) * r;
            }
        }
    }

    return {
        x: ix,
        y: iy,
        normX: Math.max(0, Math.min(1, (ix - b.x) / b.w)),
        normY: Math.max(0, Math.min(1, (iy - b.y) / b.h))
    };
}

export function projectToShapeBoundary(node, worldX, worldY) {
    const b = getEffectiveBox(node);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    return intersectShapeRay(node, worldX - cx, worldY - cy);
}

export function getAnchorPoint(node, mode, normX, normY, otherPoint) {
    const b = getEffectiveBox(node);
    switch (mode) {
        case 'top':
            return { x: b.x + b.w / 2, y: b.y };
        case 'right':
            return { x: b.x + b.w, y: b.y + b.h / 2 };
        case 'bottom':
            return { x: b.x + b.w / 2, y: b.y + b.h };
        case 'left':
            return { x: b.x, y: b.y + b.h / 2 };
        case 'custom': {
            const nx = typeof normX === 'number' ? Math.max(0, Math.min(1, normX)) : 0.5;
            const ny = typeof normY === 'number' ? Math.max(0, Math.min(1, normY)) : 0.5;
            const rawX = b.x + nx * b.w;
            const rawY = b.y + ny * b.h;
            const projected = projectToShapeBoundary(node, rawX, rawY);
            return { x: projected.x, y: projected.y };
        }
        case 'auto':
        default: {
            const cx = b.x + b.w / 2;
            const cy = b.y + b.h / 2;
            const target = otherPoint || { x: cx + 100, y: cy };
            const p = intersectShapeRay(node, target.x - cx, target.y - cy);
            return { x: p.x, y: p.y };
        }
    }
}

export function getBoundaryOutwardNormal(node, mode, pt) {
    if (mode === 'top') return { x: 0, y: -1 };
    if (mode === 'right') return { x: 1, y: 0 };
    if (mode === 'bottom') return { x: 0, y: 1 };
    if (mode === 'left') return { x: -1, y: 0 };

    const b = getEffectiveBox(node);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const shape = node.shape === 'container' ? 'rounded' : node.shape;

    if (shape === 'ellipse') {
        const rx = Math.max(1, b.w / 2);
        const ry = Math.max(1, b.h / 2);
        const gx = (pt.x - cx) / (rx * rx);
        const gy = (pt.y - cy) / (ry * ry);
        const len = Math.hypot(gx, gy);
        return len > 1e-6 ? { x: gx / len, y: gy / len } : { x: 1, y: 0 };
    }

    if (shape === 'diamond') {
        const rx = Math.max(1, b.w / 2);
        const ry = Math.max(1, b.h / 2);
        const sx = pt.x >= cx ? 1 : -1;
        const sy = pt.y >= cy ? 1 : -1;
        const gx = sx / rx;
        const gy = sy / ry;
        const len = Math.hypot(gx, gy);
        return len > 1e-6 ? { x: gx / len, y: gy / len } : { x: 1, y: 0 };
    }

    // Rectangular / rounded / pill: pick exact closest face normal
    const dLeft = Math.abs(pt.x - b.x);
    const dRight = Math.abs((b.x + b.w) - pt.x);
    const dTop = Math.abs(pt.y - b.y);
    const dBottom = Math.abs((b.y + b.h) - pt.y);
    const m = Math.min(dLeft, dRight, dTop, dBottom);
    if (m === dTop) return { x: 0, y: -1 };
    if (m === dBottom) return { x: 0, y: 1 };
    if (m === dLeft) return { x: -1, y: 0 };
    return { x: 1, y: 0 };
}

function getOutwardNormal(node, pt) {
    return getBoundaryOutwardNormal(node, 'auto', pt);
}

export function groupParallelEdges(edges) {
    const groups = new Map();
    for (const e of edges) {
        const key = e.sourceNodeId <= e.targetNodeId
            ? `${e.sourceNodeId}::${e.targetNodeId}`
            : `${e.targetNodeId}::${e.sourceNodeId}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(e.id);
    }
    const map = new Map();
    for (const ids of groups.values()) {
        ids.forEach((id, idx) => {
            map.set(id, { index: idx, count: ids.length });
        });
    }
    return map;
}

// Arc-length sampling utilities
function evalCubic(p0, c1, c2, p3, t) {
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    return {
        x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
        y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y
    };
}

function evalQuad(p0, q, p2, t) {
    const mt = 1 - t;
    return {
        x: mt * mt * p0.x + 2 * mt * t * q.x + t * t * p2.x,
        y: mt * mt * p0.y + 2 * mt * t * q.y + t * t * p2.y
    };
}

function buildArcSamples(rawPts) {
    const samples = [];
    let total = 0;
    for (let i = 0; i < rawPts.length; i++) {
        if (i > 0) {
            total += Math.hypot(rawPts[i].x - rawPts[i - 1].x, rawPts[i].y - rawPts[i - 1].y);
        }
        samples.push({ x: rawPts[i].x, y: rawPts[i].y, dist: total });
    }
    return { samples, totalLength: total };
}

export function samplePolylineAtT(samples, t) {
    if (!samples || samples.length === 0) return { x: 0, y: 0 };
    if (samples.length === 1) return { x: samples[0].x, y: samples[0].y };
    const total = samples[samples.length - 1].dist;
    if (total < 1e-4) return { x: samples[0].x, y: samples[0].y };
    const targetDist = Math.max(0, Math.min(1, t)) * total;
    for (let i = 1; i < samples.length; i++) {
        if (samples[i].dist >= targetDist) {
            const prev = samples[i - 1];
            const curr = samples[i];
            const seg = Math.max(1e-6, curr.dist - prev.dist);
            const f = (targetDist - prev.dist) / seg;
            return {
                x: prev.x + (curr.x - prev.x) * f,
                y: prev.y + (curr.y - prev.y) * f
            };
        }
    }
    const last = samples[samples.length - 1];
    return { x: last.x, y: last.y };
}

export function projectPointToSamplesT(samples, wx, wy) {
    if (!samples || samples.length < 2) return 0.5;
    const total = samples[samples.length - 1].dist;
    if (total < 1e-4) return 0.5;

    let bestDistSq = Infinity;
    let bestArc = total * 0.5;

    for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1];
        const b = samples[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lenSq = dx * dx + dy * dy;
        let f = 0;
        if (lenSq > 1e-6) {
            f = Math.max(0, Math.min(1, ((wx - a.x) * dx + (wy - a.y) * dy) / lenSq));
        }
        const px = a.x + dx * f;
        const py = a.y + dy * f;
        const dSq = (wx - px) ** 2 + (wy - py) ** 2;
        if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestArc = a.dist + (b.dist - a.dist) * f;
        }
    }

    return Math.max(0.05, Math.min(0.95, Math.round((bestArc / total) * 1000) / 1000));
}

// Find best waypoint insertion index for a point clicked on an edge
export function findInsertIndexForPoint(edgeGeom, wx, wy) {
    const anchors = [edgeGeom.startPoint, ...(edgeGeom.waypoints || []), edgeGeom.endPoint];
    if (anchors.length < 2) return 0;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < anchors.length - 1; i++) {
        const a = anchors[i];
        const b = anchors[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lenSq = dx * dx + dy * dy;
        const f = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((wx - a.x) * dx + (wy - a.y) * dy) / lenSq)) : 0;
        const px = a.x + dx * f;
        const py = a.y + dy * f;
        const dSq = (wx - px) ** 2 + (wy - py) ** 2;
        if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestIdx = i;
        }
    }
    return bestIdx;
}

// Build orthogonal 90-degree polyline passing through pts = [p1, ...waypoints, p2]
// Respects startNormal (n1) & endNormal (n2) so departure & arrival segments stay perpendicular to node faces!
function buildOrthogonalPathPoints(pts, startNormal = null, endNormal = null) {
    if (!pts || pts.length < 2) return pts || [];
    const raw = [pts[0]];
    const lastSeg = pts.length - 2;
    for (let i = 0; i <= lastSeg; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (Math.abs(a.x - b.x) > 0.5 && Math.abs(a.y - b.y) > 0.5) {
            let horizFirst;
            if (i === lastSeg && endNormal) {
                // Final segment must enter b perpendicularly along -endNormal:
                // if endNormal is vertical (top/bottom), final segment must be vertical -> go horizontal first!
                horizFirst = Math.abs(endNormal.y) >= Math.abs(endNormal.x);
            } else if (i === 0 && startNormal) {
                // First segment should leave a perpendicularly along startNormal:
                // if startNormal is horizontal (left/right), leave horizontally first!
                horizFirst = Math.abs(startNormal.x) >= Math.abs(startNormal.y);
            } else {
                horizFirst = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
            }
            if (horizFirst) {
                raw.push({ x: b.x, y: a.y });
            } else {
                raw.push({ x: a.x, y: b.y });
            }
        }
        raw.push(b);
    }
    return cleanConsecutiveDuplicates(raw, 0.5);
}

function cleanConsecutiveDuplicates(pts, tol = 0.5) {
    if (!pts || pts.length === 0) return [];
    const out = [{ x: pts[0].x, y: pts[0].y }];
    for (let i = 1; i < pts.length; i++) {
        const prev = out[out.length - 1];
        const curr = pts[i];
        if (Math.hypot(curr.x - prev.x, curr.y - prev.y) > tol || i === pts.length - 1) {
            out.push({ x: curr.x, y: curr.y });
        }
    }
    return out;
}

/**
 * Extracts horizontal/vertical segment metadata from an orthogonal polyline P = [p0, ..., pn].
 */
export function extractOrthogonalSegments(orthoPoints, tol = 0.75) {
    if (!Array.isArray(orthoPoints) || orthoPoints.length < 2) return [];
    const segments = [];
    const lastIdx = orthoPoints.length - 2;
    for (let i = 0; i <= lastIdx; i++) {
        const a = orthoPoints[i];
        const b = orthoPoints[i + 1];
        const dx = Math.abs(b.x - a.x);
        const dy = Math.abs(b.y - a.y);
        const length = Math.hypot(dx, dy);
        if (length < 0.25) continue;
        const orientation = (dy <= tol || dx >= dy) ? 'h' : 'v';
        segments.push({
            index: i,
            orientation,
            a: { x: a.x, y: a.y },
            b: { x: b.x, y: b.y },
            midX: (a.x + b.x) / 2,
            midY: (a.y + b.y) / 2,
            length,
            isFirst: i === 0,
            isLast: i === lastIdx
        });
    }
    return segments;
}

/**
 * Returns a clean mutable copy of the rendered orthogonal vertex sequence [p0, ..., pn].
 * Handles auto-routed edges (with no waypoints yet) so dragging begins seamlessly without jumping.
 */
export function materializeOrthogonalPoints(edgeGeom) {
    if (Array.isArray(edgeGeom?.orthoPoints) && edgeGeom.orthoPoints.length >= 2) {
        return cleanConsecutiveDuplicates(edgeGeom.orthoPoints, 0.25);
    }
    const pts = [edgeGeom.startPoint, ...(edgeGeom.waypoints || []), edgeGeom.endPoint];
    return buildOrthogonalPathPoints(pts);
}

/**
 * Computes updated internal waypoints when dragging orthogonal segment `segIndex` to `targetCoord`.
 * - Middle segments shift both endpoints orthogonally while adjacent segments stretch.
 * - First / last segments keep p0 / pn anchored by automatically inserting an orthogonal bend stub.
 */
export function applyOrthogonalSegmentDrag(basePoints, segIndex, targetCoord) {
    if (!Array.isArray(basePoints) || basePoints.length < 2) return [];
    const pts = basePoints.map(p => ({ x: p.x, y: p.y }));
    const n = pts.length - 1;
    if (segIndex < 0 || segIndex >= n) return pts.slice(1, -1);

    const a = pts[segIndex];
    const b = pts[segIndex + 1];
    const isHoriz = Math.abs(a.y - b.y) <= Math.abs(a.x - b.x);
    const isFirst = segIndex === 0;
    const isLast = segIndex === n - 1;

    if (isFirst && isLast) {
        // Single-segment orthogonal line [p0, p1]: insert two bends so both anchors stay pinned
        if (isHoriz) {
            return [
                { x: a.x, y: targetCoord },
                { x: b.x, y: targetCoord }
            ];
        }
        return [
            { x: targetCoord, y: a.y },
            { x: targetCoord, y: b.y }
        ];
    }

    if (isFirst) {
        // Keep p0 pinned on source node; insert orthogonal bend stub right after p0
        if (isHoriz) {
            pts[1].y = targetCoord;
            pts.splice(1, 0, { x: pts[0].x, y: targetCoord });
        } else {
            pts[1].x = targetCoord;
            pts.splice(1, 0, { x: targetCoord, y: pts[0].y });
        }
        return pts.slice(1, -1);
    }

    if (isLast) {
        // Keep pn pinned on target node; insert orthogonal bend stub right before pn
        if (isHoriz) {
            pts[n - 1].y = targetCoord;
            pts.splice(n, 0, { x: pts[n].x, y: targetCoord });
        } else {
            pts[n - 1].x = targetCoord;
            pts.splice(n, 0, { x: targetCoord, y: pts[n].y });
        }
        return pts.slice(1, -1);
    }

    // Middle segment: move both vertices along perpendicular axis
    if (isHoriz) {
        pts[segIndex].y = targetCoord;
        pts[segIndex + 1].y = targetCoord;
    } else {
        pts[segIndex].x = targetCoord;
        pts[segIndex + 1].x = targetCoord;
    }
    return pts.slice(1, -1);
}

// Convert Catmull-Rom spline through pts into smooth SVG Cubic Bezier segments (passes THROUGH every waypoint!)
// Aligns first/last terminal handles softly with outward boundary normals so arrowheads point cleanly into target nodes.
function buildCatmullRomBezier(pts, n1 = null, n2 = null) {
    const rawSamples = [pts[0]];
    const segmentMidpoints = [];
    let d = `M ${pts[0].x} ${pts[0].y}`;
    const tension = 1 / 6;

    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];

        let c1 = {
            x: p1.x + (p2.x - p0.x) * tension,
            y: p1.y + (p2.y - p0.y) * tension
        };
        let c2 = {
            x: p2.x - (p3.x - p1.x) * tension,
            y: p2.y - (p3.y - p1.y) * tension
        };

        const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (i === 0 && n1 && segLen > 4) {
            const hLen = Math.min(48, Math.max(14, segLen * 0.28));
            const tx = c1.x - p1.x;
            const ty = c1.y - p1.y;
            if (tx * n1.x + ty * n1.y < hLen * 0.35) {
                c1 = { x: p1.x + n1.x * hLen, y: p1.y + n1.y * hLen };
            }
        }
        if (i === pts.length - 2 && n2 && segLen > 4) {
            const hLen = Math.min(48, Math.max(14, segLen * 0.28));
            const tx = c2.x - p2.x;
            const ty = c2.y - p2.y;
            if (tx * n2.x + ty * n2.y < hLen * 0.35) {
                c2 = { x: p2.x + n2.x * hLen, y: p2.y + n2.y * hLen };
            }
        }

        d += ` C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`;

        const steps = 16;
        for (let s = 1; s <= steps; s++) {
            rawSamples.push(evalCubic(p1, c1, c2, p2, s / steps));
        }

        const mid = evalCubic(p1, c1, c2, p2, 0.5);
        segmentMidpoints.push({ x: mid.x, y: mid.y, insertIndex: i });
    }

    const { samples } = buildArcSamples(rawSamples);
    return { d, samples, segmentMidpoints };
}

function filterTerminalOverlapWaypoints(p1, waypoints, p2, minGap = 2) {
    const clean = waypoints.slice();
    while (clean.length > 0 && Math.hypot(clean[0].x - p1.x, clean[0].y - p1.y) < minGap) {
        clean.shift();
    }
    while (clean.length > 0 && Math.hypot(clean[clean.length - 1].x - p2.x, clean[clean.length - 1].y - p2.y) < minGap) {
        clean.pop();
    }
    return clean;
}

export function computeEdgeGeometry(edge, srcNode, tgtNode, parallelInfo = { index: 0, count: 1 }) {
    const { index, count } = parallelInfo;
    const rawWaypoints = parseWaypoints(edge);
    const labelT = typeof edge.labelPositionT === 'number' && Number.isFinite(edge.labelPositionT)
        ? Math.max(0.05, Math.min(0.95, edge.labelPositionT))
        : 0.5;

    // 1. Custom Waypoints Path (overrides automatic parallel/self-loop offset for all 3 curveTypes!)
    if (rawWaypoints.length > 0) {
        const p1 = getAnchorPoint(srcNode, edge.sourceAnchorMode, edge.sourceAnchorX, edge.sourceAnchorY, rawWaypoints[0]);
        const p2 = getAnchorPoint(tgtNode, edge.targetAnchorMode, edge.targetAnchorX, edge.targetAnchorY, rawWaypoints[rawWaypoints.length - 1]);
        const waypoints = filterTerminalOverlapWaypoints(p1, rawWaypoints, p2, 2);
        const n1 = getBoundaryOutwardNormal(srcNode, edge.sourceAnchorMode, p1);
        const n2 = getBoundaryOutwardNormal(tgtNode, edge.targetAnchorMode, p2);
        const pts = [p1, ...waypoints, p2];

        if (edge.curveType === 'straight') {
            const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
            const { samples } = buildArcSamples(pts);
            const segmentMidpoints = [];
            for (let i = 0; i < pts.length - 1; i++) {
                segmentMidpoints.push({ x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2, insertIndex: i });
            }
            const lbl = samplePolylineAtT(samples, labelT);
            return { d, labelX: lbl.x, labelY: lbl.y, startPoint: p1, endPoint: p2, waypoints, segmentMidpoints, samples };
        }

        if (edge.curveType === 'orthogonal') {
            const orthoPts = buildOrthogonalPathPoints(pts, n1, n2);
            const d = orthoPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
            const { samples } = buildArcSamples(orthoPts);
            const orthoSegments = extractOrthogonalSegments(orthoPts);
            const lbl = samplePolylineAtT(samples, labelT);
            return {
                d,
                labelX: lbl.x,
                labelY: lbl.y,
                startPoint: p1,
                endPoint: p2,
                waypoints,
                segmentMidpoints: [],
                orthoPoints: orthoPts,
                orthoSegments,
                samples
            };
        }

        // Default: Catmull-Rom Cubic Bezier smoothly passing through all waypoints with normal-aligned arrowheads
        const bez = buildCatmullRomBezier(pts, n1, n2);
        const lbl = samplePolylineAtT(bez.samples, labelT);
        return {
            d: bez.d,
            labelX: lbl.x,
            labelY: lbl.y,
            startPoint: p1,
            endPoint: p2,
            waypoints,
            segmentMidpoints: bez.segmentMidpoints,
            samples: bez.samples
        };
    }

    // 2. Self-Loop without custom waypoints
    if (srcNode.id === tgtNode.id) {
        const b = getEffectiveBox(srcNode);
        const loopRadius = 38 + index * 24;
        const spread = 16 + index * 7;

        let p1, p2, c1, c2;
        if (edge.sourceAnchorMode === 'left') {
            p1 = { x: b.x, y: b.y + b.h * 0.32 };
            p2 = { x: b.x, y: b.y + b.h * 0.68 };
            c1 = { x: p1.x - loopRadius * 1.4, y: p1.y - spread };
            c2 = { x: p2.x - loopRadius * 1.4, y: p2.y + spread };
        } else if (edge.sourceAnchorMode === 'bottom') {
            p1 = { x: b.x + b.w * 0.32, y: b.y + b.h };
            p2 = { x: b.x + b.w * 0.68, y: b.y + b.h };
            c1 = { x: p1.x - spread, y: p1.y + loopRadius * 1.4 };
            c2 = { x: p2.x + spread, y: p2.y + loopRadius * 1.4 };
        } else if (edge.sourceAnchorMode === 'right') {
            p1 = { x: b.x + b.w, y: b.y + b.h * 0.32 };
            p2 = { x: b.x + b.w, y: b.y + b.h * 0.68 };
            c1 = { x: p1.x + loopRadius * 1.4, y: p1.y - spread };
            c2 = { x: p2.x + loopRadius * 1.4, y: p2.y + spread };
        } else {
            p1 = { x: b.x + b.w * 0.55, y: b.y };
            p2 = { x: b.x + b.w, y: b.y + b.h * 0.45 };
            c1 = { x: p1.x + spread, y: b.y - loopRadius * 1.35 };
            c2 = { x: b.x + b.w + loopRadius * 1.35, y: p2.y - spread };
        }

        const rawSamples = [];
        for (let s = 0; s <= 24; s++) rawSamples.push(evalCubic(p1, c1, c2, p2, s / 24));
        const { samples } = buildArcSamples(rawSamples);
        const lbl = samplePolylineAtT(samples, labelT);
        const mid = samplePolylineAtT(samples, 0.5);
        const d = `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`;
        return {
            d,
            labelX: lbl.x,
            labelY: lbl.y,
            startPoint: p1,
            endPoint: p2,
            waypoints: [],
            segmentMidpoints: [{ x: mid.x, y: mid.y, insertIndex: 0 }],
            samples
        };
    }

    // 3. Standard Auto-Routed Edge (with Parallel Edge Offset)
    const srcCenter = getNodeCenter(srcNode);
    const tgtCenter = getNodeCenter(tgtNode);

    const p1 = getAnchorPoint(srcNode, edge.sourceAnchorMode, edge.sourceAnchorX, edge.sourceAnchorY, tgtCenter);
    const p2 = getAnchorPoint(tgtNode, edge.targetAnchorMode, edge.targetAnchorX, edge.targetAnchorY, srcCenter);

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.max(1, Math.hypot(dx, dy));

    const canonicalSign = edge.sourceNodeId <= edge.targetNodeId ? 1 : -1;
    const nx = (-dy / dist) * canonicalSign;
    const ny = (dx / dist) * canonicalSign;
    const offsetRank = index - (count - 1) / 2;
    const parallelOffset = offsetRank * 36;

    const n1 = getBoundaryOutwardNormal(srcNode, edge.sourceAnchorMode, p1);
    const n2 = getBoundaryOutwardNormal(tgtNode, edge.targetAnchorMode, p2);

    if (edge.curveType === 'straight') {
        // Check grazing incidence on fixed/custom target anchor (dot of approach vector with inward normal -n2)
        const approachDot = ((p2.x - p1.x) / dist) * (-n2.x) + ((p2.y - p1.y) / dist) * (-n2.y);
        if (count === 1 && approachDot >= 0.16) {
            const { samples } = buildArcSamples([p1, p2]);
            const lbl = samplePolylineAtT(samples, labelT);
            const mid = samplePolylineAtT(samples, 0.5);
            return {
                d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
                labelX: lbl.x,
                labelY: lbl.y,
                startPoint: p1,
                endPoint: p2,
                waypoints: [],
                segmentMidpoints: [{ x: mid.x, y: mid.y, insertIndex: 0 }],
                samples
            };
        }
        // When parallel OR grazing along target edge, curve gently along normal so arrowhead points INTO target node
        const lead = Math.min(44, Math.max(18, dist * 0.25));
        const q = count === 1
            ? { x: (p1.x + p2.x) / 2 + (n1.x + n2.x) * lead * 0.5, y: (p1.y + p2.y) / 2 + (n1.y + n2.y) * lead * 0.5 }
            : { x: (p1.x + p2.x) / 2 + nx * parallelOffset, y: (p1.y + p2.y) / 2 + ny * parallelOffset };
        const rawSamples = [];
        for (let s = 0; s <= 20; s++) rawSamples.push(evalQuad(p1, q, p2, s / 20));
        const { samples } = buildArcSamples(rawSamples);
        const lbl = samplePolylineAtT(samples, labelT);
        const mid = samplePolylineAtT(samples, 0.5);
        return {
            d: `M ${p1.x} ${p1.y} Q ${q.x} ${q.y} ${p2.x} ${p2.y}`,
            labelX: lbl.x,
            labelY: lbl.y,
            startPoint: p1,
            endPoint: p2,
            waypoints: [],
            segmentMidpoints: [{ x: mid.x, y: mid.y, insertIndex: 0 }],
            samples
        };
    }

    if (edge.curveType === 'orthogonal') {
        const shift = offsetRank * 22;
        const lead = Math.min(24, Math.max(14, dist * 0.2));
        const s1 = { x: p1.x + n1.x * lead, y: p1.y + n1.y * lead };
        const e1 = { x: p2.x + n2.x * lead, y: p2.y + n2.y * lead };

        let pts;
        const n1Horiz = Math.abs(n1.x) >= Math.abs(n1.y);
        const n2Horiz = Math.abs(n2.x) >= Math.abs(n2.y);

        if (n1Horiz && n2Horiz) {
            // Both exit/enter horizontally: check if facing each other with space in between
            const facingEachOther = (n1.x > 0 && n2.x < 0 && e1.x >= s1.x) || (n1.x < 0 && n2.x > 0 && s1.x >= e1.x);
            if (facingEachOther) {
                const midX = (p1.x + p2.x) / 2 + shift;
                pts = [p1, { x: midX, y: p1.y }, { x: midX, y: p2.y }, p2];
            } else {
                const midY = (p1.y + p2.y) / 2 + shift;
                pts = [p1, s1, { x: s1.x, y: midY }, { x: e1.x, y: midY }, e1, p2];
            }
        } else if (!n1Horiz && !n2Horiz) {
            const facingEachOther = (n1.y > 0 && n2.y < 0 && e1.y >= s1.y) || (n1.y < 0 && n2.y > 0 && s1.y >= e1.y);
            if (facingEachOther) {
                const midY = (p1.y + p2.y) / 2 + shift;
                pts = [p1, { x: p1.x, y: midY }, { x: p2.x, y: midY }, p2];
            } else {
                const midX = (p1.x + p2.x) / 2 + shift;
                pts = [p1, s1, { x: midX, y: s1.y }, { x: midX, y: e1.y }, e1, p2];
            }
        } else if (n1Horiz && !n2Horiz) {
            // Leave horizontally from p1, enter vertically into p2
            const corner = { x: e1.x, y: s1.y };
            pts = [p1, s1, corner, e1, p2];
        } else {
            // Leave vertically from p1, enter horizontally into p2
            const corner = { x: s1.x, y: e1.y };
            pts = [p1, s1, corner, e1, p2];
        }

        const simplified = simplifyOrthogonalWaypoints(pts, 1.5);
        const orthoPts = cleanConsecutiveDuplicates([p1, ...simplified, p2], 0.5);
        const orthoSegments = extractOrthogonalSegments(orthoPts);
        const { samples } = buildArcSamples(orthoPts);
        const lbl = samplePolylineAtT(samples, labelT);
        const d = orthoPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
        return {
            d,
            labelX: lbl.x,
            labelY: lbl.y,
            startPoint: p1,
            endPoint: p2,
            waypoints: [],
            segmentMidpoints: [],
            orthoPoints: orthoPts,
            orthoSegments,
            samples
        };
    }

    // Default Bezier without custom waypoints (exact boundary face outward normals)
    const handleLen = Math.min(140, Math.max(36, dist * 0.35));

    const c1 = {
        x: p1.x + n1.x * handleLen + nx * parallelOffset,
        y: p1.y + n1.y * handleLen + ny * parallelOffset
    };
    const c2 = {
        x: p2.x + n2.x * handleLen + nx * parallelOffset,
        y: p2.y + n2.y * handleLen + ny * parallelOffset
    };

    const rawSamples = [];
    for (let s = 0; s <= 24; s++) rawSamples.push(evalCubic(p1, c1, c2, p2, s / 24));
    const { samples } = buildArcSamples(rawSamples);
    const lbl = samplePolylineAtT(samples, labelT);
    const mid = samplePolylineAtT(samples, 0.5);
    const d = `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`;
    return {
        d,
        labelX: lbl.x,
        labelY: lbl.y,
        startPoint: p1,
        endPoint: p2,
        waypoints: [],
        segmentMidpoints: [{ x: mid.x, y: mid.y, insertIndex: 0 }],
        samples
    };
}

export function getStrokeDashArray(style, strokeWidth = 2) {
    if (style === 'dashed') return `${strokeWidth * 4} ${strokeWidth * 2.5}`;
    if (style === 'dotted') return `${strokeWidth} ${strokeWidth * 2.2}`;
    return null;
}

export function wrapTextLines(text, maxWidth, fontSize = 14, maxLines = 12) {
    if (!text) return [''];
    const safeMax = Math.max(30, maxWidth);
    measureCtx.font = `500 ${fontSize}px "Inter", "Noto Sans TC", "Microsoft JhengHei", sans-serif`;

    const paragraphs = String(text).split(/\r?\n/);
    const lines = [];

    for (const para of paragraphs) {
        if (!para) {
            lines.push('');
            continue;
        }
        let current = '';
        const tokens = para.match(/[\u4e00-\u9fff\u3040-\u30ff\uff00-\uffef]|\S+|\s+/g) || [para];
        for (const tok of tokens) {
            const candidate = current + tok;
            if (measureCtx.measureText(candidate).width <= safeMax) {
                current = candidate;
            } else {
                if (current.trim().length > 0) {
                    lines.push(current.trimEnd());
                    current = tok.trimStart();
                } else {
                    let chunk = '';
                    for (const ch of tok) {
                        if (measureCtx.measureText(chunk + ch).width > safeMax && chunk.length > 0) {
                            lines.push(chunk);
                            chunk = ch;
                        } else {
                            chunk += ch;
                        }
                    }
                    current = chunk;
                }
            }
            if (lines.length >= maxLines) break;
        }
        if (current && lines.length < maxLines) {
            lines.push(current.trimEnd());
        }
        if (lines.length >= maxLines) break;
    }

    return lines.length > 0 ? lines : [''];
}

export function measureTextWidth(text, fontSize = 12) {
    measureCtx.font = `500 ${fontSize}px "Inter", "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
    return measureCtx.measureText(text || '').width;
}

export function getDescendantIds(nodes, parentId) {
    const result = new Set();
    const queue = [parentId];
    while (queue.length > 0) {
        const curr = queue.shift();
        for (const n of nodes) {
            if (n.parentNodeId === curr && !result.has(n.id)) {
                result.add(n.id);
                queue.push(n.id);
            }
        }
    }
    return result;
}

export function getDirectChildren(nodes, parentId) {
    const pid = parentId || null;
    return nodes.filter(n => (n.parentNodeId || null) === pid);
}

export function isCircularNesting(nodes, movingNodeId, candidateParentId) {
    if (!candidateParentId) return false;
    if (movingNodeId === candidateParentId) return true;
    const descendants = getDescendantIds(nodes, movingNodeId);
    return descendants.has(candidateParentId);
}

export function getAncestorIds(nodes, nodeId) {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const ancestors = [];
    const visited = new Set([nodeId]);
    let curr = byId.get(nodeId);
    while (curr && curr.parentNodeId && !visited.has(curr.parentNodeId)) {
        visited.add(curr.parentNodeId);
        ancestors.push(curr.parentNodeId);
        curr = byId.get(curr.parentNodeId);
    }
    return ancestors;
}

export function getNodeDepth(nodes, nodeId) {
    return getAncestorIds(nodes, nodeId).length;
}

export function computeNodesBoundingBox(nodes, edges = []) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
        const b = getEffectiveBox(n);
        if (b.x < minX) minX = b.x;
        if (b.y < minY) minY = b.y;
        if (b.x + b.w > maxX) maxX = b.x + b.w;
        if (b.y + b.h > maxY) maxY = b.y + b.h;
    }
    for (const e of edges) {
        const wps = parseWaypoints(e);
        for (const wp of wps) {
            if (wp.x < minX) minX = wp.x;
            if (wp.y < minY) minY = wp.y;
            if (wp.x > maxX) maxX = wp.x;
            if (wp.y > maxY) maxY = wp.y;
        }
    }
    if (!Number.isFinite(minX)) {
        return { x: 0, y: 0, w: 400, h: 300 };
    }
    const pad = 28;
    return {
        x: minX - pad,
        y: minY - pad,
        w: Math.max(80, (maxX - minX) + pad * 2),
        h: Math.max(60, (maxY - minY) + pad * 2)
    };
}

/**
 * Simplifies orthogonal edge waypoints by iteratively removing near-duplicate
 * points and collinear middle points (horizontal or vertical within tolerance).
 * @param {Array<{x:number,y:number}>} points Full sequence [startPoint, ...waypoints, endPoint]
 * @param {number} tolerance Coordinate tolerance in world units (default 3)
 * @returns {Array<{x:number,y:number}>} Simplified internal waypoints only
 */
export function simplifyOrthogonalWaypoints(points, tolerance = 3) {
    if (!Array.isArray(points) || points.length <= 2) return [];
    const tol = Math.max(0, Number(tolerance) || 3);
    const pts = points.map(p => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }));

    let changed = true;
    let guard = 0;
    while (changed && pts.length > 2 && guard < 128) {
        changed = false;
        guard++;

        // 1. Remove internal point that is duplicate / too close to previous point
        //    (or last internal point too close to endPoint), preserving the earlier aligned corner
        for (let i = 1; i < pts.length - 1; i++) {
            const prev = pts[i - 1];
            const curr = pts[i];
            const next = pts[i + 1];
            const closeToPrev = Math.hypot(curr.x - prev.x, curr.y - prev.y) <= tol;
            const closeToEnd = (i === pts.length - 2) && Math.hypot(next.x - curr.x, next.y - curr.y) <= tol;
            if (closeToPrev || closeToEnd) {
                pts.splice(i, 1);
                changed = true;
                break;
            }
        }
        if (changed) continue;

        // 2. Remove middle point B in (A, B, C) if nearly vertically or horizontally collinear
        for (let i = 1; i < pts.length - 1; i++) {
            const a = pts[i - 1];
            const b = pts[i];
            const c = pts[i + 1];
            const verticalCollinear = Math.abs(a.x - b.x) <= tol && Math.abs(b.x - c.x) <= tol;
            const horizontalCollinear = Math.abs(a.y - b.y) <= tol && Math.abs(b.y - c.y) <= tol;
            if (verticalCollinear || horizontalCollinear) {
                pts.splice(i, 1);
                changed = true;
                break;
            }
        }
        if (changed) continue;

        // 3. Remove redundant single-waypoint corner if it creates no meaningful bend
        //    (e.g., B aligned with A on one axis and C on the other isn't redundant,
        //     but a tiny zero-width stair where two consecutive segments collapse is handled above)
    }

    return pts.slice(1, -1).map(p => ({
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100
    }));
}

/**
 * Magnetically snaps a dragged point to reference X/Y axes within threshold.
 * Returns snapped coordinates plus alignment guide lines for visual feedback.
 */
export function snapOrthogonalAxis(point, refPoints, threshold = 10) {
    let x = point.x;
    let y = point.y;
    let snappedX = false;
    let snappedY = false;
    let bestDx = threshold;
    let bestDy = threshold;
    let refX = null;
    let refY = null;

    for (const ref of refPoints || []) {
        if (!ref || !Number.isFinite(ref.x) || !Number.isFinite(ref.y)) continue;
        const dx = Math.abs(point.x - ref.x);
        if (dx <= bestDx) {
            bestDx = dx;
            refX = ref;
        }
        const dy = Math.abs(point.y - ref.y);
        if (dy <= bestDy) {
            bestDy = dy;
            refY = ref;
        }
    }

    const guides = [];
    if (refX) {
        x = refX.x;
        snappedX = true;
        guides.push({
            orientation: 'v',
            coord: refX.x,
            from: Math.min(y, refX.y) - 24,
            to: Math.max(y, refX.y) + 24
        });
    }
    if (refY) {
        y = refY.y;
        snappedY = true;
        guides.push({
            orientation: 'h',
            coord: refY.y,
            from: Math.min(x, refY.x) - 24,
            to: Math.max(x, refY.x) + 24
        });
    }

    return { x, y, snappedX, snappedY, guides };
}

/**
 * Locks the ray from origin -> target to the nearest multiple of 45 degrees.
 * Preserves ray length without separate X/Y grid rounding so 45-deg slope stays exact.
 */
export function snapAngleTo45Degrees(origin, target) {
    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const r = Math.hypot(dx, dy);
    if (r < 1e-6) {
        return { x: origin.x, y: origin.y, angleDeg: 0 };
    }
    const step = Math.PI / 4;
    const snapped = Math.round(Math.atan2(dy, dx) / step) * step;
    let angleDeg = Math.round((snapped * 180) / Math.PI);
    if (Object.is(angleDeg, -0) || angleDeg === -180) {
        angleDeg = Math.abs(angleDeg);
    }
    return {
        x: origin.x + r * Math.cos(snapped),
        y: origin.y + r * Math.sin(snapped),
        angleDeg
    };
}

function segmentIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    if (maxX < rx || minX > rx + rw || maxY < ry || minY > ry + rh) return false;
    if ((x1 >= rx && x1 <= rx + rw && y1 >= ry && y1 <= ry + rh) ||
        (x2 >= rx && x2 <= rx + rw && y2 >= ry && y2 <= ry + rh)) return true;

    const ccw = (ax, ay, bx, by, cx, cy) => (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
    const segsCross = (ax, ay, bx, by, cx, cy, dx, dy) =>
        (ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy)) &&
        (ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy));

    return (
        segsCross(x1, y1, x2, y2, rx, ry, rx + rw, ry) ||
        segsCross(x1, y1, x2, y2, rx + rw, ry, rx + rw, ry + rh) ||
        segsCross(x1, y1, x2, y2, rx + rw, ry + rh, rx, ry + rh) ||
        segsCross(x1, y1, x2, y2, rx, ry + rh, rx, ry)
    );
}

/**
 * Smartly positions the floating edge action toolbar in stage screen coordinates
 * so it avoids covering any edge segments, corner handles, anchors, label badges,
 * or overflowing outside the stage viewport.
 */
export function computeSmartEdgeToolbarPosition(geom, vp, stageSize, toolbarSize = { w: 196, h: 38 }, hasLabel = false) {
    const zoom = vp?.zoom || 1;
    const vx = vp?.x || 0;
    const vy = vp?.y || 0;
    const toScreen = (p) => ({ x: p.x * zoom + vx, y: p.y * zoom + vy });

    const stageW = Math.max(240, stageSize?.width || 1000);
    const stageH = Math.max(200, stageSize?.height || 640);
    const tw = toolbarSize?.w || 196;
    const th = toolbarSize?.h || 38;

    const padLeft = stageW > 768 ? 66 : 12;
    const padRight = 12;
    const padTop = 12;
    const padBottom = 46;

    // Build screen-space polyline segments to avoid
    const rawPoly = (Array.isArray(geom.orthoPoints) && geom.orthoPoints.length >= 2)
        ? geom.orthoPoints
        : (Array.isArray(geom.samples) && geom.samples.length >= 2 ? geom.samples : [geom.startPoint, geom.endPoint]);
    const screenPoly = rawPoly.map(toScreen);

    // Build obstacle points (anchors, corners/waypoints)
    const obstacles = [toScreen(geom.startPoint), toScreen(geom.endPoint)];
    for (const wp of geom.waypoints || []) obstacles.push(toScreen(wp));
    if (Array.isArray(geom.orthoPoints)) {
        for (let i = 1; i < geom.orthoPoints.length - 1; i++) {
            obstacles.push(toScreen(geom.orthoPoints[i]));
        }
    }
    const labelScreen = toScreen({ x: geom.labelX, y: geom.labelY });

    // Generate candidate center positions offset ~34-54px from longest segments
    const candidates = [];
    const addCandidate = (cx, cy, baseBias = 0) => {
        candidates.push({ cx, cy, baseBias });
    };

    const segs = (Array.isArray(geom.orthoSegments) && geom.orthoSegments.length > 0)
        ? geom.orthoSegments.slice().sort((a, b) => b.length - a.length)
        : [];

    if (segs.length > 0) {
        const primary = segs.slice(0, 3);
        primary.forEach((seg, idx) => {
            const sa = toScreen(seg.a);
            const sb = toScreen(seg.b);
            const mx = (sa.x + sb.x) / 2;
            const my = (sa.y + sb.y) / 2;
            const bias = idx * 8;
            if (seg.orientation === 'h') {
                addCandidate(mx, my - (th / 2 + 32), bias);
                addCandidate(mx, my + (th / 2 + 32), bias + 2);
                addCandidate(mx, my - (th / 2 + 52), bias + 5);
                addCandidate(mx, my + (th / 2 + 52), bias + 7);
            } else {
                addCandidate(mx + (tw / 2 + 30), my, bias);
                addCandidate(mx - (tw / 2 + 30), my, bias + 2);
                addCandidate(mx + (tw / 2 + 50), my, bias + 5);
                addCandidate(mx - (tw / 2 + 50), my, bias + 7);
            }
        });
    }

    // Fallback candidates around label / edge midpoint (above, below, right, left)
    addCandidate(labelScreen.x, labelScreen.y - (th / 2 + 34), 10);
    addCandidate(labelScreen.x, labelScreen.y + (th / 2 + 34), 12);
    addCandidate(labelScreen.x + (tw / 2 + 32), labelScreen.y, 14);
    addCandidate(labelScreen.x - (tw / 2 + 32), labelScreen.y, 16);
    addCandidate(labelScreen.x, labelScreen.y - (th / 2 + 64), 18);
    addCandidate(labelScreen.x, labelScreen.y + (th / 2 + 64), 20);

    let best = { cx: labelScreen.x, cy: labelScreen.y - 44, score: Infinity };

    for (const cand of candidates) {
        // Clamp candidate cleanly inside visible stage
        const cx = Math.max(padLeft + tw / 2, Math.min(stageW - padRight - tw / 2, cand.cx));
        const cy = Math.max(padTop + th / 2, Math.min(stageH - padBottom - th / 2, cand.cy));
        const rx = cx - tw / 2 - 6;
        const ry = cy - th / 2 - 6;
        const rw = tw + 12;
        const rh = th + 12;

        let score = cand.baseBias;
        // Penalty for clamping shift (indicates boundary crowding)
        score += Math.hypot(cx - cand.cx, cy - cand.cy) * 0.4;

        // Heavy penalty if overlapping any edge segment
        for (let i = 0; i < screenPoly.length - 1; i++) {
            const pA = screenPoly[i];
            const pB = screenPoly[i + 1];
            if (segmentIntersectsRect(pA.x, pA.y, pB.x, pB.y, rx, ry, rw, rh)) {
                score += 1000;
            }
        }

        // Heavy penalty if overlapping any anchor/corner handle
        for (const ob of obstacles) {
            if (ob.x >= rx - 10 && ob.x <= rx + rw + 10 && ob.y >= ry - 10 && ob.y <= ry + rh + 10) {
                score += 600;
            }
        }

        // Penalty if overlapping edge label badge
        if (hasLabel) {
            const lx = labelScreen.x - 52, ly = labelScreen.y - 16, lw = 104, lh = 32;
            const overlapsLabel = !(rx + rw < lx || rx > lx + lw || ry + rh < ly || ry > ly + lh);
            if (overlapsLabel) score += 500;
        }

        if (score < best.score) {
            best = { cx, cy, score };
        }
    }

    return { x: best.cx, y: best.cy };
}
