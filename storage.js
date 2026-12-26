(function (global) {
  'use strict';

  const DB_NAME = 'pcw_local_db';
  const DB_VERSION = 1;
  const STORE_KV = 'kv';
  const STORE_ENTITIES = 'entities';
  const STORE_BACKUPS = 'backups';

  const KV_UI_KEY = 'workspace_ui';
  const KV_SYNC_META_KEY = 'sync_meta';
  const KV_APP_META_KEY = 'app_meta';

  const FALLBACK_LS_KEY = 'pcw_v5_fallback_workspace';
  const FALLBACK_SYNC_KEY = 'pcw_v5_fallback_sync_meta';
  const FALLBACK_APP_META_KEY = 'pcw_v5_fallback_app_meta';
  const GRAPH_VIEW_KEY = 'pcw_v4_graph_views';

  // 舊版 localStorage 鍵值（僅用於首次自動升級遷移至 IndexedDB）
  const LEGACY_GUEST_KEY = 'pcw_v4_guest';
  const LEGACY_V4_KEY = 'pcw_v4';
  const LEGACY_V3_KEY = 'pcw3';
  const LEGACY_USER_PREFIX = 'pcw_v4_user_';
  const LEGACY_GUEST_MIGRATED_KEY = 'pcw_v4_guest_migrated_for';
  const GDRIVE_CLIENT_ID_KEY = 'pcw_gdrive_client_id';

  const COLLECTIONS = ['folders', 'documents', 'graphs', 'nodes', 'graphNodes', 'edges'];
  const MAX_ROLLING_BACKUPS = 8;

  const PCW = (global.PCW = global.PCW || {});

  let dbInstance = null;
  let useLocalStorageFallback = false;
  let saveTimer = null;
  let lastTimestamp = 0;
  let persistedEntityMap = createCollectionMap();
  let syncMeta = createDefaultSyncMeta();
  let appMeta = {
    migratedFromLocalStorageAt: 0,
    migratedFromFirebaseAt: 0,
    hadLegacyData: false,
    upgradeNoticeDismissed: false,
    welcomeSeededAt: 0,
    welcomeBaseline: null,
  };
  let broadcastChannel = null;
  const tabId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let statusClickHandler = null;

  function createCollectionMap() {
    return {
      folders: new Map(),
      documents: new Map(),
      graphs: new Map(),
      nodes: new Map(),
      graphNodes: new Map(),
      edges: new Map(),
    };
  }

  function createDefaultSyncMeta() {
    return {
      provider: null, // 'gdrive' | null
      linkedUser: null, // { displayName, email, photoLink }
      rootFolderId: null,
      docsFolderId: null,
      graphsFolderId: null,
      pageToken: null,
      lastSyncAt: 0,
      // fileRefs: { meta: { id, version, md5 }, sharedNodes: { id, version, md5 }, docs: { [docId]: { id, version, md5 } }, graphs: { [graphId]: { id, version, md5 } } }
      fileRefs: {
        meta: null,
        sharedNodes: null,
        docs: {},
        graphs: {},
      },
      // baseSnapshot: 上次與雲端確認一致的各集合序列化快照 { folders: { [id]: jsonStr }, ... }
      baseSnapshot: {
        folders: {},
        documents: {},
        graphs: {},
        nodes: {},
        graphNodes: {},
        edges: {},
        ui: null,
      },
      // tombstones: 離線或待同步刪除紀錄 { folders: { [id]: deletedAt }, ... }
      tombstones: {
        folders: {},
        documents: {},
        graphs: {},
        nodes: {},
        graphNodes: {},
        edges: {},
      },
    };
  }

  function nextTimestamp(prevTs) {
    const now = Date.now();
    const base = Math.max(now, lastTimestamp, Number(prevTs) || 0);
    lastTimestamp = base === lastTimestamp || base === Number(prevTs) ? base + 1 : base;
    return lastTimestamp;
  }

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

  function getUtf8ByteLength(str) {
    if (!str) return 0;
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(String(str)).length;
    }
    return unescape(encodeURIComponent(String(str))).length;
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function loadLocalGraphViews() {
    try {
      const raw = global.localStorage.getItem(GRAPH_VIEW_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function hasSavedLocalGraphView(graphId) {
    if (!graphId) return false;
    const views = loadLocalGraphViews();
    return Boolean(views && Object.prototype.hasOwnProperty.call(views, graphId));
  }

  function saveLocalGraphView(graphId, panX, panY, zoom) {
    if (!graphId) return;
    try {
      const views = loadLocalGraphViews();
      views[graphId] = {
        panX: Number.isFinite(Number(panX)) ? Number(panX) : 0,
        panY: Number.isFinite(Number(panY)) ? Number(panY) : 0,
        zoom: Number.isFinite(Number(zoom)) ? Math.min(2.5, Math.max(0.25, Number(zoom))) : 1,
      };
      global.localStorage.setItem(GRAPH_VIEW_KEY, JSON.stringify(views));
    } catch (_) {}
  }

  function preserveExplicitGraphViewsFromRaw(rawSource) {
    const data = rawSource && rawSource.data ? rawSource.data : rawSource;
    if (!data || !Array.isArray(data.graphs)) return;
    data.graphs.forEach((g) => {
      if (!g || !g.id) return;
      const gId = String(g.id);
      if (hasSavedLocalGraphView(gId)) return;
      const px = Number(g.panX);
      const py = Number(g.panY);
      const zm = Number(g.zoom);
      const hasCustomPan = (Number.isFinite(px) && px !== 0) || (Number.isFinite(py) && py !== 0);
      const hasCustomZoom = Number.isFinite(zm) && zm !== 1;
      if (hasCustomPan || hasCustomZoom) {
        saveLocalGraphView(gId, px, py, zm);
      }
    });
  }

  function htmlToMarkdown(html) {
    if (!html) return '';
    const temp = document.createElement('div');
    temp.innerHTML = String(html);

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.nodeValue.replace(/\u00a0/g, ' ');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toUpperCase();
      const inner = Array.from(node.childNodes).map(walk).join('');
      switch (tag) {
        case 'BR':
          return '\n';
        case 'STRONG':
        case 'B':
          return inner.trim() ? `**${inner}**` : inner;
        case 'EM':
        case 'I':
          return inner.trim() ? `*${inner}*` : inner;
        case 'H1':
          return `# ${inner.trim()}\n\n`;
        case 'H2':
        case 'H3':
          return `## ${inner.trim()}\n\n`;
        case 'BLOCKQUOTE':
          return (
            inner
              .trim()
              .split('\n')
              .map((line) => `> ${line}`)
              .join('\n') + '\n\n'
          );
        case 'LI':
          return `- ${inner.trim()}\n`;
        case 'UL':
        case 'OL':
          return `${inner}\n`;
        case 'P':
        case 'DIV':
          return `${inner.trimEnd()}\n\n`;
        default:
          return inner;
      }
    }

    return Array.from(temp.childNodes)
      .map(walk)
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd();
  }

  function createEmptyState() {
    return {
      documents: [],
      folders: [],
      graphs: [],
      nodes: [],
      graphNodes: [],
      edges: [],
      ui: {
        activeView: 'write',
        activeDocId: null,
        activeGraphId: null,
        collapsedFolderIds: [],
        updatedAt: 0,
      },
    };
  }

  function migrateLegacyPcw3(raw) {
    const state = createEmptyState();
    const docIdMap = new Map();
    const now = Date.now();

    if (Array.isArray(raw.docs)) {
      raw.docs.forEach((d) => {
        const newId = uid('doc');
        docIdMap.set(String(d.id), newId);
        state.documents.push({
          id: newId,
          title: typeof d.title === 'string' && d.title ? d.title : '未命名文件',
          folderId: null,
          contentMarkdown: typeof d.contentMarkdown === 'string' ? d.contentMarkdown : htmlToMarkdown(d.html || ''),
          updatedAt: now,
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
          updatedAt: now,
        });

        const nodeIdMap = new Map();
        if (Array.isArray(g.nodes)) {
          g.nodes.forEach((n) => {
            const newNodeId = uid('node');
            nodeIdMap.set(String(n.id), newNodeId);
            const mappedDocId = n.doc != null ? docIdMap.get(String(n.doc)) || null : null;
            state.nodes.push({
              id: newNodeId,
              type: mappedDocId ? 'document' : 'independent',
              documentId: mappedDocId,
              name: typeof n.name === 'string' && n.name ? n.name : '節點',
              note: typeof n.note === 'string' ? n.note : '',
              color: typeof n.c === 'string' && n.c ? n.c : mappedDocId ? '#7c5cbf' : '#3867d6',
              updatedAt: now,
            });
            state.graphNodes.push({
              id: `${newGraphId}__${newNodeId}`,
              graphId: newGraphId,
              nodeId: newNodeId,
              x: Number.isFinite(Number(n.x)) ? Number(n.x) : 160,
              y: Number.isFinite(Number(n.y)) ? Number(n.y) : 160,
              updatedAt: now,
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
                updatedAt: now,
              });
            }
          });
        }
      });
    }

    if (state.documents.length > 0) state.ui.activeDocId = state.documents[0].id;
    if (state.graphs.length > 0) state.ui.activeGraphId = state.graphs[0].id;
    state.ui.updatedAt = now;
    return state;
  }

  function breakFolderCycles(folders) {
    const folderMap = new Map(folders.map((f) => [f.id, f]));
    folders.forEach((f) => {
      if (!f.parentId) return;
      if (!folderMap.has(f.parentId) || f.parentId === f.id) {
        f.parentId = null;
        return;
      }
      const seen = new Set([f.id]);
      let cur = f.parentId;
      while (cur) {
        if (seen.has(cur)) {
          f.parentId = null;
          break;
        }
        seen.add(cur);
        const parent = folderMap.get(cur);
        cur = parent ? parent.parentId : null;
      }
    });
  }

  function normalizeState(raw) {
    const base = createEmptyState();
    if (!raw || typeof raw !== 'object') return base;
    const now = Date.now();

    base.folders = Array.isArray(raw.folders)
      ? raw.folders
          .filter((f) => f && f.id)
          .map((f) => ({
            id: String(f.id),
            name: typeof f.name === 'string' && f.name.trim() ? f.name : '未命名資料夾',
            parentId: f.parentId ? String(f.parentId) : null,
            updatedAt: Number.isFinite(Number(f.updatedAt)) ? Number(f.updatedAt) : now,
          }))
      : [];

    breakFolderCycles(base.folders);
    const folderIds = new Set(base.folders.map((f) => f.id));

    base.documents = Array.isArray(raw.documents)
      ? raw.documents
          .filter((d) => d && d.id)
          .map((d) => ({
            id: String(d.id),
            title: typeof d.title === 'string' ? d.title : '未命名文件',
            folderId: d.folderId && folderIds.has(String(d.folderId)) ? String(d.folderId) : null,
            contentMarkdown:
              typeof d.contentMarkdown === 'string' ? d.contentMarkdown : htmlToMarkdown(d.contentHtml || ''),
            updatedAt: Number.isFinite(Number(d.updatedAt)) ? Number(d.updatedAt) : now,
          }))
      : [];

    const localViews = loadLocalGraphViews();
    base.graphs = Array.isArray(raw.graphs)
      ? raw.graphs
          .filter((g) => g && g.id)
          .map((g) => {
            const gId = String(g.id);
            const v = localViews[gId];
            return {
              id: gId,
              title: typeof g.title === 'string' ? g.title : '未命名關聯圖',
              panX:
                v && Number.isFinite(Number(v.panX))
                  ? Number(v.panX)
                  : Number.isFinite(Number(g.panX))
                    ? Number(g.panX)
                    : 0,
              panY:
                v && Number.isFinite(Number(v.panY))
                  ? Number(v.panY)
                  : Number.isFinite(Number(g.panY))
                    ? Number(g.panY)
                    : 0,
              zoom:
                v && Number.isFinite(Number(v.zoom))
                  ? Math.min(2.5, Math.max(0.25, Number(v.zoom)))
                  : Number.isFinite(Number(g.zoom))
                    ? Math.min(2.5, Math.max(0.25, Number(g.zoom)))
                    : 1,
              updatedAt: Number.isFinite(Number(g.updatedAt)) ? Number(g.updatedAt) : now,
            };
          })
      : [];

    const graphIds = new Set(base.graphs.map((g) => g.id));

    const nodeSeen = new Set();
    const migratedGraphNodes = [];

    if (Array.isArray(raw.nodes)) {
      raw.nodes.forEach((n) => {
        if (!n || !n.id) return;
        const nodeId = String(n.id);
        const nodeUpdatedAt = Number.isFinite(Number(n.updatedAt)) ? Number(n.updatedAt) : now;
        if (!nodeSeen.has(nodeId)) {
          nodeSeen.add(nodeId);
          base.nodes.push({
            id: nodeId,
            type: n.type === 'document' ? 'document' : 'independent',
            documentId: n.type === 'document' && n.documentId ? String(n.documentId) : null,
            name: typeof n.name === 'string' ? n.name : '新節點',
            note: typeof n.note === 'string' ? n.note : '',
            color: typeof n.color === 'string' && n.color ? n.color : '#3867d6',
            updatedAt: nodeUpdatedAt,
          });
        }
        if (n.graphId && graphIds.has(String(n.graphId)) && !Array.isArray(raw.graphNodes)) {
          const gId = String(n.graphId);
          migratedGraphNodes.push({
            id: `${gId}__${nodeId}`,
            graphId: gId,
            nodeId,
            x: Number.isFinite(Number(n.x)) ? Number(n.x) : 120,
            y: Number.isFinite(Number(n.y)) ? Number(n.y) : 120,
            updatedAt: nodeUpdatedAt,
          });
        }
      });
    }

    const nodeIds = new Set(base.nodes.map((n) => n.id));
    const rawGraphNodes = Array.isArray(raw.graphNodes) ? raw.graphNodes : migratedGraphNodes;
    const gnSeen = new Set();

    rawGraphNodes.forEach((gn) => {
      if (!gn || !gn.graphId || !gn.nodeId) return;
      const gId = String(gn.graphId);
      const nId = String(gn.nodeId);
      if (!graphIds.has(gId) || !nodeIds.has(nId)) return;
      const gnId = `${gId}__${nId}`;
      if (gnSeen.has(gnId)) return;
      gnSeen.add(gnId);
      base.graphNodes.push({
        id: gnId,
        graphId: gId,
        nodeId: nId,
        x: Number.isFinite(Number(gn.x)) ? Number(gn.x) : 120,
        y: Number.isFinite(Number(gn.y)) ? Number(gn.y) : 120,
        updatedAt: Number.isFinite(Number(gn.updatedAt)) ? Number(gn.updatedAt) : now,
      });
    });

    const placedPairs = new Set(base.graphNodes.map((gn) => `${gn.graphId}::${gn.nodeId}`));
    base.edges = Array.isArray(raw.edges)
      ? raw.edges
          .filter(
            (e) =>
              e &&
              e.id &&
              graphIds.has(String(e.graphId)) &&
              placedPairs.has(`${String(e.graphId)}::${String(e.fromNodeId)}`) &&
              placedPairs.has(`${String(e.graphId)}::${String(e.toNodeId)}`)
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
            updatedAt: Number.isFinite(Number(e.updatedAt)) ? Number(e.updatedAt) : now,
          }))
      : [];

    const docIds = new Set(base.documents.map((d) => d.id));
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
    base.ui.updatedAt = Number.isFinite(Number(rawUi.updatedAt)) ? Number(rawUi.updatedAt) : 0;

    return base;
  }

  function hasAnyUserContent(state) {
    if (!state) return false;
    return (
      state.documents.length > 0 ||
      state.folders.length > 0 ||
      state.graphs.length > 0 ||
      state.nodes.length > 0 ||
      state.graphNodes.length > 0 ||
      state.edges.length > 0
    );
  }

  function serializeEntityForDiff(col, item) {
    switch (col) {
      case 'folders':
        return JSON.stringify({
          id: item.id,
          name: item.name || '未命名資料夾',
          parentId: item.parentId || null,
          updatedAt: item.updatedAt || 0,
        });
      case 'documents':
        return JSON.stringify({
          id: item.id,
          title: item.title || '',
          folderId: item.folderId || null,
          contentMarkdown: item.contentMarkdown || '',
          updatedAt: item.updatedAt || 0,
        });
      case 'graphs':
        return JSON.stringify({
          id: item.id,
          title: item.title || '未命名關聯圖',
          updatedAt: item.updatedAt || 0,
        });
      case 'nodes':
        return JSON.stringify({
          id: item.id,
          type: item.type === 'document' ? 'document' : 'independent',
          documentId: item.type === 'document' ? item.documentId || null : null,
          name: item.name || '新節點',
          note: item.note || '',
          color: item.color || '#3867d6',
          updatedAt: item.updatedAt || 0,
        });
      case 'graphNodes':
        return JSON.stringify({
          id: item.id,
          graphId: item.graphId,
          nodeId: item.nodeId,
          x: Number(item.x) || 0,
          y: Number(item.y) || 0,
          updatedAt: item.updatedAt || 0,
        });
      case 'edges':
        return JSON.stringify({
          id: item.id,
          graphId: item.graphId,
          fromNodeId: item.fromNodeId,
          toNodeId: item.toNodeId,
          label: item.label || '',
          direction: item.direction || 'none',
          color: item.color || '#667085',
          style: item.style || 'solid',
          updatedAt: item.updatedAt || 0,
        });
      default:
        return JSON.stringify(item);
    }
  }

  function cloneEntityData(col, item) {
    return JSON.parse(serializeEntityForDiff(col, item));
  }

  // ---------------- IndexedDB 核心封裝 ----------------

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB not supported'));
        return;
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_ENTITIES)) {
          const store = db.createObjectStore(STORE_ENTITIES, { keyPath: 'storeKey' });
          store.createIndex('byCollection', 'collection', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
          db.createObjectStore(STORE_BACKUPS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
    });
  }

  function idbGetAll(storeName) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function idbGet(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  function idbPutKv(key, value) {
    if (useLocalStorageFallback || !dbInstance) {
      try {
        if (key === KV_SYNC_META_KEY) {
          global.localStorage.setItem(FALLBACK_SYNC_KEY, JSON.stringify(value));
        } else if (key === KV_APP_META_KEY) {
          global.localStorage.setItem(FALLBACK_APP_META_KEY, JSON.stringify(value));
        }
      } catch (_) {}
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function rebuildPersistedMapFromState(state) {
    persistedEntityMap = createCollectionMap();
    COLLECTIONS.forEach((col) => {
      (state[col] || []).forEach((item) => {
        persistedEntityMap[col].set(item.id, serializeEntityForDiff(col, item));
      });
    });
  }

  async function writeFullWorkspaceToDb(state, extraKvWrites) {
    if (extraKvWrites && extraKvWrites.syncMeta) {
      syncMeta = extraKvWrites.syncMeta;
    }
    if (extraKvWrites && extraKvWrites.appMeta) {
      appMeta = extraKvWrites.appMeta;
    }

    if (useLocalStorageFallback || !dbInstance) {
      try {
        global.localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(state));
        if (extraKvWrites && extraKvWrites.syncMeta) {
          global.localStorage.setItem(FALLBACK_SYNC_KEY, JSON.stringify(extraKvWrites.syncMeta));
        }
        if (extraKvWrites && extraKvWrites.appMeta) {
          global.localStorage.setItem(FALLBACK_APP_META_KEY, JSON.stringify(extraKvWrites.appMeta));
        }
      } catch (_) {}
      rebuildPersistedMapFromState(state);
      return;
    }

    await new Promise((resolve, reject) => {
      const tx = dbInstance.transaction([STORE_ENTITIES, STORE_KV], 'readwrite');
      const entStore = tx.objectStore(STORE_ENTITIES);
      const kvStore = tx.objectStore(STORE_KV);

      entStore.clear();
      COLLECTIONS.forEach((col) => {
        (state[col] || []).forEach((item) => {
          entStore.put({
            storeKey: `${col}:${item.id}`,
            collection: col,
            id: item.id,
            data: cloneEntityData(col, item),
          });
        });
      });

      kvStore.put({ key: KV_UI_KEY, value: { ...state.ui } });
      if (extraKvWrites && extraKvWrites.syncMeta) {
        kvStore.put({ key: KV_SYNC_META_KEY, value: extraKvWrites.syncMeta });
      }
      if (extraKvWrites && extraKvWrites.appMeta) {
        kvStore.put({ key: KV_APP_META_KEY, value: extraKvWrites.appMeta });
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    rebuildPersistedMapFromState(state);
  }

  async function persistIncrementalChanges(options) {
    const state = PCW.state;
    if (!state) return false;

    const puts = [];
    const deletes = [];
    let tombstoneChanged = false;
    const now = nextTimestamp();

    COLLECTIONS.forEach((col) => {
      const prevMap = persistedEntityMap[col];
      const currentSeen = new Set();

      (state[col] || []).forEach((item) => {
        currentSeen.add(item.id);
        const serialized = serializeEntityForDiff(col, item);
        if (prevMap.get(item.id) !== serialized) {
          puts.push({
            col,
            id: item.id,
            serialized,
            record: {
              storeKey: `${col}:${item.id}`,
              collection: col,
              id: item.id,
              data: JSON.parse(serialized),
            },
          });
        }
        // 若該 ID 先前有刪除墓碑但又重新出現，清除墓碑
        if (syncMeta.tombstones[col] && syncMeta.tombstones[col][item.id]) {
          delete syncMeta.tombstones[col][item.id];
          tombstoneChanged = true;
        }
      });

      prevMap.forEach((_, oldId) => {
        if (!currentSeen.has(oldId)) {
          deletes.push({ col, id: oldId, storeKey: `${col}:${oldId}` });
          // 僅當已連結雲端或 baseSnapshot 曾同步過該筆資料時，記錄刪除墓碑供離線佇列刪除
          if (
            syncMeta.provider ||
            (syncMeta.baseSnapshot && syncMeta.baseSnapshot[col] && syncMeta.baseSnapshot[col][oldId])
          ) {
            if (!syncMeta.tombstones[col]) syncMeta.tombstones[col] = {};
            syncMeta.tombstones[col][oldId] = now;
            tombstoneChanged = true;
          }
        }
      });
    });

    if (useLocalStorageFallback || !dbInstance) {
      global.localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(state));
      if (tombstoneChanged) {
        global.localStorage.setItem(FALLBACK_SYNC_KEY, JSON.stringify(syncMeta));
      }
      puts.forEach((p) => persistedEntityMap[p.col].set(p.id, p.serialized));
      deletes.forEach((d) => persistedEntityMap[d.col].delete(d.id));
      notifyOtherTabs();
      return puts.length > 0 || deletes.length > 0 || tombstoneChanged;
    }

    await new Promise((resolve, reject) => {
      const tx = dbInstance.transaction([STORE_ENTITIES, STORE_KV], 'readwrite');
      const entStore = tx.objectStore(STORE_ENTITIES);
      const kvStore = tx.objectStore(STORE_KV);

      puts.forEach((p) => entStore.put(p.record));
      deletes.forEach((d) => entStore.delete(d.storeKey));
      kvStore.put({ key: KV_UI_KEY, value: { ...state.ui } });
      if (tombstoneChanged) {
        kvStore.put({ key: KV_SYNC_META_KEY, value: syncMeta });
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    puts.forEach((p) => persistedEntityMap[p.col].set(p.id, p.serialized));
    deletes.forEach((d) => persistedEntityMap[d.col].delete(d.id));

    if (puts.length > 0 || deletes.length > 0 || !(options && options.silent)) {
      notifyOtherTabs();
    }
    return puts.length > 0 || deletes.length > 0 || tombstoneChanged;
  }

  // ---------------- 舊版 localStorage 自動升級與合併 ----------------

  function remapStateIdsForMerge(incomingState) {
    const folderMap = new Map();
    const docMap = new Map();
    const graphMap = new Map();
    const nodeMap = new Map();

    incomingState.folders.forEach((f) => folderMap.set(f.id, uid('folder')));
    incomingState.documents.forEach((d) => docMap.set(d.id, uid('doc')));
    incomingState.graphs.forEach((g) => graphMap.set(g.id, uid('graph')));
    incomingState.nodes.forEach((n) => nodeMap.set(n.id, uid('node')));

    const remapped = createEmptyState();
    remapped.folders = incomingState.folders.map((f) => ({
      ...f,
      id: folderMap.get(f.id),
      parentId: f.parentId ? folderMap.get(f.parentId) || null : null,
    }));
    remapped.documents = incomingState.documents.map((d) => ({
      ...d,
      id: docMap.get(d.id),
      folderId: d.folderId ? folderMap.get(d.folderId) || null : null,
    }));
    remapped.graphs = incomingState.graphs.map((g) => ({
      ...g,
      id: graphMap.get(g.id),
    }));
    remapped.nodes = incomingState.nodes.map((n) => ({
      ...n,
      id: nodeMap.get(n.id),
      documentId: n.type === 'document' && n.documentId ? docMap.get(n.documentId) || null : null,
    }));
    remapped.graphNodes = incomingState.graphNodes
      .map((gn) => {
        const gId = graphMap.get(gn.graphId);
        const nId = nodeMap.get(gn.nodeId);
        if (!gId || !nId) return null;
        return { ...gn, id: `${gId}__${nId}`, graphId: gId, nodeId: nId };
      })
      .filter(Boolean);
    remapped.edges = incomingState.edges
      .map((e) => {
        const gId = graphMap.get(e.graphId);
        const fId = nodeMap.get(e.fromNodeId);
        const tId = nodeMap.get(e.toNodeId);
        if (!gId || !fId || !tId) return null;
        return { ...e, id: uid('edge'), graphId: gId, fromNodeId: fId, toNodeId: tId };
      })
      .filter(Boolean);
    return remapped;
  }

  function mergeTwoStatesById(primary, secondary) {
    const out = createEmptyState();
    COLLECTIONS.forEach((col) => {
      const map = new Map();
      (primary[col] || []).forEach((item) => map.set(item.id, item));
      (secondary[col] || []).forEach((item) => {
        const existing = map.get(item.id);
        if (!existing || (item.updatedAt || 0) > (existing.updatedAt || 0)) {
          map.set(item.id, item);
        }
      });
      out[col] = Array.from(map.values());
    });
    out.ui = (secondary.ui?.updatedAt || 0) > (primary.ui?.updatedAt || 0) ? secondary.ui : primary.ui;
    return normalizeState(out);
  }

  function collectLegacyLocalStorageStates() {
    const userEntries = [];
    let guestState = null;

    try {
      for (let i = 0; i < global.localStorage.length; i += 1) {
        const key = global.localStorage.key(i);
        if (key && key.startsWith(LEGACY_USER_PREFIX)) {
          const raw = global.localStorage.getItem(key);
          if (raw) {
            const parsed = normalizeState(JSON.parse(raw));
            if (hasAnyUserContent(parsed)) {
              const maxTs = Math.max(
                0,
                ...parsed.documents.map((d) => d.updatedAt || 0),
                ...parsed.graphs.map((g) => g.updatedAt || 0),
                parsed.ui?.updatedAt || 0
              );
              userEntries.push({ key, state: parsed, maxTs });
            }
          }
        }
      }

      const guestRaw = global.localStorage.getItem(LEGACY_GUEST_KEY) || global.localStorage.getItem(LEGACY_V4_KEY);
      if (guestRaw) {
        const parsed = normalizeState(JSON.parse(guestRaw));
        if (hasAnyUserContent(parsed)) guestState = parsed;
      } else {
        const v3Raw = global.localStorage.getItem(LEGACY_V3_KEY);
        if (v3Raw) {
          const migrated = migrateLegacyPcw3(JSON.parse(v3Raw));
          if (hasAnyUserContent(migrated)) guestState = migrated;
        }
      }
    } catch (err) {
      console.error('掃描舊版 localStorage 資料時發生錯誤：', err);
    }

    userEntries.sort((a, b) => b.maxTs - a.maxTs);
    return { userEntries, guestState };
  }

  // ---------------- 本機滾動快照與 JSON 匯出入 ----------------

  async function createBackupSnapshot(reason, customState) {
    const targetState = normalizeState(customState || PCW.state);
    if (!hasAnyUserContent(targetState)) return null;
    if (useLocalStorageFallback || !dbInstance) return null;

    const snapshot = {
      id: uid('backup'),
      createdAt: Date.now(),
      reason: reason || '自動備份',
      summary: `${targetState.documents.length} 篇文件 · ${targetState.folders.length} 個資料夾 · ${targetState.graphs.length} 張關聯圖`,
      state: targetState,
    };

    try {
      const all = await idbGetAll(STORE_BACKUPS);
      all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      const toDelete = all.slice(Math.max(0, MAX_ROLLING_BACKUPS - 1));

      await new Promise((resolve, reject) => {
        const tx = dbInstance.transaction(STORE_BACKUPS, 'readwrite');
        const store = tx.objectStore(STORE_BACKUPS);
        store.put(snapshot);
        toDelete.forEach((old) => store.delete(old.id));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return snapshot;
    } catch (err) {
      console.error('建立本機備份快照失敗：', err);
      return null;
    }
  }

  async function listBackupSnapshots() {
    if (useLocalStorageFallback || !dbInstance) return [];
    try {
      const all = await idbGetAll(STORE_BACKUPS);
      return all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch (_) {
      return [];
    }
  }

  async function restoreBackupSnapshot(backupId) {
    if (useLocalStorageFallback || !dbInstance) return false;
    const snap = await idbGet(STORE_BACKUPS, backupId);
    if (!snap || !snap.state) return false;
    await createBackupSnapshot('還原快照前自動備份');
    await replaceOrMergeWorkspace(snap.state, 'replace');
    return true;
  }

  function buildExportPayload(stateToExport, sourceLabel) {
    const clean = normalizeState(stateToExport || PCW.state);
    return {
      format: 'pcw-backup-v5',
      exportedAt: Date.now(),
      exportedAtFormatted: formatTime(Date.now()),
      source: sourceLabel || 'local-indexeddb',
      counts: {
        folders: clean.folders.length,
        documents: clean.documents.length,
        graphs: clean.graphs.length,
        nodes: clean.nodes.length,
        edges: clean.edges.length,
      },
      data: clean,
    };
  }

  function triggerJsonDownload(payloadObj, filenamePrefix) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
    const filename = `${filenamePrefix || 'pcw-backup'}-${stamp}.json`;
    const blob = new Blob([JSON.stringify(payloadObj, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return filename;
  }

  function exportJsonBackup(filenamePrefix, customState, sourceLabel) {
    const payload = buildExportPayload(customState || PCW.state, sourceLabel);
    return triggerJsonDownload(payload, filenamePrefix || 'pcw-backup');
  }

  async function replaceOrMergeWorkspace(incomingRaw, mode) {
    if (mode !== 'merge-remap') {
      preserveExplicitGraphViewsFromRaw(incomingRaw);
    }
    const incoming = normalizeState(incomingRaw && incomingRaw.data ? incomingRaw.data : incomingRaw);
    const now = nextTimestamp();

    if (mode === 'replace') {
      // 若已連結雲端，將被替換消失的舊項目記入墓碑
      if (syncMeta.provider) {
        COLLECTIONS.forEach((col) => {
          const newIds = new Set((incoming[col] || []).map((x) => x.id));
          (PCW.state[col] || []).forEach((oldItem) => {
            if (!newIds.has(oldItem.id)) {
              syncMeta.tombstones[col][oldItem.id] = now;
            }
          });
        });
      }
      PCW.state = incoming;
    } else if (mode === 'merge-remap') {
      const remapped = remapStateIdsForMerge(incoming);
      const combined = createEmptyState();
      COLLECTIONS.forEach((col) => {
        combined[col] = (PCW.state[col] || []).concat(remapped[col] || []);
      });
      combined.ui = PCW.state.ui;
      PCW.state = normalizeState(combined);
    } else {
      // 'merge' (同 ID 取較新 updatedAt，不同 ID 並集保留)
      PCW.state = mergeTwoStatesById(PCW.state, incoming);
    }

    await writeFullWorkspaceToDb(PCW.state, { syncMeta });
    notifyOtherTabs();
    if (PCW.sync && PCW.sync.notifyLocalChange) {
      PCW.sync.notifyLocalChange({ immediate: true, reason: 'importOrRestore' });
    }
    return PCW.state;
  }

  function hasAnyPriorLocalStorageFootprint() {
    try {
      const ls = global.localStorage;
      if (!ls) return false;
      const directKeys = [
        FALLBACK_LS_KEY,
        FALLBACK_SYNC_KEY,
        FALLBACK_APP_META_KEY,
        GRAPH_VIEW_KEY,
        LEGACY_GUEST_KEY,
        LEGACY_V4_KEY,
        LEGACY_V3_KEY,
        LEGACY_GUEST_MIGRATED_KEY,
        GDRIVE_CLIENT_ID_KEY,
      ];
      for (let i = 0; i < directKeys.length; i += 1) {
        if (ls.getItem(directKeys[i]) !== null) {
          return true;
        }
      }
      for (let i = 0; i < ls.length; i += 1) {
        const key = ls.key(i);
        if (key && (key.startsWith(LEGACY_USER_PREFIX) || key.startsWith('firebase:'))) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  // ---------------- 多分頁同步與初始化 ----------------

  async function loadWorkspaceFromIdb() {
    const [entities, uiRow, syncRow, appRow, backups] = await Promise.all([
      idbGetAll(STORE_ENTITIES),
      idbGet(STORE_KV, KV_UI_KEY),
      idbGet(STORE_KV, KV_SYNC_META_KEY),
      idbGet(STORE_KV, KV_APP_META_KEY),
      idbGetAll(STORE_BACKUPS),
    ]);

    const raw = createEmptyState();
    entities.forEach((rec) => {
      if (rec && COLLECTIONS.includes(rec.collection) && rec.data) {
        raw[rec.collection].push(rec.data);
      }
    });
    if (uiRow && uiRow.value) {
      raw.ui = { ...raw.ui, ...uiRow.value };
    }

    if (syncRow && syncRow.value) {
      syncMeta = { ...createDefaultSyncMeta(), ...syncRow.value };
      syncMeta.fileRefs = { ...createDefaultSyncMeta().fileRefs, ...(syncRow.value.fileRefs || {}) };
      syncMeta.baseSnapshot = { ...createDefaultSyncMeta().baseSnapshot, ...(syncRow.value.baseSnapshot || {}) };
      syncMeta.tombstones = { ...createDefaultSyncMeta().tombstones, ...(syncRow.value.tombstones || {}) };
    }

    if (appRow && appRow.value) {
      appMeta = { ...appMeta, ...appRow.value };
    }

    const state = normalizeState(raw);
    rebuildPersistedMapFromState(state);
    const hasExistingIdbRecords =
      entities.length > 0 ||
      Boolean(uiRow) ||
      Boolean(syncRow) ||
      Boolean(appRow) ||
      (Array.isArray(backups) && backups.length > 0);
    return { state, hasExistingIdbRecords };
  }

  function notifyOtherTabs() {
    if (!broadcastChannel) return;
    try {
      broadcastChannel.postMessage({ type: 'workspace-updated', sender: tabId, at: Date.now() });
    } catch (_) {}
  }

  function setupBroadcastChannel() {
    if (typeof global.BroadcastChannel !== 'function') return;
    try {
      broadcastChannel = new global.BroadcastChannel('pcw_workspace_v5');
      broadcastChannel.addEventListener('message', async (event) => {
        const msg = event.data;
        if (!msg || msg.sender === tabId || msg.type !== 'workspace-updated') return;
        if (useLocalStorageFallback || !dbInstance) return;
        try {
          const { state } = await loadWorkspaceFromIdb();
          PCW.state = state;
          if (PCW.writing && PCW.writing.refresh) {
            PCW.writing.refresh({ preserveActiveEditor: true });
          }
          if (PCW.graph && PCW.graph.refresh) {
            PCW.graph.refresh();
          }
        } catch (_) {}
      });
    } catch (_) {}
  }

  async function initStorage() {
    try {
      dbInstance = await openDatabase();
      const { state, hasExistingIdbRecords } = await loadWorkspaceFromIdb();

      if (!hasExistingIdbRecords) {
        const hadPriorLsFootprint = hasAnyPriorLocalStorageFootprint();
        // 首次啟動新版 IndexedDB：自動檢查並無痛搬遷舊版 localStorage 資料
        const { userEntries, guestState } = collectLegacyLocalStorageStates();
        let migratedState = createEmptyState();

        if (userEntries.length > 0) {
          migratedState = userEntries[0].state;
          preserveExplicitGraphViewsFromRaw(migratedState);
          await createBackupSnapshot('舊版帳號本機快取自動備份', migratedState);
          for (let i = 1; i < userEntries.length; i += 1) {
            preserveExplicitGraphViewsFromRaw(userEntries[i].state);
            await createBackupSnapshot(`舊版其他帳號本機快取備份 (${i + 1})`, userEntries[i].state);
            migratedState = mergeTwoStatesById(migratedState, userEntries[i].state);
          }
          if (guestState) {
            preserveExplicitGraphViewsFromRaw(guestState);
            await createBackupSnapshot('舊版訪客本機資料備份', guestState);
            const migratedFor = global.localStorage.getItem(LEGACY_GUEST_MIGRATED_KEY);
            if (!migratedFor) {
              const remappedGuest = remapStateIdsForMerge(guestState);
              migratedState = mergeTwoStatesById(migratedState, remappedGuest);
            }
          }
          appMeta.hadLegacyData = true;
        } else if (guestState) {
          migratedState = guestState;
          preserveExplicitGraphViewsFromRaw(guestState);
          await createBackupSnapshot('舊版訪客本機資料自動備份', guestState);
          appMeta.hadLegacyData = true;
        }

        // 若曾設定 Firebase config，提示舊使用者可執行一次性雲端匯入或匯出確認
        if (global.PCW_FIREBASE_CONFIG && global.PCW_FIREBASE_CONFIG.projectId) {
          const hadFirebaseAuthKey = Object.keys(global.localStorage || {}).some(
            (k) => k.startsWith('firebase:') || k.startsWith(LEGACY_USER_PREFIX)
          );
          if (hadFirebaseAuthKey) {
            appMeta.hadLegacyData = true;
          }
        }

        // 僅在確認為完全無任何舊版／既有本機紀錄的真正新環境時，才自動注入歡迎資料與範例關聯圖
        const isBrandNewEnvironment =
          !hadPriorLsFootprint && !appMeta.hadLegacyData && !hasAnyUserContent(migratedState);

        if (isBrandNewEnvironment && PCW.welcome && typeof PCW.welcome.createWelcomeWorkspace === 'function') {
          migratedState = PCW.welcome.createWelcomeWorkspace();
          appMeta.welcomeSeededAt = Date.now();
          appMeta.welcomeBaseline = PCW.welcome.buildWelcomeBaseline(migratedState);
        }

        appMeta.migratedFromLocalStorageAt = Date.now();
        PCW.state = normalizeState(migratedState);
        await writeFullWorkspaceToDb(PCW.state, { syncMeta, appMeta });
      } else {
        PCW.state = state;
      }

      setupBroadcastChannel();
      return PCW.state;
    } catch (err) {
      console.warn('IndexedDB 無法使用，自動降級為 localStorage 備援模式：', err);
      useLocalStorageFallback = true;
      try {
        const hadPriorLsFootprint = hasAnyPriorLocalStorageFootprint();
        const raw = global.localStorage.getItem(FALLBACK_LS_KEY);
        const syncRaw = global.localStorage.getItem(FALLBACK_SYNC_KEY);
        const appRaw = global.localStorage.getItem(FALLBACK_APP_META_KEY);
        if (syncRaw) {
          syncMeta = { ...createDefaultSyncMeta(), ...JSON.parse(syncRaw) };
        }
        if (appRaw) {
          appMeta = { ...appMeta, ...JSON.parse(appRaw) };
        }
        if (raw) {
          PCW.state = normalizeState(JSON.parse(raw));
        } else {
          const { userEntries, guestState } = collectLegacyLocalStorageStates();
          if (userEntries[0]?.state || guestState) {
            PCW.state = userEntries[0]?.state || guestState;
            preserveExplicitGraphViewsFromRaw(PCW.state);
          } else if (!hadPriorLsFootprint && PCW.welcome && typeof PCW.welcome.createWelcomeWorkspace === 'function') {
            PCW.state = PCW.welcome.createWelcomeWorkspace();
            appMeta.welcomeSeededAt = Date.now();
            appMeta.welcomeBaseline = PCW.welcome.buildWelcomeBaseline(PCW.state);
          } else {
            PCW.state = createEmptyState();
          }
          global.localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(PCW.state));
          global.localStorage.setItem(FALLBACK_APP_META_KEY, JSON.stringify(appMeta));
        }
      } catch (_) {
        PCW.state = createEmptyState();
      }
      rebuildPersistedMapFromState(PCW.state);
      return PCW.state;
    }
  }

  // ---------------- 狀態顯示與即時儲存介面 ----------------

  function setStatus(text, isSaving, options) {
    const el = document.getElementById('saveStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-saving', Boolean(isSaving));
    const actionable = Boolean(options && typeof options.onClick === 'function');
    el.classList.toggle('is-actionable', actionable);
    el.classList.toggle('is-warning', Boolean(options && options.warning));
    el.classList.toggle('is-offline', Boolean(options && options.offline));
    if (actionable) {
      el.setAttribute('role', 'button');
      el.setAttribute('tabindex', '0');
      el.title = (options && options.title) || text;
      statusClickHandler = options.onClick;
    } else {
      el.removeAttribute('role');
      el.removeAttribute('tabindex');
      el.title = (options && options.title) || '';
      statusClickHandler = null;
    }
  }

  function bindStatusClickOnce() {
    const el = document.getElementById('saveStatus');
    if (!el || el.dataset.boundClick) return;
    el.dataset.boundClick = '1';
    el.addEventListener('click', () => {
      if (statusClickHandler) statusClickHandler();
    });
    el.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && statusClickHandler) {
        e.preventDefault();
        statusClickHandler();
      }
    });
  }

  function getDefaultSavedStatusText() {
    if (!global.navigator.onLine) {
      return syncMeta.provider ? '離線（已存本機，待同步）' : '離線（已存本機）';
    }
    return syncMeta.provider ? '已存本機' : '已儲存（本機）';
  }

  async function saveStateNow(options) {
    bindStatusClickOnce();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      await persistIncrementalChanges(options);
      if (PCW.writing && PCW.writing.onSaveSucceeded) {
        PCW.writing.onSaveSucceeded();
      }
      if (PCW.sync && PCW.sync.isLinked && PCW.sync.isLinked()) {
        PCW.sync.notifyLocalChange({ immediate: Boolean(options && options.immediate), reason: options?.reason });
      } else {
        setStatus(getDefaultSavedStatusText(), false, { offline: !global.navigator.onLine });
      }
    } catch (err) {
      console.error('儲存本機 IndexedDB 資料失敗：', err);
      setStatus('儲存失敗（本機空間不足或受限）', false, { warning: true });
    }
  }

  async function saveStateSilent() {
    try {
      await persistIncrementalChanges({ silent: true });
      if (PCW.sync && PCW.sync.isLinked && PCW.sync.isLinked()) {
        PCW.sync.notifyLocalChange({ immediate: false, silent: true, reason: 'ui' });
      }
    } catch (err) {
      console.error('靜默儲存本機資料失敗：', err);
    }
  }

  function scheduleSave(delayMs, options) {
    bindStatusClickOnce();
    setStatus('儲存中…', true);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveStateNow(options);
    }, typeof delayMs === 'number' ? delayMs : 250);
  }

  async function flushPendingLocalSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    await persistIncrementalChanges({ silent: true });
  }

  async function saveSyncMeta(nextMeta) {
    syncMeta = nextMeta;
    await idbPutKv(KV_SYNC_META_KEY, syncMeta);
  }

  async function resetSyncMeta(alsoClearWorkspace) {
    syncMeta = createDefaultSyncMeta();
    if (alsoClearWorkspace) {
      PCW.state = createEmptyState();
      await writeFullWorkspaceToDb(PCW.state, { syncMeta });
    } else {
      await idbPutKv(KV_SYNC_META_KEY, syncMeta);
    }
  }

  async function saveAppMeta(patch) {
    appMeta = { ...appMeta, ...patch };
    await idbPutKv(KV_APP_META_KEY, appMeta);
  }

  function isUntouchedWelcomeState(targetState) {
    if (!appMeta || !appMeta.welcomeBaseline) return false;
    if (!PCW.welcome || typeof PCW.welcome.isUntouchedWelcomeWorkspace !== 'function') return false;
    return PCW.welcome.isUntouchedWelcomeWorkspace(targetState || PCW.state, appMeta.welcomeBaseline);
  }

  async function appendWelcomeSampleWorkspace() {
    if (!PCW.welcome || typeof PCW.welcome.createWelcomeWorkspace !== 'function') {
      return null;
    }
    if (hasAnyUserContent(PCW.state)) {
      await createBackupSnapshot('重新載入教學範例前自動備份');
    }

    const sample = PCW.welcome.createWelcomeWorkspace({ existingState: PCW.state });
    const combined = createEmptyState();
    COLLECTIONS.forEach((col) => {
      combined[col] = (PCW.state[col] || []).concat(sample[col] || []);
    });

    const sampleFolderIds = new Set((sample.folders || []).map((f) => f.id));
    const prevCollapsed = Array.isArray(PCW.state.ui?.collapsedFolderIds)
      ? PCW.state.ui.collapsedFolderIds.filter((id) => !sampleFolderIds.has(id))
      : [];

    combined.ui = {
      activeView: 'write',
      activeDocId: sample.ui.activeDocId || PCW.state.ui?.activeDocId || null,
      activeGraphId: sample.ui.activeGraphId || PCW.state.ui?.activeGraphId || null,
      collapsedFolderIds: prevCollapsed,
      updatedAt: nextTimestamp(),
    };

    PCW.state = normalizeState(combined);
    await saveStateNow({ immediate: true, reason: 'reloadWelcome' });
    return sample;
  }

  // 初始化預設記憶體空狀態，實際資料由 app.js 呼叫 await PCW.initStorage() 載入
  PCW.state = createEmptyState();
  PCW.COLLECTIONS = COLLECTIONS;
  PCW.MAX_DOC_CONTENT_BYTES = 20 * 1024 * 1024;
  PCW.initStorage = initStorage;
  PCW.uid = uid;
  PCW.nextTimestamp = nextTimestamp;
  PCW.escapeHtml = escapeHtml;
  PCW.stripHtml = stripHtml;
  PCW.htmlToMarkdown = htmlToMarkdown;
  PCW.hasSavedLocalGraphView = hasSavedLocalGraphView;
  PCW.saveLocalGraphView = saveLocalGraphView;
  PCW.getUtf8ByteLength = getUtf8ByteLength;
  PCW.formatTime = formatTime;
  PCW.createEmptyState = createEmptyState;
  PCW.normalizeState = normalizeState;
  PCW.hasAnyUserContent = hasAnyUserContent;
  PCW.serializeEntityForDiff = serializeEntityForDiff;
  PCW.writeCurrentToLocalStorage = () => persistIncrementalChanges({ silent: true });
  PCW.writeFullWorkspaceToDb = writeFullWorkspaceToDb;
  PCW.saveStateNow = saveStateNow;
  PCW.saveStateSilent = saveStateSilent;
  PCW.scheduleSave = scheduleSave;
  PCW.flushPendingLocalSave = flushPendingLocalSave;
  PCW.setStatus = setStatus;

  PCW.storage = {
    getSyncMeta: () => syncMeta,
    saveSyncMeta,
    resetSyncMeta,
    createDefaultSyncMeta,
    getAppMeta: () => appMeta,
    saveAppMeta,
    isUntouchedWelcomeState,
    appendWelcomeSampleWorkspace,
    createBackupSnapshot,
    listBackupSnapshots,
    restoreBackupSnapshot,
    exportJsonBackup,
    replaceOrMergeWorkspace,
  };
})(window);
