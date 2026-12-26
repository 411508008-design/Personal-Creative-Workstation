(function (global) {
  'use strict';

  const PCW = (global.PCW = global.PCW || {});
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const NODE_SWATCHES = ['#3867d6', '#7c5cbf', '#20966a', '#d97706', '#c03946', '#4b5563'];
  const EDGE_SWATCHES = ['#667085', '#3867d6', '#c03946', '#20966a', '#d97706', '#7c5cbf'];

  const els = {};
  const nodeDomMap = new Map();
  const edgeDomMap = new Map();
  const createdMarkerColors = new Set();

  let selection = { type: null, id: null }; // { type: 'node' | 'edge', id: string }
  let linkSourceNodeId = null;
  let activeDrag = null;
  let activePan = null;
  let pendingGraphRefresh = false;
  let longPressTimer = null;
  const activeTouches = new Map();
  let multiTouchGesture = false;
  let pinchState = null;
  let inspectorShieldUntil = 0;
  let inspectorShieldTimer = null;
  let inspectorPointerArmed = false;

  function armInspectorShield(durationMs) {
    if (!els.inspector) return;
    inspectorPointerArmed = false;
    inspectorShieldUntil = performance.now() + durationMs;
    els.inspector.classList.add('is-touch-shielded');
    if (inspectorShieldTimer) clearTimeout(inspectorShieldTimer);
    inspectorShieldTimer = setTimeout(() => {
      inspectorShieldTimer = null;
      if (els.inspector) els.inspector.classList.remove('is-touch-shielded');
    }, durationMs);
  }

  function cacheElements() {
    els.graphList = document.getElementById('graphList');
    els.graphEmpty = document.getElementById('graphEmpty');
    els.graphBox = document.getElementById('graphBox');
    els.graphTitle = document.getElementById('graphTitle');
    els.linkModeBanner = document.getElementById('linkModeBanner');
    els.viewport = document.getElementById('viewport');
    els.world = document.getElementById('world');
    els.edgesLayer = document.getElementById('edgesLayer');
    els.edgeDefs = document.getElementById('edgeDefs');
    els.edgesGroup = document.getElementById('edgesGroup');
    els.nodesLayer = document.getElementById('nodesLayer');

    els.btnAddGraph = document.getElementById('btnAddGraph');
    els.btnEmptyAddGraph = document.getElementById('btnEmptyAddGraph');
    els.btnDeleteGraph = document.getElementById('btnDeleteGraph');
    els.btnAddIndNode = document.getElementById('btnAddIndNode');
    els.btnAddDocNode = document.getElementById('btnAddDocNode');
    els.btnAddExistingNode = document.getElementById('btnAddExistingNode');
    els.btnStartLink = document.getElementById('btnStartLink');
    els.btnGraphFocus = document.getElementById('btnGraphFocus');
    els.btnZoomOut = document.getElementById('btnZoomOut');
    els.btnZoomReset = document.getElementById('btnZoomReset');
    els.btnZoomIn = document.getElementById('btnZoomIn');
    els.btnFitView = document.getElementById('btnFitView');

    els.inspector = document.getElementById('inspector');
    els.inspectorTitle = document.getElementById('inspectorTitle');
    els.btnCloseInspector = document.getElementById('btnCloseInspector');

    els.nodeInspectorFields = document.getElementById('nodeInspectorFields');
    els.nodeTypeBadge = document.getElementById('nodeTypeBadge');
    els.inspNodeName = document.getElementById('inspNodeName');
    els.inspNodeColor = document.getElementById('inspNodeColor');
    els.inspColorSwatches = document.getElementById('inspColorSwatches');
    els.inspNodeNote = document.getElementById('inspNodeNote');
    els.btnOpenLinkedDoc = document.getElementById('btnOpenLinkedDoc');
    els.btnInspStartLink = document.getElementById('btnInspStartLink');
    els.btnRemoveNodeFromGraph = document.getElementById('btnRemoveNodeFromGraph');
    els.btnDeleteNode = document.getElementById('btnDeleteNode');

    els.edgeInspectorFields = document.getElementById('edgeInspectorFields');
    els.edgePairInfo = document.getElementById('edgePairInfo');
    els.inspEdgeLabel = document.getElementById('inspEdgeLabel');
    els.inspEdgeDir = document.getElementById('inspEdgeDir');
    els.inspEdgeStyle = document.getElementById('inspEdgeStyle');
    els.inspEdgeColor = document.getElementById('inspEdgeColor');
    els.inspEdgeSwatches = document.getElementById('inspEdgeSwatches');
    els.btnSwapEdgeDir = document.getElementById('btnSwapEdgeDir');
    els.btnDeleteEdge = document.getElementById('btnDeleteEdge');
  }

  function getActiveGraph() {
    const id = PCW.state.ui.activeGraphId;
    return PCW.state.graphs.find((g) => g.id === id) || null;
  }

  function getGraphNodeRecord(graphId, nodeId) {
    return PCW.state.graphNodes.find((gn) => gn.graphId === graphId && gn.nodeId === nodeId) || null;
  }

  function getGraphNodes(graphId) {
    const nodeMap = new Map(PCW.state.nodes.map((n) => [n.id, n]));
    const result = [];
    PCW.state.graphNodes.forEach((gn) => {
      if (gn.graphId !== graphId) return;
      const node = nodeMap.get(gn.nodeId);
      if (!node) return;
      result.push({
        id: node.id,
        graphNodeId: gn.id,
        graphId: gn.graphId,
        type: node.type,
        documentId: node.documentId,
        name: node.name,
        note: node.note,
        color: node.color,
        x: gn.x,
        y: gn.y,
        nodeRef: node,
        graphNodeRef: gn,
      });
    });
    return result;
  }

  function getGraphEdges(graphId) {
    return PCW.state.edges.filter((e) => e.graphId === graphId);
  }

  function clampZoom(z) {
    return Math.min(2.5, Math.max(0.25, z));
  }

  function applyWorldTransform(graph) {
    if (!graph) return;
    els.world.style.transform = `translate(${graph.panX}px, ${graph.panY}px) scale(${graph.zoom})`;
    const gridStep = 24 * graph.zoom;
    els.viewport.style.backgroundSize = `${gridStep}px ${gridStep}px`;
    els.viewport.style.backgroundPosition = `${graph.panX}px ${graph.panY}px`;
    els.btnZoomReset.textContent = `${Math.round(graph.zoom * 100)}%`;
  }

  function screenToWorld(clientX, clientY, graph) {
    const rect = els.viewport.getBoundingClientRect();
    return {
      x: (clientX - rect.left - graph.panX) / graph.zoom,
      y: (clientY - rect.top - graph.panY) / graph.zoom,
    };
  }

  function getViewportCenterWorld(graph) {
    const rect = els.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      return { x: 200, y: 180 };
    }
    return {
      x: (rect.width / 2 - graph.panX) / graph.zoom,
      y: (rect.height / 2 - graph.panY) / graph.zoom,
    };
  }

  function clearLinkMode() {
    linkSourceNodeId = null;
    if (els.viewport) els.viewport.classList.remove('is-linking');
    if (els.btnStartLink) els.btnStartLink.classList.remove('is-active');
    if (els.linkModeBanner) {
      els.linkModeBanner.hidden = true;
      els.linkModeBanner.textContent = '';
    }
    nodeDomMap.forEach((el) => el.classList.remove('is-link-source'));
  }

  function enterLinkMode(sourceNodeId) {
    const graph = getActiveGraph();
    if (!graph) return;
    const nodes = getGraphNodes(graph.id);
    if (nodes.length < 2) {
      PCW.openDialog({
        title: '無法建立連線',
        message: '畫布上至少需要兩個節點才能建立連線。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    linkSourceNodeId = sourceNodeId || null;
    els.viewport.classList.add('is-linking');
    els.btnStartLink.classList.add('is-active');
    els.linkModeBanner.hidden = false;

    nodeDomMap.forEach((el, id) => {
      el.classList.toggle('is-link-source', id === linkSourceNodeId);
    });

    if (linkSourceNodeId) {
      const src = nodes.find((n) => n.id === linkSourceNodeId);
      els.linkModeBanner.textContent = `連線起點「${src ? src.name : ''}」：請點擊目標節點（Esc 取消）`;
    } else {
      els.linkModeBanner.textContent = '請先點擊起點節點（Esc 取消）';
    }
  }

  function setSelection(type, id, options) {
    const prevHidden = els.inspector ? els.inspector.hidden : true;
    const prevType = selection.type;
    const prevId = selection.id;
    selection = type && id ? { type, id } : { type: null, id: null };
    nodeDomMap.forEach((el, nodeId) => {
      el.classList.toggle('is-selected', selection.type === 'node' && selection.id === nodeId);
    });
    edgeDomMap.forEach((dom, edgeId) => {
      dom.group.classList.toggle('is-selected', selection.type === 'edge' && selection.id === edgeId);
    });
    renderInspector();

    const nowVisible = els.inspector && !els.inspector.hidden;
    const changedTarget = prevHidden || prevType !== selection.type || prevId !== selection.id;
    if (nowVisible && changedTarget) {
      if (options && options.pointerType === 'touch') {
        armInspectorShield(280);
      } else {
        inspectorPointerArmed = false;
      }
    }
  }

  function renderInspector() {
    const graph = getActiveGraph();
    if (!graph || !selection.type || !selection.id) {
      els.inspector.hidden = true;
      return;
    }

    if (selection.type === 'node') {
      const gn = getGraphNodeRecord(graph.id, selection.id);
      const node = gn ? PCW.state.nodes.find((n) => n.id === selection.id) : null;
      if (!node) {
        els.inspector.hidden = true;
        return;
      }
      els.inspector.hidden = false;
      els.inspectorTitle.textContent = '節點資訊';
      els.nodeInspectorFields.hidden = false;
      els.edgeInspectorFields.hidden = true;

      const sharedCount = PCW.state.graphNodes.filter((item) => item.nodeId === node.id).length;
      const sharedText = sharedCount > 1 ? ` · 共用於 ${sharedCount} 張圖` : '';

      if (node.type === 'document') {
        const linkedDoc = PCW.state.documents.find((d) => d.id === node.documentId);
        els.nodeTypeBadge.textContent = linkedDoc
          ? `文件節點 · ${linkedDoc.title || '未命名文件'}${sharedText}`
          : `文件節點 · （原文件已刪除）${sharedText}`;
        els.btnOpenLinkedDoc.hidden = !linkedDoc;
      } else {
        els.nodeTypeBadge.textContent = `獨立節點${sharedText}`;
        els.btnOpenLinkedDoc.hidden = true;
      }

      if (els.inspNodeName.value !== node.name) els.inspNodeName.value = node.name;
      els.inspNodeColor.value = node.color || '#3867d6';
      if (els.inspNodeNote.value !== (node.note || '')) els.inspNodeNote.value = node.note || '';
      return;
    }

    if (selection.type === 'edge') {
      const edge = PCW.state.edges.find((e) => e.id === selection.id && e.graphId === graph.id);
      if (!edge) {
        els.inspector.hidden = true;
        return;
      }
      const fromNode = PCW.state.nodes.find((n) => n.id === edge.fromNodeId);
      const toNode = PCW.state.nodes.find((n) => n.id === edge.toNodeId);
      els.inspector.hidden = false;
      els.inspectorTitle.textContent = '連線資訊';
      els.nodeInspectorFields.hidden = true;
      els.edgeInspectorFields.hidden = false;

      els.edgePairInfo.textContent = `${fromNode ? fromNode.name : '?'} → ${toNode ? toNode.name : '?'}`;
      if (els.inspEdgeLabel.value !== (edge.label || '')) els.inspEdgeLabel.value = edge.label || '';
      els.inspEdgeDir.value = edge.direction || 'none';
      els.inspEdgeStyle.value = edge.style || 'solid';
      els.inspEdgeColor.value = edge.color || '#667085';
    }
  }

  function ensureArrowMarkers(color) {
    const safeColor = color || '#667085';
    const key = safeColor.replace(/[^a-zA-Z0-9]/g, '');
    if (createdMarkerColors.has(key)) return key;
    createdMarkerColors.add(key);

    const endMarker = document.createElementNS(SVG_NS, 'marker');
    endMarker.setAttribute('id', `arrow-end-${key}`);
    endMarker.setAttribute('viewBox', '0 0 10 10');
    endMarker.setAttribute('refX', '9');
    endMarker.setAttribute('refY', '5');
    endMarker.setAttribute('markerWidth', '7');
    endMarker.setAttribute('markerHeight', '7');
    endMarker.setAttribute('orient', 'auto');
    const endPath = document.createElementNS(SVG_NS, 'path');
    endPath.setAttribute('d', 'M 1 1 L 9 5 L 1 9 z');
    endPath.setAttribute('fill', safeColor);
    endMarker.appendChild(endPath);

    const startMarker = document.createElementNS(SVG_NS, 'marker');
    startMarker.setAttribute('id', `arrow-start-${key}`);
    startMarker.setAttribute('viewBox', '0 0 10 10');
    startMarker.setAttribute('refX', '1');
    startMarker.setAttribute('refY', '5');
    startMarker.setAttribute('markerWidth', '7');
    startMarker.setAttribute('markerHeight', '7');
    startMarker.setAttribute('orient', 'auto');
    const startPath = document.createElementNS(SVG_NS, 'path');
    startPath.setAttribute('d', 'M 9 1 L 1 5 L 9 9 z');
    startPath.setAttribute('fill', safeColor);
    startMarker.appendChild(startPath);

    els.edgeDefs.append(endMarker, startMarker);
    return key;
  }

  function getNodeCenter(node) {
    const el = nodeDomMap.get(node.id);
    const w = el && el.offsetWidth ? el.offsetWidth : 168;
    const h = el && el.offsetHeight ? el.offsetHeight : 62;
    return {
      x: node.x + w / 2,
      y: node.y + h / 2,
      w,
      h,
    };
  }

  function clipToNodeRect(center, toward, pad) {
    const halfW = center.w / 2 + pad;
    const halfH = center.h / 2 + pad;
    const dx = toward.x - center.x;
    const dy = toward.y - center.y;
    if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
      return { x: center.x, y: center.y };
    }
    const tx = Math.abs(dx) > 0.001 ? halfW / Math.abs(dx) : Infinity;
    const ty = Math.abs(dy) > 0.001 ? halfH / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty, 1);
    return { x: center.x + dx * t, y: center.y + dy * t };
  }

  function getCurveOffset(index) {
    if (index === 0) return 0;
    const step = Math.ceil(index / 2) * 38;
    return index % 2 === 1 ? step : -step;
  }

  function buildPairGroups(edges) {
    const groups = new Map();
    edges.forEach((edge) => {
      const a = edge.fromNodeId < edge.toNodeId ? edge.fromNodeId : edge.toNodeId;
      const b = edge.fromNodeId < edge.toNodeId ? edge.toNodeId : edge.fromNodeId;
      const key = `${a}::${b}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(edge);
    });
    return groups;
  }

  function updateEdgeGroupGeometry(groupEdges, nodeMap) {
    if (!groupEdges || groupEdges.length === 0) return;

    const first = groupEdges[0];
    const p1Id = first.fromNodeId < first.toNodeId ? first.fromNodeId : first.toNodeId;
    const p2Id = first.fromNodeId < first.toNodeId ? first.toNodeId : first.fromNodeId;
    const canonA = nodeMap.get(p1Id);
    const canonB = nodeMap.get(p2Id);
    if (!canonA || !canonB) return;

    const canonCenterA = getNodeCenter(canonA);
    const canonCenterB = getNodeCenter(canonB);
    const cdx = canonCenterB.x - canonCenterA.x;
    const cdy = canonCenterB.y - canonCenterA.y;
    const cLen = Math.hypot(cdx, cdy) || 1;
    const nx = -cdy / cLen;
    const ny = cdx / cLen;

    groupEdges.forEach((edge, idx) => {
      const dom = edgeDomMap.get(edge.id);
      const fromNode = nodeMap.get(edge.fromNodeId);
      const toNode = nodeMap.get(edge.toNodeId);
      if (!dom || !fromNode || !toNode) return;

      const color = edge.color || '#667085';
      const markerKey = ensureArrowMarkers(color);
      const fromCenter = getNodeCenter(fromNode);
      const toCenter = getNodeCenter(toNode);

      let pathD = '';
      let labelX = 0;
      let labelY = 0;

      if (fromNode.id === toNode.id) {
        const loopOffset = 46 + idx * 24;
        const sx = fromCenter.x + fromCenter.w / 2 + 2;
        const sy = fromCenter.y - 10;
        const ex = fromCenter.x + 12;
        const ey = fromCenter.y - fromCenter.h / 2 - 2;
        const c1x = sx + loopOffset;
        const c1y = sy - loopOffset;
        const c2x = ex + loopOffset;
        const c2y = ey - loopOffset;
        pathD = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`;
        labelX = (sx + ex) / 2 + loopOffset * 0.72;
        labelY = (sy + ey) / 2 - loopOffset * 0.72;
      } else {
        const offset = getCurveOffset(idx);
        const midX = (fromCenter.x + toCenter.x) / 2;
        const midY = (fromCenter.y + toCenter.y) / 2;
        const ctrlX = midX + nx * offset * 2;
        const ctrlY = midY + ny * offset * 2;

        const targetForStart = offset === 0 ? toCenter : { x: ctrlX, y: ctrlY };
        const targetForEnd = offset === 0 ? fromCenter : { x: ctrlX, y: ctrlY };
        const startPt = clipToNodeRect(fromCenter, targetForStart, 4);
        const endPt = clipToNodeRect(toCenter, targetForEnd, 4);

        if (offset === 0) {
          pathD = `M ${startPt.x.toFixed(1)} ${startPt.y.toFixed(1)} L ${endPt.x.toFixed(1)} ${endPt.y.toFixed(1)}`;
          labelX = (startPt.x + endPt.x) / 2;
          labelY = (startPt.y + endPt.y) / 2;
        } else {
          pathD = `M ${startPt.x.toFixed(1)} ${startPt.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endPt.x.toFixed(1)} ${endPt.y.toFixed(1)}`;
          labelX = 0.25 * startPt.x + 0.5 * ctrlX + 0.25 * endPt.x;
          labelY = 0.25 * startPt.y + 0.5 * ctrlY + 0.25 * endPt.y;
        }
      }

      dom.path.setAttribute('d', pathD);
      dom.hitPath.setAttribute('d', pathD);
      dom.path.setAttribute('stroke', color);

      if (edge.style === 'dashed') {
        dom.path.setAttribute('stroke-dasharray', '7 5');
      } else if (edge.style === 'dotted') {
        dom.path.setAttribute('stroke-dasharray', '2 5');
      } else {
        dom.path.removeAttribute('stroke-dasharray');
      }

      if (edge.direction === 'forward') {
        dom.path.removeAttribute('marker-start');
        dom.path.setAttribute('marker-end', `url(#arrow-end-${markerKey})`);
      } else if (edge.direction === 'both') {
        dom.path.setAttribute('marker-start', `url(#arrow-start-${markerKey})`);
        dom.path.setAttribute('marker-end', `url(#arrow-end-${markerKey})`);
      } else {
        dom.path.removeAttribute('marker-start');
        dom.path.removeAttribute('marker-end');
      }

      const labelStr = (edge.label || '').trim();
      if (labelStr) {
        dom.labelText.style.display = '';
        dom.labelBg.style.display = '';
        dom.labelText.textContent = labelStr;
        dom.labelText.setAttribute('x', labelX.toFixed(1));
        dom.labelText.setAttribute('y', labelY.toFixed(1));
        const bbox = dom.labelText.getBBox();
        const padX = 6;
        const padY = 3;
        dom.labelBg.setAttribute('x', (bbox.x - padX).toFixed(1));
        dom.labelBg.setAttribute('y', (bbox.y - padY).toFixed(1));
        dom.labelBg.setAttribute('width', (bbox.width + padX * 2).toFixed(1));
        dom.labelBg.setAttribute('height', (bbox.height + padY * 2).toFixed(1));
      } else {
        dom.labelText.textContent = '';
        dom.labelText.style.display = 'none';
        dom.labelBg.style.display = 'none';
      }
    });
  }

  function updateAllEdgesGeometry(graph) {
    if (!graph) return;
    const nodes = getGraphNodes(graph.id);
    const edges = getGraphEdges(graph.id);
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const pairGroups = buildPairGroups(edges);
    pairGroups.forEach((groupEdges) => updateEdgeGroupGeometry(groupEdges, nodeMap));
  }

  function updateEdgesForNode(graph, nodeId) {
    const nodes = getGraphNodes(graph.id);
    const edges = getGraphEdges(graph.id);
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const pairGroups = buildPairGroups(edges);
    pairGroups.forEach((groupEdges) => {
      if (groupEdges.some((e) => e.fromNodeId === nodeId || e.toNodeId === nodeId)) {
        updateEdgeGroupGeometry(groupEdges, nodeMap);
      }
    });
  }

  function updateSingleNodeDom(node, graphNode) {
    const el = nodeDomMap.get(node.id);
    if (!el) return;
    if (graphNode) {
      el.style.left = `${graphNode.x}px`;
      el.style.top = `${graphNode.y}px`;
    }
    el.style.borderColor = node.color || '#3867d6';

    const titleEl = el.querySelector('.node-title');
    if (titleEl) titleEl.textContent = node.name || '未命名節點';

    let noteEl = el.querySelector('.node-note-preview');
    const noteText = (node.note || '').trim();
    if (noteText) {
      if (!noteEl) {
        noteEl = document.createElement('div');
        noteEl.className = 'node-note-preview';
        el.appendChild(noteEl);
      }
      noteEl.textContent = noteText;
    } else if (noteEl) {
      noteEl.remove();
    }
  }

  function createNodeElement(placedNode) {
    const el = document.createElement('div');
    el.className = 'graph-node';
    if (selection.type === 'node' && selection.id === placedNode.id) el.classList.add('is-selected');
    if (linkSourceNodeId === placedNode.id) el.classList.add('is-link-source');
    el.dataset.nodeId = placedNode.id;
    el.style.left = `${placedNode.x}px`;
    el.style.top = `${placedNode.y}px`;
    el.style.borderColor = placedNode.color || '#3867d6';

    const kind = document.createElement('div');
    kind.className = `node-kind ${placedNode.type === 'document' ? 'node-kind-doc' : ''}`;
    if (placedNode.type === 'document') {
      const linkedDoc = PCW.state.documents.find((d) => d.id === placedNode.documentId);
      kind.innerHTML = linkedDoc
        ? '<span>▤ 文件節點</span>'
        : '<span>▤ 文件節點</span><span>文件已刪除</span>';
    } else {
      kind.innerHTML = '<span>◇ 獨立節點</span>';
    }

    const titleEl = document.createElement('b');
    titleEl.className = 'node-title';
    titleEl.textContent = placedNode.name || '未命名節點';

    el.append(kind, titleEl);

    if ((placedNode.note || '').trim()) {
      const noteEl = document.createElement('div');
      noteEl.className = 'node-note-preview';
      noteEl.textContent = placedNode.note.trim();
      el.appendChild(noteEl);
    }

    bindNodeEvents(el, placedNode.id);
    return el;
  }

  function createEdgeElements(edge) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.classList.add('edge-group');
    if (selection.type === 'edge' && selection.id === edge.id) g.classList.add('is-selected');
    g.dataset.edgeId = edge.id;

    const hitPath = document.createElementNS(SVG_NS, 'path');
    hitPath.classList.add('edge-hit');

    const path = document.createElementNS(SVG_NS, 'path');
    path.classList.add('edge-path');

    const labelBg = document.createElementNS(SVG_NS, 'rect');
    labelBg.classList.add('edge-label-bg');
    labelBg.setAttribute('rx', '4');
    labelBg.setAttribute('ry', '4');

    const labelText = document.createElementNS(SVG_NS, 'text');
    labelText.classList.add('edge-label-text');

    g.append(hitPath, path, labelBg, labelText);

    let edgeTapState = null;

    const onEdgePointerDown = (e) => {
      e.stopPropagation();
      if (e.button !== 0 || multiTouchGesture) return;
      edgeTapState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        longPressed: false,
      };
      if (e.pointerType === 'touch') {
        scheduleLongPress(e.clientX, e.clientY, (cx, cy) => {
          if (edgeTapState) edgeTapState.longPressed = true;
          openEdgeMenu(edge.id, cx, cy);
        });
      }
    };

    const onEdgePointerMove = (e) => {
      if (!edgeTapState || edgeTapState.pointerId !== e.pointerId) return;
      const slop = e.pointerType === 'touch' ? 10 : 6;
      if (Math.hypot(e.clientX - edgeTapState.startX, e.clientY - edgeTapState.startY) > slop) {
        cancelLongPress();
        edgeTapState = null;
      }
    };

    const onEdgePointerUp = (e) => {
      cancelLongPress();
      if (!edgeTapState || edgeTapState.pointerId !== e.pointerId) return;
      const wasLongPress = edgeTapState.longPressed;
      edgeTapState = null;
      if (wasLongPress || multiTouchGesture) return;
      e.stopPropagation();
      setSelection('edge', edge.id, { pointerType: e.pointerType });
    };

    const onEdgePointerCancel = (e) => {
      cancelLongPress();
      if (edgeTapState && edgeTapState.pointerId === e.pointerId) {
        edgeTapState = null;
      }
    };

    const onEdgeContext = (e) => {
      e.preventDefault();
      e.stopPropagation();
      cancelLongPress();
      if (e.pointerType === 'touch' || (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) {
        return;
      }
      setSelection('edge', edge.id);
      openEdgeMenu(edge.id, e.clientX, e.clientY);
    };

    [hitPath, labelBg].forEach((targetEl) => {
      targetEl.addEventListener('pointerdown', onEdgePointerDown);
      targetEl.addEventListener('pointermove', onEdgePointerMove);
      targetEl.addEventListener('pointerup', onEdgePointerUp);
      targetEl.addEventListener('pointercancel', onEdgePointerCancel);
      targetEl.addEventListener('contextmenu', onEdgeContext);
      targetEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const targetEdge = PCW.state.edges.find((item) => item.id === edge.id);
        if (targetEdge) promptEditEdge(targetEdge);
      });
    });

    return { group: g, hitPath, path, labelBg, labelText };
  }

  function scheduleLongPress(clientX, clientY, callback) {
    cancelLongPress();
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      if (activeDrag) activeDrag = null;
      if (activePan) activePan = null;
      callback(clientX, clientY);
    }, 520);
  }

  function cancelLongPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  function abortActiveNodeDrag(revertPosition) {
    if (!activeDrag) return;
    const drag = activeDrag;
    activeDrag = null;
    const nodeEl = nodeDomMap.get(drag.nodeId);
    if (nodeEl) {
      nodeEl.classList.remove('is-dragging');
      try {
        if (nodeEl.hasPointerCapture(drag.pointerId)) {
          nodeEl.releasePointerCapture(drag.pointerId);
        }
      } catch (_) {}
    }
    if (revertPosition && drag.moved) {
      const graph = getActiveGraph();
      const gn = graph && graph.id === drag.graphId ? getGraphNodeRecord(graph.id, drag.nodeId) : null;
      if (gn && nodeEl) {
        gn.x = drag.startX;
        gn.y = drag.startY;
        nodeEl.style.left = `${gn.x}px`;
        nodeEl.style.top = `${gn.y}px`;
        updateEdgesForNode(graph, drag.nodeId);
      }
    }
  }

  function handleNodeTapInLinkMode(nodeId) {
    if (!linkSourceNodeId) {
      enterLinkMode(nodeId);
    } else if (linkSourceNodeId === nodeId) {
      clearLinkMode();
    } else {
      const fromId = linkSourceNodeId;
      const toId = nodeId;
      clearLinkMode();
      promptCreateEdge(fromId, toId);
    }
  }

  function flushPendingGraphRefresh() {
    if (pendingGraphRefresh && !activeDrag && !activePan && !multiTouchGesture) {
      pendingGraphRefresh = false;
      renderGraphList();
      renderGraphCanvas();
    }
  }

  function bindNodeEvents(el, nodeId) {
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      if (multiTouchGesture || activeTouches.size > 1) return;

      const graph = getActiveGraph();
      const gn = graph ? getGraphNodeRecord(graph.id, nodeId) : null;
      if (!graph || !gn) return;

      activeDrag = {
        nodeId,
        graphId: graph.id,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: gn.x,
        startY: gn.y,
        moved: false,
        longPressed: false,
      };

      if (e.pointerType === 'touch' && !els.viewport.classList.contains('is-linking')) {
        scheduleLongPress(e.clientX, e.clientY, (cx, cy) => {
          if (activeDrag && activeDrag.nodeId === nodeId) {
            activeDrag.longPressed = true;
            abortActiveNodeDrag(true);
          }
          openNodeMenu(nodeId, cx, cy);
        });
      }

      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {}
    });

    el.addEventListener('pointermove', (e) => {
      if (!activeDrag || activeDrag.nodeId !== nodeId || activeDrag.pointerId !== e.pointerId) return;
      if (multiTouchGesture) {
        cancelLongPress();
        abortActiveNodeDrag(true);
        return;
      }
      const dxScreen = e.clientX - activeDrag.startClientX;
      const dyScreen = e.clientY - activeDrag.startClientY;
      const dragThreshold = e.pointerType === 'touch' ? 10 : 6;
      if (!activeDrag.moved && Math.hypot(dxScreen, dyScreen) < dragThreshold) return;

      cancelLongPress();
      activeDrag.moved = true;
      el.classList.add('is-dragging');

      const graph = getActiveGraph();
      if (!graph || graph.id !== activeDrag.graphId) return;
      const gn = getGraphNodeRecord(graph.id, nodeId);
      if (!gn) return;

      gn.x = Math.round(activeDrag.startX + dxScreen / graph.zoom);
      gn.y = Math.round(activeDrag.startY + dyScreen / graph.zoom);
      gn.updatedAt = PCW.nextTimestamp();
      const liveEl = nodeDomMap.get(nodeId) || el;
      liveEl.style.left = `${gn.x}px`;
      liveEl.style.top = `${gn.y}px`;
      updateEdgesForNode(graph, nodeId);
    });

    el.addEventListener('pointerup', (e) => {
      cancelLongPress();
      if (!activeDrag || activeDrag.nodeId !== nodeId || activeDrag.pointerId !== e.pointerId) return;
      const didMove = activeDrag.moved;
      const wasLongPressed = activeDrag.longPressed;
      activeDrag = null;
      const liveEl = nodeDomMap.get(nodeId) || el;
      liveEl.classList.remove('is-dragging');
      try {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch (_) {}

      if (wasLongPressed || multiTouchGesture) {
        flushPendingGraphRefresh();
        return;
      }

      if (didMove) {
        // 拖曳節點：只移動節點，不額外切換選取或開啟面板
        PCW.saveStateNow({ reason: 'graphNodeMove' });
      } else if (els.viewport.classList.contains('is-linking')) {
        handleNodeTapInLinkMode(nodeId);
      } else {
        // 單擊節點：只選取節點並顯示詳細資訊
        setSelection('node', nodeId, { pointerType: e.pointerType });
      }
      flushPendingGraphRefresh();
    });

    el.addEventListener('pointercancel', (e) => {
      cancelLongPress();
      if (!activeDrag || activeDrag.nodeId !== nodeId || activeDrag.pointerId !== e.pointerId) return;
      const didMove = activeDrag.moved;
      activeDrag = null;
      const liveEl = nodeDomMap.get(nodeId) || el;
      liveEl.classList.remove('is-dragging');
      try {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch (_) {}
      if (didMove && !multiTouchGesture) {
        PCW.saveStateNow({ reason: 'graphNodeMove' });
      }
      flushPendingGraphRefresh();
    });

    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      cancelLongPress();
      // 觸控長按已由長按計時器開啟選單，避免瀏覽器原生觸控 contextmenu 重複觸發並強制開啟右側面板
      if (e.pointerType === 'touch' || (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) {
        return;
      }
      setSelection('node', nodeId);
      openNodeMenu(nodeId, e.clientX, e.clientY);
    });
  }

  function openLinkedDocument(node) {
    const doc = PCW.state.documents.find((d) => d.id === node.documentId);
    if (!doc) {
      PCW.openDialog({
        title: '無法開啟文件',
        message: '此節點關聯的文件已不存在。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }
    PCW.switchView('write');
    PCW.writing.openDocument(doc.id);
  }

  function renderGraphList() {
    const activeId = PCW.state.ui.activeGraphId;
    els.graphList.innerHTML = '';

    if (PCW.state.graphs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tree-empty';
      empty.textContent = '尚無關聯圖';
      els.graphList.appendChild(empty);
      return;
    }

    PCW.state.graphs.forEach((graph) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `graph-item ${graph.id === activeId ? 'is-selected' : ''}`;
      btn.innerHTML = `<span>◇ ${PCW.escapeHtml(graph.title || '未命名關聯圖')}</span>`;
      btn.addEventListener('click', () => selectGraph(graph.id));
      els.graphList.appendChild(btn);
    });
  }

  function renderGraphCanvas() {
    const graph = getActiveGraph();
    els.graphEmpty.hidden = Boolean(graph);
    els.graphBox.hidden = !graph;

    nodeDomMap.clear();
    edgeDomMap.clear();
    els.nodesLayer.innerHTML = '';
    els.edgesGroup.innerHTML = '';

    if (!graph) {
      clearLinkMode();
      setSelection(null, null);
      return;
    }

    if (els.graphTitle.value !== graph.title) {
      els.graphTitle.value = graph.title || '';
    }
    applyWorldTransform(graph);

    const nodes = getGraphNodes(graph.id);
    const edges = getGraphEdges(graph.id);

    edges.forEach((edge) => {
      const dom = createEdgeElements(edge);
      edgeDomMap.set(edge.id, dom);
      els.edgesGroup.appendChild(dom.group);
    });

    nodes.forEach((placedNode) => {
      const el = createNodeElement(placedNode);
      nodeDomMap.set(placedNode.id, el);
      els.nodesLayer.appendChild(el);
    });

    if (nodes.length > 0 && PCW.hasSavedLocalGraphView && !PCW.hasSavedLocalGraphView(graph.id)) {
      const rect = els.viewport.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        fitView(graph, { maxZoom: 1 });
      }
    }

    updateAllEdgesGeometry(graph);
    renderInspector();
  }

  function selectGraph(graphId) {
    const graph = PCW.state.graphs.find((g) => g.id === graphId);
    if (!graph) return;
    PCW.state.ui.activeGraphId = graph.id;
    PCW.state.ui.updatedAt = PCW.nextTimestamp();
    clearLinkMode();
    setSelection(null, null);
    PCW.saveStateSilent();
    renderGraphList();
    renderGraphCanvas();
  }

  function createGraph() {
    PCW.openDialog({
      title: '新增關聯圖',
      fields: [
        { name: 'title', label: '關聯圖名稱', type: 'text', value: '未命名關聯圖', required: true },
      ],
      confirmText: '建立',
      onConfirm: (values) => {
        const now = PCW.nextTimestamp();
        const graph = {
          id: PCW.uid('graph'),
          title: values.title.trim(),
          panX: 0,
          panY: 0,
          zoom: 1,
          updatedAt: now,
        };
        PCW.state.graphs.push(graph);
        PCW.saveLocalGraphView(graph.id, graph.panX, graph.panY, graph.zoom);
        PCW.state.ui.activeGraphId = graph.id;
        PCW.state.ui.updatedAt = now;
        PCW.saveStateNow();
        renderGraphList();
        renderGraphCanvas();
      },
    });
  }

  function deleteActiveGraph() {
    const graph = getActiveGraph();
    if (!graph) return;
    PCW.openDialog({
      title: '刪除關聯圖',
      message: `確定要刪除「${graph.title || '未命名關聯圖'}」嗎？此圖上的節點擺放與連線會一併移除（共用節點本體與 Writing 文件不會被刪除）。`,
      confirmText: '刪除',
      danger: true,
      onConfirm: () => {
        PCW.state.graphs = PCW.state.graphs.filter((g) => g.id !== graph.id);
        PCW.state.graphNodes = PCW.state.graphNodes.filter((gn) => gn.graphId !== graph.id);
        PCW.state.edges = PCW.state.edges.filter((e) => e.graphId !== graph.id);
        PCW.state.ui.activeGraphId = PCW.state.graphs[0]?.id || null;
        PCW.state.ui.updatedAt = PCW.nextTimestamp();
        clearLinkMode();
        setSelection(null, null);
        PCW.saveStateNow();
        renderGraphList();
        renderGraphCanvas();
      },
    });
  }

  function findNonOverlappingPos(graphId, baseX, baseY) {
    const existing = getGraphNodes(graphId);
    let x = Math.round(baseX);
    let y = Math.round(baseY);
    for (let step = 0; step < 36; step += 1) {
      const collides = existing.some(
        (n) => Math.abs(n.x - x) < 188 && Math.abs(n.y - y) < 82
      );
      if (!collides) break;
      const angle = step * 0.9;
      const radius = 60 + Math.floor(step / 4) * 55;
      x = Math.round(baseX + Math.cos(angle) * radius);
      y = Math.round(baseY + Math.sin(angle) * radius);
    }
    return { x, y };
  }

  function renderDocumentTreePicker(container, hiddenInput, helpers) {
    const allFolders = Array.isArray(PCW.state.folders) ? PCW.state.folders : [];
    const allDocs = Array.isArray(PCW.state.documents) ? PCW.state.documents : [];
    const folderMap = new Map(allFolders.map((f) => [f.id, f]));

    function reachesRoot(folderId) {
      let cur = folderId;
      const seen = new Set();
      while (cur) {
        if (seen.has(cur)) return false;
        seen.add(cur);
        const f = folderMap.get(cur);
        if (!f) return true;
        cur = f.parentId || null;
      }
      return true;
    }

    function getNormalizedParentId(folder) {
      if (!folder.parentId || !folderMap.has(folder.parentId) || folder.parentId === folder.id) {
        return null;
      }
      return reachesRoot(folder.id) ? folder.parentId : null;
    }

    function getNormalizedDocFolderId(doc) {
      return doc.folderId && folderMap.has(doc.folderId) ? doc.folderId : null;
    }

    function getFolderBreadcrumb(folderId) {
      if (!folderId || !folderMap.has(folderId)) return '根目錄';
      const parts = [];
      let cur = folderId;
      const guard = new Set();
      while (cur && !guard.has(cur)) {
        guard.add(cur);
        const f = folderMap.get(cur);
        if (!f) break;
        parts.unshift(f.name || '未命名資料夾');
        cur = f.parentId && folderMap.has(f.parentId) ? f.parentId : null;
      }
      return parts.length > 0 ? parts.join(' ／ ') : '根目錄';
    }

    function sortFolders(list) {
      return list
        .slice()
        .sort((a, b) =>
          (a.name || '').localeCompare(b.name || '', 'zh-Hant', { numeric: true, sensitivity: 'base' })
        );
    }

    function sortDocs(list) {
      return list
        .slice()
        .sort((a, b) =>
          (a.title || '未命名文件').localeCompare(b.title || '未命名文件', 'zh-Hant', {
            numeric: true,
            sensitivity: 'base',
          })
        );
    }

    const expandedFolderIds = new Set();
    let selectedDocId = hiddenInput.value || '';

    const hintEl = document.createElement('div');
    hintEl.className = 'doc-picker-hint';
    hintEl.textContent = '點擊資料夾可逐層展開內容，再點選要加入的文件：';

    const treeBox = document.createElement('div');
    treeBox.className = 'doc-picker-tree';
    treeBox.setAttribute('role', 'tree');

    const selectionBar = document.createElement('div');
    selectionBar.className = 'doc-picker-selection';

    function updateSelectionBar() {
      const doc = allDocs.find((d) => d.id === selectedDocId);
      if (!doc) {
        selectionBar.classList.remove('has-selection');
        selectionBar.textContent = '目前尚未選擇文件';
        return;
      }
      const folderPath = getFolderBreadcrumb(getNormalizedDocFolderId(doc));
      const docTitle = doc.title || '未命名文件';
      selectionBar.classList.add('has-selection');
      selectionBar.textContent = `已選擇：${folderPath} ／ ${docTitle}`;
    }

    function renderLevel(parentId, parentEl, depth, ancestors) {
      const childFolders = sortFolders(allFolders.filter((f) => getNormalizedParentId(f) === parentId));
      const childDocs = sortDocs(allDocs.filter((d) => getNormalizedDocFolderId(d) === parentId));

      if (depth > 0 && childFolders.length === 0 && childDocs.length === 0) {
        const emptyRow = document.createElement('div');
        emptyRow.className = 'doc-picker-empty';
        emptyRow.style.paddingLeft = `${12 + depth * 18}px`;
        emptyRow.textContent = '（此資料夾尚無內容）';
        parentEl.appendChild(emptyRow);
        return;
      }

      childFolders.forEach((folder) => {
        if (ancestors.has(folder.id)) return;
        const isExpanded = expandedFolderIds.has(folder.id);
        const subFolderCount = allFolders.filter((f) => getNormalizedParentId(f) === folder.id).length;
        const subDocCount = allDocs.filter((d) => getNormalizedDocFolderId(d) === folder.id).length;
        const metaParts = [];
        if (subFolderCount > 0) metaParts.push(`${subFolderCount} 資料夾`);
        if (subDocCount > 0) metaParts.push(`${subDocCount} 文件`);
        const metaText = metaParts.length > 0 ? metaParts.join(' · ') : '空';

        const folderBtn = document.createElement('button');
        folderBtn.type = 'button';
        folderBtn.className = `doc-picker-row doc-picker-folder ${isExpanded ? 'is-expanded' : ''}`;
        folderBtn.style.paddingLeft = `${8 + depth * 18}px`;
        folderBtn.setAttribute('aria-expanded', String(isExpanded));
        folderBtn.innerHTML =
          `<span class="doc-picker-chevron">${isExpanded ? '▾' : '▸'}</span>` +
          `<span class="doc-picker-icon">📁</span>` +
          `<span class="doc-picker-folder-name">${PCW.escapeHtml(folder.name || '未命名資料夾')}</span>` +
          `<span class="doc-picker-meta">${PCW.escapeHtml(metaText)}</span>`;

        folderBtn.addEventListener('click', () => {
          if (expandedFolderIds.has(folder.id)) {
            expandedFolderIds.delete(folder.id);
          } else {
            expandedFolderIds.add(folder.id);
          }
          renderPickerTree();
        });

        parentEl.appendChild(folderBtn);

        if (isExpanded) {
          const nextAncestors = new Set(ancestors);
          nextAncestors.add(folder.id);
          renderLevel(folder.id, parentEl, depth + 1, nextAncestors);
        }
      });

      childDocs.forEach((doc) => {
        const isSelected = doc.id === selectedDocId;
        const folderPath = getFolderBreadcrumb(getNormalizedDocFolderId(doc));
        const docBtn = document.createElement('button');
        docBtn.type = 'button';
        docBtn.className = `doc-picker-row doc-picker-doc ${isSelected ? 'is-selected' : ''}`;
        docBtn.style.paddingLeft = `${8 + depth * 18}px`;
        docBtn.innerHTML =
          `<span class="doc-picker-chevron"></span>` +
          `<span class="doc-picker-icon">▤</span>` +
          `<span class="doc-picker-doc-body">` +
          `<span class="doc-picker-doc-title">${PCW.escapeHtml(doc.title || '未命名文件')}</span>` +
          `<span class="doc-picker-doc-path">所屬資料夾：${PCW.escapeHtml(folderPath)}</span>` +
          `</span>`;

        docBtn.addEventListener('click', () => {
          selectedDocId = doc.id;
          hiddenInput.value = doc.id;
          if (helpers && helpers.clearError) helpers.clearError();
          renderPickerTree();
          updateSelectionBar();
        });

        parentEl.appendChild(docBtn);
      });
    }

    function renderPickerTree() {
      const prevScroll = treeBox.scrollTop;
      treeBox.innerHTML = '';
      renderLevel(null, treeBox, 0, new Set());
      treeBox.scrollTop = prevScroll;
    }

    renderPickerTree();
    updateSelectionBar();
    container.append(hintEl, treeBox, selectionBar);
  }
  function addNodeAt(type, worldPos) {
    const graph = getActiveGraph();
    if (!graph) return;
    const center = worldPos || getViewportCenterWorld(graph);
    const pos = worldPos
      ? { x: Math.round(center.x - 84), y: Math.round(center.y - 31) }
      : findNonOverlappingPos(graph.id, center.x - 84, center.y - 31);
    const x = pos.x;
    const y = pos.y;

    if (type === 'independent') {
      PCW.openDialog({
        title: '新增獨立節點',
        fields: [
          { name: 'name', label: '節點名稱', type: 'text', value: '新節點', required: true },
          { name: 'note', label: '說明（選填）', type: 'text', value: '' },
          { name: 'color', label: '節點顏色', type: 'color', value: '#3867d6' },
        ],
        confirmText: '新增',
        onConfirm: (values) => {
          const now = PCW.nextTimestamp();
          const node = {
            id: PCW.uid('node'),
            type: 'independent',
            documentId: null,
            name: values.name.trim(),
            note: (values.note || '').trim(),
            color: values.color || '#3867d6',
            updatedAt: now,
          };
          const graphNode = {
            id: `${graph.id}__${node.id}`,
            graphId: graph.id,
            nodeId: node.id,
            x,
            y,
            updatedAt: now,
          };
          PCW.state.nodes.push(node);
          PCW.state.graphNodes.push(graphNode);
          PCW.saveStateNow();
          renderGraphCanvas();
          setSelection('node', node.id);
        },
      });
      return;
    }

    if (type === 'existing') {
      const placedIds = new Set(
        PCW.state.graphNodes.filter((gn) => gn.graphId === graph.id).map((gn) => gn.nodeId)
      );
      const available = PCW.state.nodes.filter((n) => !placedIds.has(n.id));
      if (available.length === 0) {
        PCW.openDialog({
          title: '沒有可加入的既有節點',
          message: '目前沒有尚未放置於此圖的其他節點。您可以先在其他圖建立節點，或在此新增新節點。',
          confirmText: '知道了',
          hideCancel: true,
        });
        return;
      }

      const options = available.map((n) => ({
        value: n.id,
        label: `${n.type === 'document' ? '▤ ' : '◇ '}${n.name || '未命名節點'}`,
      }));

      PCW.openDialog({
        title: '加入既有節點到此圖',
        fields: [
          { name: 'nodeId', label: '選擇既有節點（將保留原本名稱、顏色與說明，並在此圖獨立排列位置）', type: 'select', value: options[0].value, options },
        ],
        confirmText: '加入畫布',
        onConfirm: (values) => {
          const target = PCW.state.nodes.find((n) => n.id === values.nodeId);
          if (!target) return;
          const graphNode = {
            id: `${graph.id}__${target.id}`,
            graphId: graph.id,
            nodeId: target.id,
            x,
            y,
            updatedAt: PCW.nextTimestamp(),
          };
          PCW.state.graphNodes.push(graphNode);
          PCW.saveStateNow();
          renderGraphCanvas();
          setSelection('node', target.id);
        },
      });
      return;
    }

    if (PCW.state.documents.length === 0) {
      PCW.openDialog({
        title: '尚無可用文件',
        message: '目前 Writing 工作區中還沒有任何文件。請先建立文件後，再加入文件節點。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    PCW.openDialog({
      title: '新增文件節點',
      fields: [
        {
          name: 'documentId',
          label: '選擇關聯文件',
          type: 'custom',
          value: '',
          required: true,
          requiredMessage: '請先點選一份要加入關聯圖的文件',
          render: renderDocumentTreePicker,
        },
        { name: 'color', label: '節點顏色', type: 'color', value: '#7c5cbf' },
      ],
      confirmText: '加入畫布',
      onConfirm: (values) => {
        const doc = PCW.state.documents.find((d) => d.id === values.documentId);
        if (!doc) return;
        const now = PCW.nextTimestamp();
        const node = {
          id: PCW.uid('node'),
          type: 'document',
          documentId: doc.id,
          name: doc.title || '未命名文件',
          note: '',
          color: values.color || '#7c5cbf',
          updatedAt: now,
        };
        const graphNode = {
          id: `${graph.id}__${node.id}`,
          graphId: graph.id,
          nodeId: node.id,
          x,
          y,
          updatedAt: now,
        };
        PCW.state.nodes.push(node);
        PCW.state.graphNodes.push(graphNode);
        PCW.saveStateNow();
        renderGraphCanvas();
        setSelection('node', node.id);
      },
    });
  }

  function promptCreateEdge(fromNodeId, toNodeId) {
    const graph = getActiveGraph();
    if (!graph) return;
    const fromNode = PCW.state.nodes.find((n) => n.id === fromNodeId);
    const toNode = PCW.state.nodes.find((n) => n.id === toNodeId);
    if (!fromNode || !toNode) return;

    PCW.openDialog({
      title: `建立連線：${fromNode.name} → ${toNode.name}`,
      fields: [
        { name: 'label', label: '關係名稱（選填）', type: 'text', value: '', placeholder: '例如：師徒、敵對、引用' },
        {
          name: 'direction',
          label: '箭頭方向',
          type: 'select',
          value: 'forward',
          options: [
            { value: 'none', label: '無箭頭 (—)' },
            { value: 'forward', label: '單向箭頭 (→)' },
            { value: 'both', label: '雙向箭頭 (↔)' },
          ],
        },
        {
          name: 'style',
          label: '線條樣式',
          type: 'select',
          value: 'solid',
          options: [
            { value: 'solid', label: '實線' },
            { value: 'dashed', label: '虛線' },
            { value: 'dotted', label: '點線' },
          ],
        },
        { name: 'color', label: '線條顏色', type: 'color', value: '#667085' },
      ],
      confirmText: '建立連線',
      onConfirm: (values) => {
        const edge = {
          id: PCW.uid('edge'),
          graphId: graph.id,
          fromNodeId,
          toNodeId,
          label: (values.label || '').trim(),
          direction: values.direction || 'forward',
          style: values.style || 'solid',
          color: values.color || '#667085',
          updatedAt: PCW.nextTimestamp(),
        };
        PCW.state.edges.push(edge);
        PCW.saveStateNow();
        renderGraphCanvas();
        setSelection('edge', edge.id);
      },
    });
  }

  function promptEditEdge(edge) {
    const fromNode = PCW.state.nodes.find((n) => n.id === edge.fromNodeId);
    const toNode = PCW.state.nodes.find((n) => n.id === edge.toNodeId);
    PCW.openDialog({
      title: `編輯連線：${fromNode ? fromNode.name : '?'} → ${toNode ? toNode.name : '?'}`,
      fields: [
        { name: 'label', label: '關係名稱（選填）', type: 'text', value: edge.label || '' },
        {
          name: 'direction',
          label: '箭頭方向',
          type: 'select',
          value: edge.direction || 'none',
          options: [
            { value: 'none', label: '無箭頭 (—)' },
            { value: 'forward', label: '單向箭頭 (→)' },
            { value: 'both', label: '雙向箭頭 (↔)' },
          ],
        },
        {
          name: 'style',
          label: '線條樣式',
          type: 'select',
          value: edge.style || 'solid',
          options: [
            { value: 'solid', label: '實線' },
            { value: 'dashed', label: '虛線' },
            { value: 'dotted', label: '點線' },
          ],
        },
        { name: 'color', label: '線條顏色', type: 'color', value: edge.color || '#667085' },
      ],
      confirmText: '儲存',
      onConfirm: (values) => {
        edge.label = (values.label || '').trim();
        edge.direction = values.direction || 'none';
        edge.style = values.style || 'solid';
        edge.color = values.color || '#667085';
        edge.updatedAt = PCW.nextTimestamp();
        PCW.saveStateNow();
        updateAllEdgesGeometry(getActiveGraph());
        renderInspector();
      },
    });
  }

  function removeNodeFromCurrentGraph(nodeId) {
    const graph = getActiveGraph();
    if (!graph) return;
    PCW.state.graphNodes = PCW.state.graphNodes.filter(
      (gn) => !(gn.graphId === graph.id && gn.nodeId === nodeId)
    );
    PCW.state.edges = PCW.state.edges.filter(
      (e) => !(e.graphId === graph.id && (e.fromNodeId === nodeId || e.toNodeId === nodeId))
    );
    if (selection.type === 'node' && selection.id === nodeId) {
      setSelection(null, null);
    }
    if (linkSourceNodeId === nodeId) {
      clearLinkMode();
    }
    PCW.saveStateNow();
    renderGraphCanvas();
  }

  function promptRemoveNodeFromCurrentGraph(nodeId) {
    const graph = getActiveGraph();
    const node = PCW.state.nodes.find((n) => n.id === nodeId);
    if (!graph || !node) return;
    const edgeCount = PCW.state.edges.filter(
      (e) => e.graphId === graph.id && (e.fromNodeId === nodeId || e.toNodeId === nodeId)
    ).length;
    const edgeHint = edgeCount > 0 ? `此圖中與其相連的 ${edgeCount} 條連線也會一併移除。` : '';
    PCW.openDialog({
      title: '從此圖移除節點',
      message: `確定要將節點「${node.name || '未命名節點'}」從目前關聯圖移除嗎？${edgeHint}（節點本體仍會保留，之後可透過「加入既有節點」重新放入。）`,
      confirmText: '從此圖移除',
      danger: true,
      onConfirm: () => removeNodeFromCurrentGraph(nodeId),
    });
  }

  function deleteNodePermanently(nodeId) {
    const node = PCW.state.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const placedCount = PCW.state.graphNodes.filter((gn) => gn.nodeId === nodeId).length;
    const executeDelete = () => {
      PCW.state.nodes = PCW.state.nodes.filter((n) => n.id !== nodeId);
      PCW.state.graphNodes = PCW.state.graphNodes.filter((gn) => gn.nodeId !== nodeId);
      PCW.state.edges = PCW.state.edges.filter((e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId);
      if (selection.type === 'node' && selection.id === nodeId) {
        setSelection(null, null);
      }
      if (linkSourceNodeId === nodeId) {
        clearLinkMode();
      }
      PCW.saveStateNow();
      renderGraphCanvas();
    };

    const docNote = node.type === 'document' ? '（Writing 工作區中的原始文件不會被刪除。）' : '';
    const message =
      placedCount > 1
        ? `節點「${node.name || '未命名節點'}」目前同時出現在 ${placedCount} 張關聯圖中。確定要永久刪除嗎？這將從所有關聯圖移除該節點與其連線，且無法復原。${docNote}`
        : `確定要永久刪除節點「${node.name || '未命名節點'}」嗎？該節點與其相關連線將一併移除，且無法復原。${docNote}`;

    PCW.openDialog({
      title: placedCount > 1 ? '永久刪除共用節點' : '永久刪除節點',
      message,
      confirmText: '永久刪除',
      danger: true,
      onConfirm: executeDelete,
    });
  }

  function deleteEdgeById(edgeId) {
    PCW.state.edges = PCW.state.edges.filter((e) => e.id !== edgeId);
    if (selection.type === 'edge' && selection.id === edgeId) {
      setSelection(null, null);
    }
    PCW.saveStateNow();
    renderGraphCanvas();
  }

  function promptDeleteEdge(edgeId) {
    const edge = PCW.state.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    const fromNode = PCW.state.nodes.find((n) => n.id === edge.fromNodeId);
    const toNode = PCW.state.nodes.find((n) => n.id === edge.toNodeId);
    const pairText = `${fromNode ? fromNode.name : '?'} → ${toNode ? toNode.name : '?'}`;
    PCW.openDialog({
      title: '刪除連線',
      message: `確定要刪除「${pairText}」${edge.label ? `（${edge.label}）` : ''}的連線嗎？`,
      confirmText: '刪除連線',
      danger: true,
      onConfirm: () => deleteEdgeById(edgeId),
    });
  }

  function openNodeMenu(nodeId, clientX, clientY) {
    const node = PCW.state.nodes.find((n) => n.id === nodeId);
    if (!node) return;

    const items = [
      { label: '從此節點建立連線', onClick: () => enterLinkMode(node.id) },
      { label: '在右側面板編輯', onClick: () => setSelection('node', node.id) },
    ];
    if (node.type === 'document') {
      items.push({ label: '開啟關聯文件', onClick: () => openLinkedDocument(node) });
    }
    items.push({ divider: true });
    items.push({ label: '從此圖移除', onClick: () => promptRemoveNodeFromCurrentGraph(node.id) });
    items.push({ label: '永久刪除節點', danger: true, onClick: () => deleteNodePermanently(node.id) });

    PCW.openContextMenu(clientX, clientY, items);
  }

  function openEdgeMenu(edgeId, clientX, clientY) {
    const edge = PCW.state.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    PCW.openContextMenu(clientX, clientY, [
      { label: '編輯連線樣式與名稱…', onClick: () => promptEditEdge(edge) },
      {
        label: '反轉方向',
        onClick: () => {
          const prev = edge.fromNodeId;
          edge.fromNodeId = edge.toNodeId;
          edge.toNodeId = prev;
          edge.updatedAt = PCW.nextTimestamp();
          PCW.saveStateNow();
          updateAllEdgesGeometry(getActiveGraph());
          renderInspector();
        },
      },
      { divider: true },
      { label: '刪除連線', danger: true, onClick: () => promptDeleteEdge(edge.id) },
    ]);
  }

  function openCanvasMenu(clientX, clientY) {
    const graph = getActiveGraph();
    if (!graph) return;
    const worldPos = screenToWorld(clientX, clientY, graph);
    PCW.openContextMenu(clientX, clientY, [
      { label: '在此新增獨立節點', onClick: () => addNodeAt('independent', worldPos) },
      { label: '在此新增文件節點', onClick: () => addNodeAt('document', worldPos) },
      { label: '在此加入既有節點…', onClick: () => addNodeAt('existing', worldPos) },
      { divider: true },
      { label: '重設視角 (100%)', onClick: () => resetView(graph) },
      { label: '置中顯示全部節點', onClick: () => fitView(graph) },
    ]);
  }

  function zoomAtPoint(graph, newZoom, clientX, clientY) {
    const clamped = clampZoom(newZoom);
    const rect = els.viewport.getBoundingClientRect();
    const px = clientX != null ? clientX - rect.left : rect.width / 2;
    const py = clientY != null ? clientY - rect.top : rect.height / 2;

    const worldX = (px - graph.panX) / graph.zoom;
    const worldY = (py - graph.panY) / graph.zoom;

    graph.zoom = clamped;
    graph.panX = px - worldX * clamped;
    graph.panY = py - worldY * clamped;

    applyWorldTransform(graph);
    PCW.saveLocalGraphView(graph.id, graph.panX, graph.panY, graph.zoom);
  }

  function resetView(graph) {
    graph.panX = 0;
    graph.panY = 0;
    graph.zoom = 1;
    applyWorldTransform(graph);
    PCW.saveLocalGraphView(graph.id, graph.panX, graph.panY, graph.zoom);
  }

  function fitView(graph, options) {
    const nodes = getGraphNodes(graph.id);
    if (nodes.length === 0) {
      resetView(graph);
      return;
    }
    const rect = els.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    nodes.forEach((n) => {
      const el = nodeDomMap.get(n.id);
      const w = el && el.offsetWidth ? el.offsetWidth : 168;
      const h = el && el.offsetHeight ? el.offsetHeight : 62;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + w);
      maxY = Math.max(maxY, n.y + h);
    });

    const boxW = Math.max(100, maxX - minX);
    const boxH = Math.max(100, maxY - minY);
    const defaultPad = isMobileViewport() ? 28 : 64;
    const pad = options && Number.isFinite(Number(options.padding)) ? Number(options.padding) : defaultPad;
    const maxZoom = options && Number.isFinite(Number(options.maxZoom)) ? Number(options.maxZoom) : 1.15;
    const availW = Math.max(80, rect.width - pad * 2);
    const availH = Math.max(80, rect.height - pad * 2);
    const zoom = clampZoom(Math.min(availW / boxW, availH / boxH, maxZoom));

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    graph.zoom = zoom;
    graph.panX = rect.width / 2 - centerX * zoom;
    graph.panY = rect.height / 2 - centerY * zoom;

    applyWorldTransform(graph);
    PCW.saveLocalGraphView(graph.id, graph.panX, graph.panY, graph.zoom);
  }

  function renderSwatches(container, colors, onPick) {
    container.innerHTML = '';
    colors.forEach((color) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch';
      btn.style.background = color;
      btn.title = color;
      btn.addEventListener('click', () => onPick(color));
      container.appendChild(btn);
    });
  }

  function isMobileViewport() {
    return Boolean(global.matchMedia && global.matchMedia('(max-width: 768px)').matches);
  }

  function toggleGraphFocusMode(forceState) {
    const wantActive =
      typeof forceState === 'boolean'
        ? forceState
        : !document.body.classList.contains('graph-focus-mode');
    const active = isMobileViewport() ? false : wantActive;
    document.body.classList.toggle('graph-focus-mode', active);
    if (els.btnGraphFocus) {
      els.btnGraphFocus.classList.toggle('is-active', active);
      els.btnGraphFocus.textContent = active ? '退出專注模式' : '專注模式';
      els.btnGraphFocus.title = active ? '退出專注模式' : '開啟專注模式';
    }
  }

  function bindEvents() {
    els.btnAddGraph.addEventListener('click', createGraph);
    els.btnEmptyAddGraph.addEventListener('click', createGraph);
    els.btnDeleteGraph.addEventListener('click', deleteActiveGraph);

    els.graphTitle.addEventListener('input', () => {
      const graph = getActiveGraph();
      if (!graph) return;
      graph.title = els.graphTitle.value;
      graph.updatedAt = PCW.nextTimestamp();
      renderGraphList();
      PCW.scheduleSave(250);
    });

    els.btnAddIndNode.addEventListener('click', () => addNodeAt('independent', null));
    els.btnAddDocNode.addEventListener('click', () => addNodeAt('document', null));
    if (els.btnAddExistingNode) {
      els.btnAddExistingNode.addEventListener('click', () => addNodeAt('existing', null));
    }
    els.btnStartLink.addEventListener('click', () => {
      if (els.viewport.classList.contains('is-linking')) {
        clearLinkMode();
      } else {
        enterLinkMode(null);
      }
    });

    if (els.btnGraphFocus) {
      els.btnGraphFocus.addEventListener('click', () => {
        toggleGraphFocusMode();
      });
    }

    els.btnZoomIn.addEventListener('click', () => {
      const graph = getActiveGraph();
      if (graph) zoomAtPoint(graph, graph.zoom * 1.2);
    });
    els.btnZoomOut.addEventListener('click', () => {
      const graph = getActiveGraph();
      if (graph) zoomAtPoint(graph, graph.zoom / 1.2);
    });
    els.btnZoomReset.addEventListener('click', () => {
      const graph = getActiveGraph();
      if (graph) resetView(graph);
    });
    els.btnFitView.addEventListener('click', () => {
      const graph = getActiveGraph();
      if (graph) fitView(graph);
    });

    // 攔截畫布觸控結束後的瀏覽器合成 click / focus，避免剛彈出的右側資訊面板被幽靈點擊誤觸
    let viewportTouchStarted = false;
    els.viewport.addEventListener(
      'touchstart',
      () => {
        viewportTouchStarted = true;
      },
      { passive: true }
    );
    els.viewport.addEventListener(
      'touchend',
      (e) => {
        if (viewportTouchStarted) {
          if (e.touches.length === 0) viewportTouchStarted = false;
          if (e.cancelable) e.preventDefault();
        }
      },
      { passive: false }
    );
    els.viewport.addEventListener(
      'touchcancel',
      () => {
        viewportTouchStarted = false;
      },
      { passive: true }
    );

    // 在 capture 階段統一追蹤所有畫布觸控點（包含從節點上起手的雙指縮放）
    els.viewport.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType !== 'touch') return;
        if (activeTouches.size === 0) {
          multiTouchGesture = false;
        }
        activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouches.size >= 2) {
          multiTouchGesture = true;
          cancelLongPress();
          abortActiveNodeDrag(true);
          if (activePan) {
            try {
              if (els.viewport.hasPointerCapture(activePan.pointerId)) {
                els.viewport.releasePointerCapture(activePan.pointerId);
              }
            } catch (_) {}
            activePan = null;
            els.viewport.classList.remove('is-panning');
          }
          const pts = Array.from(activeTouches.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
          const graph = getActiveGraph();
          if (graph) {
            pinchState = { startDist: dist, startZoom: graph.zoom };
          }
        }
      },
      true
    );

    els.viewport.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType !== 'touch' || !activeTouches.has(e.pointerId)) return;
        activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouches.size >= 2 && pinchState) {
          const pts = Array.from(activeTouches.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
          const midX = (pts[0].x + pts[1].x) / 2;
          const midY = (pts[0].y + pts[1].y) / 2;
          const graph = getActiveGraph();
          if (graph) {
            zoomAtPoint(graph, pinchState.startZoom * (dist / pinchState.startDist), midX, midY);
          }
        }
      },
      true
    );

    const releaseViewportTouchCapture = (e) => {
      if (e.pointerType !== 'touch') return;
      activeTouches.delete(e.pointerId);
      if (activeTouches.size < 2) {
        pinchState = null;
      }
      if (activeTouches.size === 0) {
        // 讓當前 pointerup 冒泡階段仍能讀取 multiTouchGesture，事件結束後重置
        setTimeout(() => {
          if (activeTouches.size === 0) multiTouchGesture = false;
        }, 0);
      }
    };
    els.viewport.addEventListener('pointerup', releaseViewportTouchCapture, true);
    els.viewport.addEventListener('pointercancel', releaseViewportTouchCapture, true);

    els.viewport.addEventListener('pointerdown', (e) => {
      if (multiTouchGesture || activeTouches.size >= 2) return;
      if (e.button !== 0) return;
      if (e.target.closest('.graph-node, .edge-hit, .edge-label-bg')) return;
      const graph = getActiveGraph();
      if (!graph) return;

      activePan = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: graph.panX,
        startPanY: graph.panY,
        moved: false,
        longPressed: false,
      };

      if (e.pointerType === 'touch') {
        scheduleLongPress(e.clientX, e.clientY, (cx, cy) => {
          if (activePan) activePan.longPressed = true;
          els.viewport.classList.remove('is-panning');
          openCanvasMenu(cx, cy);
        });
      }

      els.viewport.classList.add('is-panning');
      try {
        els.viewport.setPointerCapture(e.pointerId);
      } catch (_) {}
    });

    els.viewport.addEventListener('pointermove', (e) => {
      if (multiTouchGesture) return;
      if (!activePan || activePan.pointerId !== e.pointerId) return;
      const dx = e.clientX - activePan.startClientX;
      const dy = e.clientY - activePan.startClientY;
      const panThreshold = e.pointerType === 'touch' ? 8 : 4;
      if (!activePan.moved && Math.hypot(dx, dy) < panThreshold) return;

      cancelLongPress();
      activePan.moved = true;
      const graph = getActiveGraph();
      if (!graph) return;

      graph.panX = activePan.startPanX + dx;
      graph.panY = activePan.startPanY + dy;
      applyWorldTransform(graph);
    });

    els.viewport.addEventListener('pointerup', (e) => {
      cancelLongPress();
      if (!activePan || activePan.pointerId !== e.pointerId) return;
      const didMove = activePan.moved;
      const wasLongPressed = activePan.longPressed;
      activePan = null;
      els.viewport.classList.remove('is-panning');
      try {
        if (els.viewport.hasPointerCapture(e.pointerId)) {
          els.viewport.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}

      if (wasLongPressed || multiTouchGesture) return;

      if (didMove) {
        // 移動畫布：只平移畫布並儲存視角
        const graph = getActiveGraph();
        if (graph) PCW.saveLocalGraphView(graph.id, graph.panX, graph.panY, graph.zoom);
      } else if (!els.viewport.classList.contains('is-linking')) {
        // 單擊空白畫布：取消選取並收合面板
        setSelection(null, null);
      }
      flushPendingGraphRefresh();
    });

    els.viewport.addEventListener('pointercancel', (e) => {
      cancelLongPress();
      if (!activePan || activePan.pointerId !== e.pointerId) return;
      const didMove = activePan.moved;
      activePan = null;
      els.viewport.classList.remove('is-panning');
      try {
        if (els.viewport.hasPointerCapture(e.pointerId)) {
          els.viewport.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
      if (didMove && !multiTouchGesture) {
        const graph = getActiveGraph();
        if (graph) PCW.saveLocalGraphView(graph.id, graph.panX, graph.panY, graph.zoom);
      }
      flushPendingGraphRefresh();
    });

    els.viewport.addEventListener(
      'wheel',
      (e) => {
        const graph = getActiveGraph();
        if (!graph) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        zoomAtPoint(graph, graph.zoom * factor, e.clientX, e.clientY);
      },
      { passive: false }
    );

    els.viewport.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.graph-node, .edge-hit, .edge-label-bg')) return;
      e.preventDefault();
      cancelLongPress();
      if (e.pointerType === 'touch' || (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) {
        return;
      }
      openCanvasMenu(e.clientX, e.clientY);
    });

    // 防止任何起手不在詳細資訊面板內的點擊事件誤觸面板按鈕或輸入框
    els.inspector.addEventListener(
      'pointerdown',
      () => {
        if (performance.now() >= inspectorShieldUntil) {
          inspectorPointerArmed = true;
        }
      },
      true
    );
    els.inspector.addEventListener(
      'click',
      (e) => {
        if (e.detail !== 0 && (performance.now() < inspectorShieldUntil || !inspectorPointerArmed)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true
    );

    els.btnCloseInspector.addEventListener('click', () => setSelection(null, null));

    renderSwatches(els.inspColorSwatches, NODE_SWATCHES, (color) => {
      if (selection.type !== 'node') return;
      const node = PCW.state.nodes.find((n) => n.id === selection.id);
      const graph = getActiveGraph();
      if (!node || !graph) return;
      node.color = color;
      node.updatedAt = PCW.nextTimestamp();
      els.inspNodeColor.value = color;
      updateSingleNodeDom(node, getGraphNodeRecord(graph.id, node.id));
      PCW.saveStateNow();
    });

    renderSwatches(els.inspEdgeSwatches, EDGE_SWATCHES, (color) => {
      if (selection.type !== 'edge') return;
      const edge = PCW.state.edges.find((e) => e.id === selection.id);
      if (!edge) return;
      edge.color = color;
      edge.updatedAt = PCW.nextTimestamp();
      els.inspEdgeColor.value = color;
      updateAllEdgesGeometry(getActiveGraph());
      PCW.saveStateNow();
    });

    els.inspNodeName.addEventListener('input', () => {
      if (selection.type !== 'node') return;
      const node = PCW.state.nodes.find((n) => n.id === selection.id);
      const graph = getActiveGraph();
      if (!node || !graph) return;
      node.name = els.inspNodeName.value;
      node.updatedAt = PCW.nextTimestamp();
      updateSingleNodeDom(node, getGraphNodeRecord(graph.id, node.id));
      updateEdgesForNode(graph, node.id);
      PCW.scheduleSave(250);
    });

    els.inspNodeColor.addEventListener('input', () => {
      if (selection.type !== 'node') return;
      const node = PCW.state.nodes.find((n) => n.id === selection.id);
      const graph = getActiveGraph();
      if (!node || !graph) return;
      node.color = els.inspNodeColor.value;
      node.updatedAt = PCW.nextTimestamp();
      updateSingleNodeDom(node, getGraphNodeRecord(graph.id, node.id));
      PCW.scheduleSave(250);
    });

    els.inspNodeNote.addEventListener('input', () => {
      if (selection.type !== 'node') return;
      const node = PCW.state.nodes.find((n) => n.id === selection.id);
      const graph = getActiveGraph();
      if (!node || !graph) return;
      node.note = els.inspNodeNote.value;
      node.updatedAt = PCW.nextTimestamp();
      updateSingleNodeDom(node, getGraphNodeRecord(graph.id, node.id));
      updateEdgesForNode(graph, node.id);
      PCW.scheduleSave(250);
    });

    els.btnOpenLinkedDoc.addEventListener('click', () => {
      if (selection.type !== 'node') return;
      const node = PCW.state.nodes.find((n) => n.id === selection.id);
      if (node && node.type === 'document') openLinkedDocument(node);
    });

    els.btnInspStartLink.addEventListener('click', () => {
      if (selection.type !== 'node') return;
      enterLinkMode(selection.id);
    });

    if (els.btnRemoveNodeFromGraph) {
      els.btnRemoveNodeFromGraph.addEventListener('click', () => {
        if (selection.type !== 'node') return;
        promptRemoveNodeFromCurrentGraph(selection.id);
      });
    }

    els.btnDeleteNode.addEventListener('click', () => {
      if (selection.type !== 'node') return;
      deleteNodePermanently(selection.id);
    });

    els.inspEdgeLabel.addEventListener('input', () => {
      if (selection.type !== 'edge') return;
      const edge = PCW.state.edges.find((e) => e.id === selection.id);
      if (!edge) return;
      edge.label = els.inspEdgeLabel.value;
      edge.updatedAt = PCW.nextTimestamp();
      updateAllEdgesGeometry(getActiveGraph());
      PCW.scheduleSave(250);
    });

    els.inspEdgeDir.addEventListener('change', () => {
      if (selection.type !== 'edge') return;
      const edge = PCW.state.edges.find((e) => e.id === selection.id);
      if (!edge) return;
      edge.direction = els.inspEdgeDir.value;
      edge.updatedAt = PCW.nextTimestamp();
      updateAllEdgesGeometry(getActiveGraph());
      PCW.saveStateNow();
    });

    els.inspEdgeStyle.addEventListener('change', () => {
      if (selection.type !== 'edge') return;
      const edge = PCW.state.edges.find((e) => e.id === selection.id);
      if (!edge) return;
      edge.style = els.inspEdgeStyle.value;
      edge.updatedAt = PCW.nextTimestamp();
      updateAllEdgesGeometry(getActiveGraph());
      PCW.saveStateNow();
    });

    els.inspEdgeColor.addEventListener('input', () => {
      if (selection.type !== 'edge') return;
      const edge = PCW.state.edges.find((e) => e.id === selection.id);
      if (!edge) return;
      edge.color = els.inspEdgeColor.value;
      edge.updatedAt = PCW.nextTimestamp();
      updateAllEdgesGeometry(getActiveGraph());
      PCW.scheduleSave(250);
    });

    els.btnSwapEdgeDir.addEventListener('click', () => {
      if (selection.type !== 'edge') return;
      const edge = PCW.state.edges.find((e) => e.id === selection.id);
      if (!edge) return;
      const prev = edge.fromNodeId;
      edge.fromNodeId = edge.toNodeId;
      edge.toNodeId = prev;
      edge.updatedAt = PCW.nextTimestamp();
      updateAllEdgesGeometry(getActiveGraph());
      renderInspector();
      PCW.saveStateNow();
    });

    els.btnDeleteEdge.addEventListener('click', () => {
      if (selection.type !== 'edge') return;
      promptDeleteEdge(selection.id);
    });
  }

  function resetTransientState() {
    cancelLongPress();
    activeDrag = null;
    activePan = null;
    pendingGraphRefresh = false;
    activeTouches.clear();
    multiTouchGesture = false;
    pinchState = null;
    if (inspectorShieldTimer) {
      clearTimeout(inspectorShieldTimer);
      inspectorShieldTimer = null;
    }
    if (els.inspector) els.inspector.classList.remove('is-touch-shielded');
    if (document.body.classList.contains('graph-focus-mode')) {
      toggleGraphFocusMode(false);
    }
    clearLinkMode();
    setSelection(null, null);
    if (els.graphTitle) els.graphTitle.value = '';
    if (els.nodesLayer) els.nodesLayer.innerHTML = '';
    if (els.edgesGroup) els.edgesGroup.innerHTML = '';
  }

  function init() {
    cacheElements();
    bindEvents();
    renderGraphList();
    renderGraphCanvas();
  }

  PCW.graph = {
    init,
    isInteracting() {
      return Boolean(activeDrag || activePan || multiTouchGesture);
    },
    refresh() {
      if (activeDrag || activePan || multiTouchGesture) {
        pendingGraphRefresh = true;
        return;
      }
      pendingGraphRefresh = false;
      renderGraphList();
      renderGraphCanvas();
    },
    resetTransientState,
    clearLinkMode,
    toggleFocusMode: toggleGraphFocusMode,
    isLinking() {
      return els.viewport && els.viewport.classList.contains('is-linking');
    },
  };
})(window);
