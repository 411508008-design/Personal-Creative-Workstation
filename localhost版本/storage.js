(function (global) {
  'use strict';

  const STORAGE_KEY = 'pcw_v4';
  const LEGACY_KEY = 'pcw3';

  const PCW = (global.PCW = global.PCW || {});

  function uid(prefix) {
    const rand = Math.random().toString(36).slice(2, 7);
    return `${prefix}-${Date.now().toString(36)}-${rand}`;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function stripHtml(html) {
    if (!html) return '';
    const temp = document.createElement('div');
    temp.innerHTML = html;
    return (temp.textContent || temp.innerText || '').replace(/\u00a0/g, ' ');
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function createEmptyState() {
    return {
      documents: [],
      folders: [],
      graphs: [],
      nodes: [],
      edges: [],
      ui: {
        activeView: 'write',
        activeDocId: null,
        activeGraphId: null,
        collapsedFolderIds: [],
      },
    };
  }

  function migrateLegacyPcw3(raw) {
    const state = createEmptyState();
    const docIdMap = new Map();

    if (Array.isArray(raw.docs)) {
      raw.docs.forEach((d) => {
        const newId = uid('doc');
        docIdMap.set(String(d.id), newId);
        state.documents.push({
          id: newId,
          title: typeof d.title === 'string' && d.title ? d.title : '未命名文件',
          folderId: null,
          contentHtml: typeof d.html === 'string' ? d.html : '',
          updatedAt: Date.now(),
        });
      });
    }

    if (Array.isArray(raw.graphs)) {
      raw.graphs.forEach((g) => {
        const newGraphId = uid('graph');
        state.graphs.push({
          id: newGraphId,
          title: typeof g.title === 'string' && g.title ? g.title : '未命名關聯圖',
          panX: 0,
          panY: 0,
          zoom: 1,
        });

        const nodeIdMap = new Map();
        if (Array.isArray(g.nodes)) {
          g.nodes.forEach((n) => {
            const newNodeId = uid('node');
            nodeIdMap.set(String(n.id), newNodeId);
            const mappedDocId = n.doc != null ? docIdMap.get(String(n.doc)) || null : null;
            state.nodes.push({
              id: newNodeId,
              graphId: newGraphId,
              type: mappedDocId ? 'document' : 'independent',
              documentId: mappedDocId,
              name: typeof n.name === 'string' && n.name ? n.name : '節點',
              note: typeof n.note === 'string' ? n.note : '',
              color: typeof n.c === 'string' && n.c ? n.c : (mappedDocId ? '#7c5cbf' : '#3867d6'),
              x: Number.isFinite(Number(n.x)) ? Number(n.x) : 160,
              y: Number.isFinite(Number(n.y)) ? Number(n.y) : 160,
            });
          });
        }

        if (Array.isArray(g.edges)) {
          g.edges.forEach((e) => {
            const fromId = nodeIdMap.get(String(e.a));
            const toId = nodeIdMap.get(String(e.b));
            if (fromId && toId) {
              state.edges.push({
                id: uid('edge'),
                graphId: newGraphId,
                fromNodeId: fromId,
                toNodeId: toId,
                label: typeof e.t === 'string' ? e.t : '',
                direction: 'none',
                color: '#667085',
                style: 'solid',
              });
            }
          });
        }
      });
    }

    if (state.documents.length > 0) state.ui.activeDocId = state.documents[0].id;
    if (state.graphs.length > 0) state.ui.activeGraphId = state.graphs[0].id;
    return state;
  }

  function normalizeState(raw) {
    const base = createEmptyState();
    if (!raw || typeof raw !== 'object') return base;

    base.folders = Array.isArray(raw.folders)
      ? raw.folders
          .filter((f) => f && f.id)
          .map((f) => ({
            id: String(f.id),
            name: typeof f.name === 'string' && f.name.trim() ? f.name : '未命名資料夾',
            parentId: f.parentId ? String(f.parentId) : null,
          }))
      : [];

    const folderIds = new Set(base.folders.map((f) => f.id));
    base.folders.forEach((f) => {
      if (f.parentId && (!folderIds.has(f.parentId) || f.parentId === f.id)) {
        f.parentId = null;
      }
    });

    base.documents = Array.isArray(raw.documents)
      ? raw.documents
          .filter((d) => d && d.id)
          .map((d) => ({
            id: String(d.id),
            title: typeof d.title === 'string' ? d.title : '未命名文件',
            folderId: d.folderId && folderIds.has(String(d.folderId)) ? String(d.folderId) : null,
            contentHtml: typeof d.contentHtml === 'string' ? d.contentHtml : '',
            updatedAt: Number.isFinite(Number(d.updatedAt)) ? Number(d.updatedAt) : Date.now(),
          }))
      : [];

    base.graphs = Array.isArray(raw.graphs)
      ? raw.graphs
          .filter((g) => g && g.id)
          .map((g) => ({
            id: String(g.id),
            title: typeof g.title === 'string' ? g.title : '未命名關聯圖',
            panX: Number.isFinite(Number(g.panX)) ? Number(g.panX) : 0,
            panY: Number.isFinite(Number(g.panY)) ? Number(g.panY) : 0,
            zoom: Number.isFinite(Number(g.zoom)) ? Math.min(2.5, Math.max(0.25, Number(g.zoom))) : 1,
          }))
      : [];

    const graphIds = new Set(base.graphs.map((g) => g.id));
    const docIds = new Set(base.documents.map((d) => d.id));

    base.nodes = Array.isArray(raw.nodes)
      ? raw.nodes
          .filter((n) => n && n.id && graphIds.has(String(n.graphId)))
          .map((n) => ({
            id: String(n.id),
            graphId: String(n.graphId),
            type: n.type === 'document' ? 'document' : 'independent',
            documentId: n.type === 'document' && n.documentId ? String(n.documentId) : null,
            name: typeof n.name === 'string' ? n.name : '新節點',
            note: typeof n.note === 'string' ? n.note : '',
            color: typeof n.color === 'string' && n.color ? n.color : '#3867d6',
            x: Number.isFinite(Number(n.x)) ? Number(n.x) : 120,
            y: Number.isFinite(Number(n.y)) ? Number(n.y) : 120,
          }))
      : [];

    const nodeIds = new Set(base.nodes.map((n) => n.id));
    base.edges = Array.isArray(raw.edges)
      ? raw.edges
          .filter(
            (e) =>
              e &&
              e.id &&
              graphIds.has(String(e.graphId)) &&
              nodeIds.has(String(e.fromNodeId)) &&
              nodeIds.has(String(e.toNodeId))
          )
          .map((e) => ({
            id: String(e.id),
            graphId: String(e.graphId),
            fromNodeId: String(e.fromNodeId),
            toNodeId: String(e.toNodeId),
            label: typeof e.label === 'string' ? e.label : '',
            direction: ['none', 'forward', 'both'].includes(e.direction) ? e.direction : 'none',
            color: typeof e.color === 'string' && e.color ? e.color : '#667085',
            style: ['solid', 'dashed', 'dotted'].includes(e.style) ? e.style : 'solid',
          }))
      : [];

    const rawUi = raw.ui && typeof raw.ui === 'object' ? raw.ui : {};
    base.ui.activeView = rawUi.activeView === 'graph' ? 'graph' : 'write';
    base.ui.activeDocId =
      rawUi.activeDocId && docIds.has(String(rawUi.activeDocId))
        ? String(rawUi.activeDocId)
        : base.documents[0]?.id || null;
    base.ui.activeGraphId =
      rawUi.activeGraphId && graphIds.has(String(rawUi.activeGraphId))
        ? String(rawUi.activeGraphId)
        : base.graphs[0]?.id || null;
    base.ui.collapsedFolderIds = Array.isArray(rawUi.collapsedFolderIds)
      ? rawUi.collapsedFolderIds.map(String).filter((id) => folderIds.has(id))
      : [];

    return base;
  }

  function loadState() {
    try {
      const saved = global.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return normalizeState(JSON.parse(saved));
      }
      const legacy = global.localStorage.getItem(LEGACY_KEY);
      if (legacy) {
        const migrated = migrateLegacyPcw3(JSON.parse(legacy));
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        return migrated;
      }
    } catch (err) {
      console.error('載入本機資料失敗：', err);
    }
    return createEmptyState();
  }

  let saveTimer = null;

  function setStatus(text, isSaving) {
    const el = document.getElementById('saveStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-saving', Boolean(isSaving));
  }

  function saveStateNow() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(PCW.state));
      setStatus('已儲存', false);
    } catch (err) {
      console.error('儲存本機資料失敗：', err);
      setStatus('儲存失敗（本機空間不足或受限）', false);
    }
  }

  function saveStateSilent() {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(PCW.state));
    } catch (err) {
      console.error('儲存本機資料失敗：', err);
    }
  }

  function scheduleSave(delayMs) {
    setStatus('儲存中…', true);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveStateNow, typeof delayMs === 'number' ? delayMs : 250);
  }

  PCW.state = loadState();
  PCW.uid = uid;
  PCW.escapeHtml = escapeHtml;
  PCW.stripHtml = stripHtml;
  PCW.formatTime = formatTime;
  PCW.saveStateNow = saveStateNow;
  PCW.saveStateSilent = saveStateSilent;
  PCW.scheduleSave = scheduleSave;
  PCW.setStatus = setStatus;
})(window);
