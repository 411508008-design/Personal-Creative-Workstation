(function (global) {
  'use strict';

  const PCW = (global.PCW = global.PCW || {});

  const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
  const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
  const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

  const CLIENT_ID_STORAGE_KEY = 'pcw_gdrive_client_id';
  const TOKEN_SESSION_KEY = 'pcw_gdrive_token_session';

  // 同步頻率與退避參數
  const DEBOUNCE_UPLOAD_MS = 3000;
  const DEBOUNCE_UI_MS = 6000;
  const POLL_ACTIVE_MS = 15000;
  const POLL_IDLE_MS = 45000;
  const USER_IDLE_THRESHOLD_MS = 180000;

  const COLLECTIONS = ['folders', 'documents', 'graphs', 'nodes', 'graphNodes', 'edges'];

  const els = {};
  let gisLoadPromise = null;
  let tokenClient = null;
  let tokenClientId = '';
  let accessToken = null;
  let tokenExpiresAt = 0;
  let authExpired = false;

  let syncTimer = null;
  let pollTimer = null;
  let syncPromise = null;
  let retryCount = 0;
  let lastUserActivityAt = Date.now();
  let lastRemoteCheckAt = 0;

  function cacheElements() {
    els.btnCloudSync = document.getElementById('btnCloudSync');
    els.userChip = document.getElementById('userChip');
    els.userAvatar = document.getElementById('userAvatar');
    els.userName = document.getElementById('userName');
    els.btnCloudMenu = document.getElementById('btnCloudMenu');
  }

  function isSupportedProtocol() {
    return Boolean(
      global.location && (global.location.protocol === 'http:' || global.location.protocol === 'https:')
    );
  }

  function getConfiguredClientId() {
    const fromFile =
      global.PCW_CLOUD_CONFIG && typeof global.PCW_CLOUD_CONFIG.googleClientId === 'string'
        ? global.PCW_CLOUD_CONFIG.googleClientId.trim()
        : '';
    if (fromFile) return fromFile;
    try {
      return (global.localStorage.getItem(CLIENT_ID_STORAGE_KEY) || '').trim();
    } catch (_) {
      return '';
    }
  }

  function saveCustomClientId(clientId) {
    try {
      if (clientId) {
        global.localStorage.setItem(CLIENT_ID_STORAGE_KEY, clientId.trim());
      } else {
        global.localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
      }
    } catch (_) {}
  }

  function getAppFolderName() {
    return (
      (global.PCW_CLOUD_CONFIG && global.PCW_CLOUD_CONFIG.appFolderName) || 'PCW_個人創作工作站'
    );
  }

  function isLinked() {
    const meta = PCW.storage.getSyncMeta();
    return Boolean(meta && meta.provider === 'gdrive');
  }

  function loadSessionToken() {
    try {
      const raw = global.sessionStorage.getItem(TOKEN_SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.accessToken && Number(parsed.expiresAt) > Date.now() + 60000) {
        accessToken = parsed.accessToken;
        tokenExpiresAt = Number(parsed.expiresAt);
      }
    } catch (_) {}
  }

  function saveSessionToken(token, expiresAt) {
    try {
      if (!token) {
        global.sessionStorage.removeItem(TOKEN_SESSION_KEY);
        return;
      }
      global.sessionStorage.setItem(TOKEN_SESSION_KEY, JSON.stringify({ accessToken: token, expiresAt }));
    } catch (_) {}
  }

  function hasValidToken() {
    return Boolean(accessToken && Date.now() < tokenExpiresAt - 60000);
  }

  function renderAuthUi(overrideMeta) {
    const meta = overrideMeta || PCW.storage.getSyncMeta();
    const linked = Boolean(meta && meta.provider === 'gdrive');
    if (els.btnCloudSync) {
      els.btnCloudSync.hidden = linked;
    }
    if (els.userChip) {
      els.userChip.hidden = !linked;
      if (linked) {
        const user = meta.linkedUser || {};
        els.userName.textContent = user.displayName || user.email || 'Google Drive 已連結';
        if (user.photoLink) {
          els.userAvatar.src = user.photoLink;
          els.userAvatar.hidden = false;
        } else {
          els.userAvatar.hidden = true;
          els.userAvatar.removeAttribute('src');
        }
      }
    }
    if (PCW.writing && PCW.writing.updateRevisionsButtonState) {
      PCW.writing.updateRevisionsButtonState();
    }
  }

  // ---------------- GIS OAuth 載入與權杖取得 ----------------

  function ensureGisLoaded() {
    if (global.google && global.google.accounts && global.google.accounts.oauth2) {
      return Promise.resolve();
    }
    if (gisLoadPromise) return gisLoadPromise;

    gisLoadPromise = new Promise((resolve, reject) => {
      if (!global.navigator.onLine) {
        gisLoadPromise = null;
        reject(new Error('OFFLINE'));
        return;
      }
      const script = document.createElement('script');
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (global.google && global.google.accounts && global.google.accounts.oauth2) {
          resolve();
        } else {
          gisLoadPromise = null;
          reject(new Error('GIS_UNAVAILABLE'));
        }
      };
      script.onerror = () => {
        gisLoadPromise = null;
        reject(new Error('GIS_LOAD_FAILED'));
      };
      document.head.appendChild(script);
    });

    return gisLoadPromise;
  }

  async function requestToken(options) {
    const interactive = Boolean(options && options.interactive);
    const forceConsent = Boolean(options && options.forceConsent);
    const clientId = getConfiguredClientId();
    if (!clientId) {
      throw new Error('MISSING_CLIENT_ID');
    }

    await ensureGisLoaded();

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = !interactive
        ? setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error('SILENT_AUTH_TIMEOUT'));
            }
          }, 8000)
        : null;

      if (!tokenClient || tokenClientId !== clientId) {
        tokenClientId = clientId;
        tokenClient = global.google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPE,
          callback: () => {},
        });
      }

      tokenClient.callback = (resp) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (resp && resp.access_token) {
          const expiresInSec = Number(resp.expires_in) || 3599;
          accessToken = resp.access_token;
          tokenExpiresAt = Date.now() + expiresInSec * 1000;
          authExpired = false;
          saveSessionToken(accessToken, tokenExpiresAt);
          resolve(accessToken);
        } else {
          reject(new Error((resp && (resp.error_subtype || resp.error)) || 'AUTH_FAILED'));
        }
      };

      tokenClient.error_callback = (err) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(new Error((err && err.type) || 'AUTH_POPUP_ERROR'));
      };

      const meta = PCW.storage.getSyncMeta();
      const reqConfig = {};
      if (!interactive) {
        reqConfig.prompt = 'none';
        if (meta.linkedUser && meta.linkedUser.email) {
          reqConfig.hint = meta.linkedUser.email;
        }
      } else if (forceConsent) {
        reqConfig.prompt = 'select_account';
      } else {
        reqConfig.prompt = '';
        if (meta.linkedUser && meta.linkedUser.email) {
          reqConfig.hint = meta.linkedUser.email;
        }
      }

      try {
        tokenClient.requestAccessToken(reqConfig);
      } catch (err) {
        if (!settled) {
          settled = true;
          if (timer) clearTimeout(timer);
          reject(err);
        }
      }
    });
  }

  function markAuthExpiredUi() {
    authExpired = true;
    accessToken = null;
    tokenExpiresAt = 0;
    saveSessionToken(null, 0);
    PCW.setStatus('授權已逾時 · 點此恢復同步', false, {
      warning: true,
      title: '點擊重新驗證 Google Drive 並同步待處理變更',
      onClick: () => {
        reconnectAndSyncInteractive();
      },
    });
  }

  async function ensureValidToken(interactive) {
    if (hasValidToken()) return accessToken;
    if (!global.navigator.onLine) {
      throw new Error('OFFLINE');
    }
    try {
      return await requestToken({ interactive: Boolean(interactive) });
    } catch (err) {
      if (!interactive && isLinked()) {
        markAuthExpiredUi();
      }
      throw err;
    }
  }

  // ---------------- Google Drive REST API 封裝 ----------------

  async function driveFetch(url, fetchOptions, allowRetry401) {
    const token = await ensureValidToken(false);
    const headers = new Headers((fetchOptions && fetchOptions.headers) || {});
    headers.set('Authorization', `Bearer ${token}`);

    const resp = await global.fetch(url, {
      ...fetchOptions,
      headers,
    });

    if (resp.status === 401 && allowRetry401 !== false) {
      accessToken = null;
      tokenExpiresAt = 0;
      saveSessionToken(null, 0);
      await ensureValidToken(false);
      return driveFetch(url, fetchOptions, false);
    }

    if (!resp.ok) {
      let detail = '';
      try {
        detail = await resp.text();
      } catch (_) {}
      const error = new Error(`Drive API HTTP ${resp.status}: ${detail.slice(0, 200)}`);
      error.status = resp.status;
      throw error;
    }

    if (resp.status === 204) return null;
    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return resp.json();
    }
    return resp.text();
  }

  async function fetchDriveUserProfile() {
    const data = await driveFetch(
      `${DRIVE_API_BASE}/about?fields=user(displayName,emailAddress,photoLink)`,
      { method: 'GET' }
    );
    const u = (data && data.user) || {};
    return {
      displayName: u.displayName || '',
      email: u.emailAddress || '',
      photoLink: u.photoLink || '',
    };
  }

  async function listDriveFiles(query, extraFields) {
    const files = [];
    let pageToken = '';
    const fields =
      extraFields || 'nextPageToken,files(id,name,parents,trashed,version,md5Checksum,modifiedTime,appProperties)';

    do {
      const params = new URLSearchParams({
        q: query,
        spaces: 'drive',
        pageSize: '200',
        fields,
      });
      if (pageToken) params.set('pageToken', pageToken);
      const data = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, { method: 'GET' });
      if (data && Array.isArray(data.files)) {
        files.push(...data.files);
      }
      pageToken = (data && data.nextPageToken) || '';
    } while (pageToken);

    return files;
  }

  async function createDriveFolder(name, parentId, pcwType) {
    const metadata = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: { pcwType, pcwApp: 'PCW' },
    };
    if (parentId) metadata.parents = [parentId];

    return driveFetch(`${DRIVE_API_BASE}/files?fields=id,name`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(metadata),
    });
  }

  async function uploadMultipartFile(options) {
    const { fileId, name, parentId, mimeType, contentStr, appProperties } = options;
    const boundary = `pcw_boundary_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const metadata = {
      name,
      mimeType: mimeType || 'application/json',
    };
    if (!fileId && parentId) {
      metadata.parents = [parentId];
    }
    if (appProperties) {
      metadata.appProperties = appProperties;
    }

    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType || 'application/json'}; charset=UTF-8\r\n\r\n` +
      `${contentStr}\r\n` +
      `--${boundary}--`;

    const fields = 'id,name,version,md5Checksum,modifiedTime,appProperties';
    const url = fileId
      ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=${fields}`
      : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${fields}`;

    return driveFetch(url, {
      method: fileId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
  }

  async function downloadJsonFile(fileId) {
    const raw = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
      { method: 'GET' }
    );
    if (raw && typeof raw === 'object') return raw;
    return JSON.parse(String(raw));
  }

  async function trashDriveFile(fileId) {
    if (!fileId) return;
    try {
      await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ trashed: true }),
      });
    } catch (err) {
      if (err && err.status === 404) return;
      throw err;
    }
  }

  async function ensureWorkspaceFolders(meta) {
    // 驗證既有 rootFolderId 是否仍有效且未進垃圾桶
    let rootId = meta.rootFolderId;
    if (rootId) {
      try {
        const info = await driveFetch(
          `${DRIVE_API_BASE}/files/${encodeURIComponent(rootId)}?fields=id,trashed`,
          { method: 'GET' }
        );
        if (!info || info.trashed) rootId = null;
      } catch (_) {
        rootId = null;
      }
    }

    if (!rootId) {
      const foundRoots = await listDriveFiles(
        "mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='pcwType' and value='root' }",
        'nextPageToken,files(id,name)'
      );
      if (foundRoots.length > 0) {
        rootId = foundRoots[0].id;
      } else {
        const createdRoot = await createDriveFolder(getAppFolderName(), null, 'root');
        rootId = createdRoot.id;
        // 首次建夾時寫入說明檔
        await uploadMultipartFile({
          fileId: null,
          name: 'README_PCW同步資料夾說明.txt',
          parentId: rootId,
          mimeType: 'text/plain',
          contentStr:
            '此資料夾由 PCW（個人創作工作站）自動建立與管理，用於跨裝置增量同步。\n' +
            '請勿直接在雲端硬碟網頁上手動修改內部 JSON 檔案，以免破壞關聯圖與文件索引結構。\n' +
            '您可隨時將此資料夾整包下載備份。',
          appProperties: { pcwType: 'readme', pcwApp: 'PCW' },
        });
      }
    }

    const subFolders = await listDriveFiles(
      `'${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      'nextPageToken,files(id,name,appProperties)'
    );

    let docsDir = subFolders.find((f) => f.appProperties?.pcwType === 'docs_dir' || f.name === 'documents');
    if (!docsDir) {
      docsDir = await createDriveFolder('documents', rootId, 'docs_dir');
    }

    let graphsDir = subFolders.find((f) => f.appProperties?.pcwType === 'graphs_dir' || f.name === 'graphs');
    if (!graphsDir) {
      graphsDir = await createDriveFolder('graphs', rootId, 'graphs_dir');
    }

    meta.rootFolderId = rootId;
    meta.docsFolderId = docsDir.id;
    meta.graphsFolderId = graphsDir.id;
  }

  // ---------------- 遠端完整讀取與三方對帳合併核心 ----------------

  async function scanAllRemotePcwFiles(meta) {
    const allFiles = await listDriveFiles(
      "trashed = false and appProperties has { key='pcwApp' and value='PCW' }"
    );
    const catalog = {
      metaFile: null,
      sharedNodesFile: null,
      docFiles: new Map(),
      graphFiles: new Map(),
    };

    allFiles.forEach((file) => {
      const props = file.appProperties || {};
      if (props.pcwType === 'meta') {
        if (!catalog.metaFile || file.modifiedTime > catalog.metaFile.modifiedTime) {
          catalog.metaFile = file;
        }
      } else if (props.pcwType === 'shared_nodes') {
        if (!catalog.sharedNodesFile || file.modifiedTime > catalog.sharedNodesFile.modifiedTime) {
          catalog.sharedNodesFile = file;
        }
      } else if (props.pcwType === 'doc' && props.pcwId) {
        catalog.docFiles.set(props.pcwId, file);
      } else if (props.pcwType === 'graph' && props.pcwId) {
        catalog.graphFiles.set(props.pcwId, file);
      }
    });

    // 相容以檔名判定（若未命中 appProperties）
    if (!catalog.metaFile && meta.rootFolderId) {
      const rootChildren = await listDriveFiles(`'${meta.rootFolderId}' in parents and trashed = false`);
      rootChildren.forEach((f) => {
        if (f.name === 'workspace-meta.json' && !catalog.metaFile) catalog.metaFile = f;
        if (f.name === 'shared-nodes.json' && !catalog.sharedNodesFile) catalog.sharedNodesFile = f;
      });
    }

    return catalog;
  }

  function toFileRef(file) {
    if (!file) return null;
    return {
      id: file.id,
      version: String(file.version || ''),
      md5: String(file.md5Checksum || ''),
    };
  }

  function isSameFileVersion(ref, file) {
    if (!ref || !file) return false;
    if (ref.id !== file.id) return false;
    if (ref.md5 && file.md5Checksum) return ref.md5 === file.md5Checksum;
    if (ref.version && file.version) return ref.version === String(file.version);
    return false;
  }

  async function fetchFullRemoteState(catalog) {
    const remote = PCW.createEmptyState();
    const refs = {
      meta: toFileRef(catalog.metaFile),
      sharedNodes: toFileRef(catalog.sharedNodesFile),
      docs: {},
      graphs: {},
    };

    if (catalog.metaFile) {
      try {
        const metaJson = await downloadJsonFile(catalog.metaFile.id);
        if (Array.isArray(metaJson.folders)) remote.folders = metaJson.folders;
        if (metaJson.ui && typeof metaJson.ui === 'object') remote.ui = { ...remote.ui, ...metaJson.ui };
      } catch (err) {
        console.warn('讀取遠端 workspace-meta.json 失敗：', err);
      }
    }

    if (catalog.sharedNodesFile) {
      try {
        const nodesJson = await downloadJsonFile(catalog.sharedNodesFile.id);
        if (Array.isArray(nodesJson.nodes)) remote.nodes = nodesJson.nodes;
      } catch (err) {
        console.warn('讀取遠端 shared-nodes.json 失敗：', err);
      }
    }

    const docEntries = Array.from(catalog.docFiles.entries());
    for (let i = 0; i < docEntries.length; i += 6) {
      const batch = docEntries.slice(i, i + 6);
      await Promise.all(
        batch.map(async ([docId, file]) => {
          try {
            const docJson = await downloadJsonFile(file.id);
            if (docJson && docJson.id) {
              remote.documents.push(docJson);
              refs.docs[docId] = toFileRef(file);
            }
          } catch (err) {
            console.warn(`讀取遠端文件 ${docId} 失敗：`, err);
          }
        })
      );
    }

    const graphEntries = Array.from(catalog.graphFiles.entries());
    for (let i = 0; i < graphEntries.length; i += 6) {
      const batch = graphEntries.slice(i, i + 6);
      await Promise.all(
        batch.map(async ([graphId, file]) => {
          try {
            const gJson = await downloadJsonFile(file.id);
            if (gJson && gJson.graph && gJson.graph.id) {
              remote.graphs.push(gJson.graph);
              if (Array.isArray(gJson.graphNodes)) remote.graphNodes.push(...gJson.graphNodes);
              if (Array.isArray(gJson.edges)) remote.edges.push(...gJson.edges);
              refs.graphs[graphId] = toFileRef(file);
            }
          } catch (err) {
            console.warn(`讀取遠端關聯圖 ${graphId} 失敗：`, err);
          }
        })
      );
    }

    return { state: PCW.normalizeState(remote), refs };
  }

  function buildBaseSnapshotFromState(state) {
    const snap = {
      folders: {},
      documents: {},
      graphs: {},
      nodes: {},
      graphNodes: {},
      edges: {},
      ui: JSON.stringify({
        activeView: state.ui?.activeView || 'write',
        activeDocId: state.ui?.activeDocId || null,
        activeGraphId: state.ui?.activeGraphId || null,
        collapsedFolderIds: state.ui?.collapsedFolderIds || [],
        updatedAt: state.ui?.updatedAt || 0,
      }),
    };
    COLLECTIONS.forEach((col) => {
      (state[col] || []).forEach((item) => {
        snap[col][item.id] = PCW.serializeEntityForDiff(col, item);
      });
    });
    return snap;
  }

  function mergeEntityFields(col, baseObj, localObj, remoteObj) {
    const localNewer = (localObj.updatedAt || 0) >= (remoteObj.updatedAt || 0);
    const primary = localNewer ? { ...localObj } : { ...remoteObj };
    const secondary = localNewer ? remoteObj : localObj;

    if (!baseObj) {
      if (col === 'nodes' && localObj.note && remoteObj.note && localObj.note !== remoteObj.note) {
        const combinedNote = `${primary.note}\n\n--- [另一裝置離線修改] ---\n${secondary.note}`;
        primary.note = combinedNote.slice(0, 5000);
      }
      primary.updatedAt = Math.max(localObj.updatedAt || 0, remoteObj.updatedAt || 0);
      return primary;
    }

    const fieldsByCol = {
      folders: ['name', 'parentId'],
      graphs: ['title'],
      nodes: ['type', 'documentId', 'name', 'note', 'color'],
      graphNodes: ['x', 'y'],
      edges: ['fromNodeId', 'toNodeId', 'label', 'direction', 'color', 'style'],
    };

    const fields = fieldsByCol[col] || [];
    const merged = { ...primary };

    fields.forEach((f) => {
      const localChanged = localObj[f] !== baseObj[f];
      const remoteChanged = remoteObj[f] !== baseObj[f];
      if (localChanged && !remoteChanged) {
        merged[f] = localObj[f];
      } else if (!localChanged && remoteChanged) {
        merged[f] = remoteObj[f];
      } else if (localChanged && remoteChanged && localObj[f] !== remoteObj[f]) {
        if (col === 'nodes' && f === 'note' && localObj.note && remoteObj.note) {
          const combined = `${primary.note}\n\n--- [另一裝置離線修改] ---\n${secondary.note}`;
          merged.note = combined.slice(0, 5000);
        } else {
          merged[f] = primary[f];
        }
      }
    });

    merged.updatedAt = PCW.nextTimestamp(Math.max(localObj.updatedAt || 0, remoteObj.updatedAt || 0));
    return merged;
  }

  function reconcileThreeWay(baseSnap, tombstones, localState, remoteState) {
    const merged = PCW.createEmptyState();
    const conflictCopies = [];
    const remoteFilesToDelete = { docs: new Set(), graphs: new Set() };
    let hasAnyConflictOrRemoteDiff = false;

    // 1. 先處理一般結構化集合：folders, graphs, nodes, graphNodes, edges
    ['folders', 'graphs', 'nodes', 'graphNodes', 'edges'].forEach((col) => {
      const baseMap = baseSnap[col] || {};
      const tombMap = tombstones[col] || {};
      const localMap = new Map((localState[col] || []).map((x) => [x.id, x]));
      const remoteMap = new Map((remoteState[col] || []).map((x) => [x.id, x]));
      const allIds = new Set([...Object.keys(baseMap), ...localMap.keys(), ...remoteMap.keys()]);

      allIds.forEach((id) => {
        const baseStr = baseMap[id] || null;
        const baseObj = baseStr ? JSON.parse(baseStr) : null;
        const localObj = localMap.get(id) || null;
        const remoteObj = remoteMap.get(id) || null;
        const localStr = localObj ? PCW.serializeEntityForDiff(col, localObj) : null;
        const remoteStr = remoteObj ? PCW.serializeEntityForDiff(col, remoteObj) : null;

        const localChanged = localStr !== baseStr;
        const remoteChanged = remoteStr !== baseStr;

        if (localObj && remoteObj) {
          if (!localChanged && !remoteChanged) {
            merged[col].push(localObj);
          } else if (localChanged && !remoteChanged) {
            merged[col].push(localObj);
          } else if (!localChanged && remoteChanged) {
            if (col === 'graphs') {
              remoteObj.panX = localObj.panX;
              remoteObj.panY = localObj.panY;
              remoteObj.zoom = localObj.zoom;
            }
            merged[col].push(remoteObj);
            hasAnyConflictOrRemoteDiff = true;
          } else if (localStr === remoteStr) {
            merged[col].push(localObj);
          } else {
            const combined = mergeEntityFields(col, baseObj, localObj, remoteObj);
            if (col === 'graphs') {
              combined.panX = localObj.panX;
              combined.panY = localObj.panY;
              combined.zoom = localObj.zoom;
            }
            merged[col].push(combined);
            hasAnyConflictOrRemoteDiff = true;
          }
          return;
        }

        if (localObj && !remoteObj) {
          if (!baseStr) {
            // 本機離線新增
            merged[col].push(localObj);
          } else if (localChanged) {
            // 遠端刪除但本機離線有修改 -> 修改優先於刪除，保留本機
            merged[col].push(localObj);
          } else {
            // 遠端已刪除且本機未動 -> 跟隨遠端刪除
            hasAnyConflictOrRemoteDiff = true;
          }
          return;
        }

        if (!localObj && remoteObj) {
          if (!baseStr && !tombMap[id]) {
            // 遠端新增
            merged[col].push(remoteObj);
            hasAnyConflictOrRemoteDiff = true;
          } else if (remoteChanged) {
            // 本機刪除但遠端離線有修改 -> 修改優先於刪除，還原遠端版本
            merged[col].push(remoteObj);
            hasAnyConflictOrRemoteDiff = true;
          } else {
            // 本機已刪除且遠端未修改 -> 標記待從雲端刪除
            if (col === 'graphs') remoteFilesToDelete.graphs.add(id);
          }
        }
      });
    });

    // 2. 處理文章文件 documents（含內文雙邊衝突自動另存副本保護）
    {
      const baseMap = baseSnap.documents || {};
      const tombMap = tombstones.documents || {};
      const localMap = new Map((localState.documents || []).map((x) => [x.id, x]));
      const remoteMap = new Map((remoteState.documents || []).map((x) => [x.id, x]));
      const allDocIds = new Set([...Object.keys(baseMap), ...localMap.keys(), ...remoteMap.keys()]);

      allDocIds.forEach((docId) => {
        const baseStr = baseMap[docId] || null;
        const baseObj = baseStr ? JSON.parse(baseStr) : null;
        const localDoc = localMap.get(docId) || null;
        const remoteDoc = remoteMap.get(docId) || null;
        const localStr = localDoc ? PCW.serializeEntityForDiff('documents', localDoc) : null;
        const remoteStr = remoteDoc ? PCW.serializeEntityForDiff('documents', remoteDoc) : null;

        const localChanged = localStr !== baseStr;
        const remoteChanged = remoteStr !== baseStr;

        if (localDoc && remoteDoc) {
          if (!localChanged || localStr === remoteStr) {
            if (remoteChanged && PCW.writing && PCW.writing.isEditingDocument(docId) && localStr !== remoteStr) {
              merged.documents.push(localDoc);
              PCW.writing.notifyRemoteDocConflict(remoteDoc);
            } else {
              merged.documents.push(remoteChanged ? remoteDoc : localDoc);
              if (remoteChanged && localStr !== remoteStr) hasAnyConflictOrRemoteDiff = true;
            }
            return;
          }

          if (!remoteChanged) {
            merged.documents.push(localDoc);
            return;
          }

          // 雙邊離線皆修改了此文件
          if ((localDoc.contentMarkdown || '') === (remoteDoc.contentMarkdown || '')) {
            // 內文相同，僅標題或資料夾不同：欄位級合併
            const localNewer = (localDoc.updatedAt || 0) >= (remoteDoc.updatedAt || 0);
            const title =
              baseObj && localDoc.title !== baseObj.title && remoteDoc.title === baseObj.title
                ? localDoc.title
                : baseObj && remoteDoc.title !== baseObj.title && localDoc.title === baseObj.title
                  ? remoteDoc.title
                  : localNewer
                    ? localDoc.title
                    : remoteDoc.title;
            const folderId =
              baseObj && localDoc.folderId !== baseObj.folderId && remoteDoc.folderId === baseObj.folderId
                ? localDoc.folderId
                : baseObj && remoteDoc.folderId !== baseObj.folderId && localDoc.folderId === baseObj.folderId
                  ? remoteDoc.folderId
                  : localNewer
                    ? localDoc.folderId
                    : remoteDoc.folderId;

            merged.documents.push({
              ...localDoc,
              title,
              folderId,
              updatedAt: PCW.nextTimestamp(Math.max(localDoc.updatedAt || 0, remoteDoc.updatedAt || 0)),
            });
            hasAnyConflictOrRemoteDiff = true;
            return;
          }

          // 雙邊同時修改了不同內文 -> 保留較新版於主文件（若正在編輯則保留本機於主文件），另一版自動另存衝突副本！
          const isActivelyEditing = PCW.writing && PCW.writing.isEditingDocument(docId);
          const keepLocalAsMain = isActivelyEditing || (localDoc.updatedAt || 0) >= (remoteDoc.updatedAt || 0);
          const mainDoc = keepLocalAsMain ? { ...localDoc } : { ...remoteDoc };
          const altDoc = keepLocalAsMain ? remoteDoc : localDoc;

          mainDoc.updatedAt = PCW.nextTimestamp(Math.max(localDoc.updatedAt || 0, remoteDoc.updatedAt || 0));
          merged.documents.push(mainDoc);

          const copyDoc = {
            id: PCW.uid('doc'),
            title: `${altDoc.title || '未命名文件'}（離線衝突副本 ${PCW.formatTime(altDoc.updatedAt || Date.now())}）`,
            folderId: mainDoc.folderId || altDoc.folderId || null,
            contentMarkdown: altDoc.contentMarkdown || '',
            updatedAt: PCW.nextTimestamp(),
          };
          merged.documents.push(copyDoc);
          conflictCopies.push(copyDoc);
          hasAnyConflictOrRemoteDiff = true;
          return;
        }

        if (localDoc && !remoteDoc) {
          if (!baseStr || localChanged || (PCW.writing && PCW.writing.isEditingDocument(docId))) {
            merged.documents.push(localDoc);
          } else {
            hasAnyConflictOrRemoteDiff = true;
          }
          return;
        }

        if (!localDoc && remoteDoc) {
          if ((!baseStr && !tombMap[docId]) || remoteChanged) {
            merged.documents.push(remoteDoc);
            hasAnyConflictOrRemoteDiff = true;
          } else {
            remoteFilesToDelete.docs.add(docId);
          }
        }
      });
    }

    // 3. 保護：若某資料夾在一邊被刪，但另一邊在其中新增了文件或子資料夾，自動還原該資料夾避免孤兒
    const survivingFolderIds = new Set(merged.folders.map((f) => f.id));
    const allKnownFolders = new Map(
      [...(localState.folders || []), ...(remoteState.folders || [])].map((f) => [f.id, f])
    );
    const ensureFolderChain = (folderId) => {
      let cur = folderId;
      const seen = new Set();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (!survivingFolderIds.has(cur) && allKnownFolders.has(cur)) {
          const restored = { ...allKnownFolders.get(cur), updatedAt: PCW.nextTimestamp() };
          merged.folders.push(restored);
          survivingFolderIds.add(cur);
        }
        const f = allKnownFolders.get(cur);
        cur = f ? f.parentId : null;
      }
    };
    merged.documents.forEach((d) => {
      if (d.folderId) ensureFolderChain(d.folderId);
    });
    merged.folders.slice().forEach((f) => {
      if (f.parentId) ensureFolderChain(f.parentId);
    });

    merged.ui =
      (remoteState.ui?.updatedAt || 0) > (localState.ui?.updatedAt || 0) ? remoteState.ui : localState.ui;

    return {
      mergedState: PCW.normalizeState(merged),
      conflictCopies,
      remoteFilesToDelete,
      hasAnyConflictOrRemoteDiff,
    };
  }

  // ---------------- 增量變更檢查與差異推送 ----------------

  async function pullRemoteDeltaState(meta) {
    // 若無 pageToken 或缺少核心資料夾 ID，執行完整掃描
    if (!meta.pageToken || !meta.rootFolderId) {
      await ensureWorkspaceFolders(meta);
      const catalog = await scanAllRemotePcwFiles(meta);
      const { state: remoteState, refs } = await fetchFullRemoteState(catalog);
      const tokenRes = await driveFetch(`${DRIVE_API_BASE}/changes/startPageToken`, { method: 'GET' });
      const newStartToken = (tokenRes && tokenRes.startPageToken) || null;
      return { remoteState, remoteRefs: refs, nextPageToken: newStartToken, hadRemoteChanges: true };
    }

    // 使用 changes.list 進行輕量增量檢查
    let pageToken = meta.pageToken;
    let newStartPageToken = null;
    const rawChanges = [];

    while (pageToken) {
      const params = new URLSearchParams({
        pageToken,
        spaces: 'drive',
        pageSize: '200',
        fields:
          'newStartPageToken,nextPageToken,changes(fileId,removed,file(id,name,trashed,version,md5Checksum,modifiedTime,appProperties))',
      });
      const res = await driveFetch(`${DRIVE_API_BASE}/changes?${params.toString()}`, { method: 'GET' });
      if (res && Array.isArray(res.changes)) {
        rawChanges.push(...res.changes);
      }
      if (res && res.newStartPageToken) {
        newStartPageToken = res.newStartPageToken;
      }
      pageToken = (res && res.nextPageToken) || '';
    }

    // 過濾出與 PCW 有關且版本有實際異動的變更
    const knownFileIds = new Set();
    if (meta.fileRefs.meta?.id) knownFileIds.add(meta.fileRefs.meta.id);
    if (meta.fileRefs.sharedNodes?.id) knownFileIds.add(meta.fileRefs.sharedNodes.id);
    Object.values(meta.fileRefs.docs || {}).forEach((r) => r && r.id && knownFileIds.add(r.id));
    Object.values(meta.fileRefs.graphs || {}).forEach((r) => r && r.id && knownFileIds.add(r.id));

    const relevantChanges = rawChanges.filter((ch) => {
      if (knownFileIds.has(ch.fileId)) return true;
      const props = ch.file && ch.file.appProperties;
      return Boolean(props && props.pcwApp === 'PCW' && props.pcwType !== 'readme');
    });

    if (relevantChanges.length === 0) {
      // 遠端完全沒有變更：直接從 baseSnapshot 還原遠端視圖，0 次檔案下載！
      const baseRemote = reconstructStateFromBaseSnapshot(meta.baseSnapshot);
      return {
        remoteState: baseRemote,
        remoteRefs: JSON.parse(JSON.stringify(meta.fileRefs)),
        nextPageToken: newStartPageToken || meta.pageToken,
        hadRemoteChanges: false,
      };
    }

    // 僅下載發生異動的分片，未異動分片直接沿用 baseSnapshot！
    const remote = reconstructStateFromBaseSnapshot(meta.baseSnapshot);
    const nextRefs = JSON.parse(JSON.stringify(meta.fileRefs));

    for (const ch of relevantChanges) {
      const file = ch.file;
      const isRemoved = Boolean(ch.removed || !file || file.trashed);
      const props = (file && file.appProperties) || {};

      // 反查若為已被移除而無 appProperties 的已知 fileId
      let type = props.pcwType || null;
      let entityId = props.pcwId || null;
      if (!type) {
        if (nextRefs.meta && nextRefs.meta.id === ch.fileId) type = 'meta';
        else if (nextRefs.sharedNodes && nextRefs.sharedNodes.id === ch.fileId) type = 'shared_nodes';
        else {
          for (const [dId, r] of Object.entries(nextRefs.docs || {})) {
            if (r && r.id === ch.fileId) {
              type = 'doc';
              entityId = dId;
              break;
            }
          }
          if (!type) {
            for (const [gId, r] of Object.entries(nextRefs.graphs || {})) {
              if (r && r.id === ch.fileId) {
                type = 'graph';
                entityId = gId;
                break;
              }
            }
          }
        }
      }

      if (type === 'meta') {
        if (isRemoved) {
          nextRefs.meta = null;
        } else if (!isSameFileVersion(nextRefs.meta, file)) {
          const data = await downloadJsonFile(file.id);
          if (Array.isArray(data.folders)) remote.folders = data.folders;
          if (data.ui) remote.ui = { ...remote.ui, ...data.ui };
          nextRefs.meta = toFileRef(file);
        }
      } else if (type === 'shared_nodes') {
        if (isRemoved) {
          nextRefs.sharedNodes = null;
        } else if (!isSameFileVersion(nextRefs.sharedNodes, file)) {
          const data = await downloadJsonFile(file.id);
          if (Array.isArray(data.nodes)) remote.nodes = data.nodes;
          nextRefs.sharedNodes = toFileRef(file);
        }
      } else if (type === 'doc' && entityId) {
        if (isRemoved) {
          remote.documents = remote.documents.filter((d) => d.id !== entityId);
          delete nextRefs.docs[entityId];
        } else if (!isSameFileVersion(nextRefs.docs[entityId], file)) {
          const docJson = await downloadJsonFile(file.id);
          remote.documents = remote.documents.filter((d) => d.id !== entityId);
          if (docJson && docJson.id) remote.documents.push(docJson);
          nextRefs.docs[entityId] = toFileRef(file);
        }
      } else if (type === 'graph' && entityId) {
        if (isRemoved) {
          remote.graphs = remote.graphs.filter((g) => g.id !== entityId);
          remote.graphNodes = remote.graphNodes.filter((gn) => gn.graphId !== entityId);
          remote.edges = remote.edges.filter((e) => e.graphId !== entityId);
          delete nextRefs.graphs[entityId];
        } else if (!isSameFileVersion(nextRefs.graphs[entityId], file)) {
          const gJson = await downloadJsonFile(file.id);
          remote.graphs = remote.graphs.filter((g) => g.id !== entityId);
          remote.graphNodes = remote.graphNodes.filter((gn) => gn.graphId !== entityId);
          remote.edges = remote.edges.filter((e) => e.graphId !== entityId);
          if (gJson && gJson.graph && gJson.graph.id) {
            remote.graphs.push(gJson.graph);
            if (Array.isArray(gJson.graphNodes)) remote.graphNodes.push(...gJson.graphNodes);
            if (Array.isArray(gJson.edges)) remote.edges.push(...gJson.edges);
          }
          nextRefs.graphs[entityId] = toFileRef(file);
        }
      }
    }

    return {
      remoteState: PCW.normalizeState(remote),
      remoteRefs: nextRefs,
      nextPageToken: newStartPageToken || meta.pageToken,
      hadRemoteChanges: true,
    };
  }

  function reconstructStateFromBaseSnapshot(baseSnap) {
    const state = PCW.createEmptyState();
    if (!baseSnap) return state;
    COLLECTIONS.forEach((col) => {
      const mapObj = baseSnap[col] || {};
      Object.values(mapObj).forEach((jsonStr) => {
        try {
          state[col].push(JSON.parse(jsonStr));
        } catch (_) {}
      });
    });
    if (baseSnap.ui) {
      try {
        state.ui = { ...state.ui, ...JSON.parse(baseSnap.ui) };
      } catch (_) {}
    }
    return PCW.normalizeState(state);
  }

  function serializeGraphShard(state, graph) {
    const gns = (state.graphNodes || [])
      .filter((gn) => gn.graphId === graph.id)
      .map((gn) => ({
        id: gn.id,
        graphId: gn.graphId,
        nodeId: gn.nodeId,
        x: Number(gn.x) || 0,
        y: Number(gn.y) || 0,
        updatedAt: gn.updatedAt || 0,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
    const edges = (state.edges || [])
      .filter((e) => e.graphId === graph.id)
      .map((e) => ({
        id: e.id,
        graphId: e.graphId,
        fromNodeId: e.fromNodeId,
        toNodeId: e.toNodeId,
        label: e.label || '',
        direction: e.direction || 'none',
        color: e.color || '#667085',
        style: e.style || 'solid',
        updatedAt: e.updatedAt || 0,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));

    return JSON.stringify({
      version: 5,
      graph: { id: graph.id, title: graph.title || '未命名關聯圖', updatedAt: graph.updatedAt || 0 },
      graphNodes: gns,
      edges,
    });
  }

  function serializeSharedNodesShard(state) {
    const nodes = (state.nodes || [])
      .map((n) => ({
        id: n.id,
        type: n.type === 'document' ? 'document' : 'independent',
        documentId: n.type === 'document' ? n.documentId || null : null,
        name: n.name || '新節點',
        note: n.note || '',
        color: n.color || '#3867d6',
        updatedAt: n.updatedAt || 0,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
    return JSON.stringify({ version: 5, nodes });
  }

  function serializeWorkspaceMetaShard(state) {
    const folders = (state.folders || [])
      .map((f) => ({
        id: f.id,
        name: f.name || '未命名資料夾',
        parentId: f.parentId || null,
        updatedAt: f.updatedAt || 0,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));

    const documentsIndex = (state.documents || [])
      .map((d) => ({ id: d.id, title: d.title || '', folderId: d.folderId || null, updatedAt: d.updatedAt || 0 }))
      .sort((a, b) => a.id.localeCompare(b.id));

    const graphsIndex = (state.graphs || [])
      .map((g) => ({ id: g.id, title: g.title || '', updatedAt: g.updatedAt || 0 }))
      .sort((a, b) => a.id.localeCompare(b.id));

    const ui = {
      activeView: state.ui?.activeView === 'graph' ? 'graph' : 'write',
      activeDocId: state.ui?.activeDocId || null,
      activeGraphId: state.ui?.activeGraphId || null,
      collapsedFolderIds: Array.isArray(state.ui?.collapsedFolderIds) ? state.ui.collapsedFolderIds : [],
      updatedAt: state.ui?.updatedAt || 0,
    };

    return JSON.stringify({ version: 5, folders, documentsIndex, graphsIndex, ui });
  }

  async function pushDirtyShardsToDrive(meta, mergedState, remoteState, remoteRefs, remoteFilesToDelete) {
    await ensureWorkspaceFolders(meta);
    let uploadedCount = 0;

    const remoteDocMap = new Map((remoteState.documents || []).map((d) => [d.id, d]));
    const docsToUpload = mergedState.documents.filter((doc) => {
      const rDoc = remoteDocMap.get(doc.id);
      if (!rDoc || !remoteRefs.docs[doc.id]) return true;
      return PCW.serializeEntityForDiff('documents', doc) !== PCW.serializeEntityForDiff('documents', rDoc);
    });

    const mergedNodesStr = serializeSharedNodesShard(mergedState);
    const remoteNodesStr = serializeSharedNodesShard(remoteState);
    const shouldUploadNodes = !remoteRefs.sharedNodes || mergedNodesStr !== remoteNodesStr;

    const remoteGraphMap = new Map((remoteState.graphs || []).map((g) => [g.id, g]));
    const graphsToUpload = mergedState.graphs.filter((graph) => {
      const rGraph = remoteGraphMap.get(graph.id);
      if (!rGraph || !remoteRefs.graphs[graph.id]) return true;
      return serializeGraphShard(mergedState, graph) !== serializeGraphShard(remoteState, rGraph);
    });

    const willMutateChildShards =
      remoteFilesToDelete.docs.size > 0 ||
      remoteFilesToDelete.graphs.size > 0 ||
      docsToUpload.length > 0 ||
      shouldUploadNodes ||
      graphsToUpload.length > 0;

    const mergedMetaStr = serializeWorkspaceMetaShard(mergedState);
    const remoteMetaStr = serializeWorkspaceMetaShard(remoteState);
    const shouldUploadMeta = !remoteRefs.meta || mergedMetaStr !== remoteMetaStr || willMutateChildShards;

    // 1. 刪除已確認移除的遠端關聯圖與文件檔案（先刪關聯圖再刪文件，避免殘留孤立參照）
    for (const graphId of remoteFilesToDelete.graphs) {
      const ref = remoteRefs.graphs[graphId];
      if (ref && ref.id) {
        await trashDriveFile(ref.id);
        delete remoteRefs.graphs[graphId];
        uploadedCount += 1;
      }
    }
    for (const docId of remoteFilesToDelete.docs) {
      const ref = remoteRefs.docs[docId];
      if (ref && ref.id) {
        await trashDriveFile(ref.id);
        delete remoteRefs.docs[docId];
        uploadedCount += 1;
      }
    }

    // 2. 先上傳工作區資料夾與索引分片 workspace-meta.json（確保新資料夾先於其內部文件到位）
    if (shouldUploadMeta) {
      const res = await uploadMultipartFile({
        fileId: remoteRefs.meta ? remoteRefs.meta.id : null,
        name: 'workspace-meta.json',
        parentId: meta.rootFolderId,
        contentStr: mergedMetaStr,
        appProperties: { pcwApp: 'PCW', pcwType: 'meta' },
      });
      remoteRefs.meta = toFileRef(res);
      uploadedCount += 1;
    }

    // 3. 上傳有異動或新建立的文件分片 doc_<id>.json（先於文件節點到位）
    for (let i = 0; i < docsToUpload.length; i += 4) {
      const batch = docsToUpload.slice(i, i + 4);
      await Promise.all(
        batch.map(async (doc) => {
          const existingRef = remoteRefs.docs[doc.id];
          const payload = JSON.stringify(
            {
              id: doc.id,
              title: doc.title || '',
              folderId: doc.folderId || null,
              contentMarkdown: doc.contentMarkdown || '',
              updatedAt: doc.updatedAt || 0,
            },
            null,
            2
          );
          const res = await uploadMultipartFile({
            fileId: existingRef ? existingRef.id : null,
            name: `doc_${doc.id}.json`,
            parentId: meta.docsFolderId,
            contentStr: payload,
            appProperties: { pcwApp: 'PCW', pcwType: 'doc', pcwId: doc.id },
          });
          remoteRefs.docs[doc.id] = toFileRef(res);
          uploadedCount += 1;
        })
      );
    }

    // 4. 上傳有異動的共用節點分片 shared-nodes.json（先於關聯圖擺放與連線到位）
    if (shouldUploadNodes) {
      const res = await uploadMultipartFile({
        fileId: remoteRefs.sharedNodes ? remoteRefs.sharedNodes.id : null,
        name: 'shared-nodes.json',
        parentId: meta.rootFolderId,
        contentStr: mergedNodesStr,
        appProperties: { pcwApp: 'PCW', pcwType: 'shared_nodes' },
      });
      remoteRefs.sharedNodes = toFileRef(res);
      uploadedCount += 1;
    }

    // 5. 最後上傳有異動的關聯圖分片 graph_<id>.json（此時節點與關聯文件皆已完整存在）
    for (let i = 0; i < graphsToUpload.length; i += 4) {
      const batch = graphsToUpload.slice(i, i + 4);
      await Promise.all(
        batch.map(async (graph) => {
          const existingRef = remoteRefs.graphs[graph.id];
          const res = await uploadMultipartFile({
            fileId: existingRef ? existingRef.id : null,
            name: `graph_${graph.id}.json`,
            parentId: meta.graphsFolderId,
            contentStr: serializeGraphShard(mergedState, graph),
            appProperties: { pcwApp: 'PCW', pcwType: 'graph', pcwId: graph.id },
          });
          remoteRefs.graphs[graph.id] = toFileRef(res);
          uploadedCount += 1;
        })
      );
    }

    if (uploadedCount > 0) {
      const tokenRes = await driveFetch(`${DRIVE_API_BASE}/changes/startPageToken`, { method: 'GET' });
      if (tokenRes && tokenRes.startPageToken) {
        meta.pageToken = tokenRes.startPageToken;
      }
    }

    meta.fileRefs = remoteRefs;
    return uploadedCount;
  }

  function hasLocalDirtyChanges() {
    const meta = PCW.storage.getSyncMeta();
    if (!meta || !meta.provider) return false;
    const base = meta.baseSnapshot || {};
    const tombs = meta.tombstones || {};

    for (const col of COLLECTIONS) {
      if (Object.keys(tombs[col] || {}).length > 0) return true;
      const baseCol = base[col] || {};
      const list = PCW.state[col] || [];
      if (list.length !== Object.keys(baseCol).length) return true;
      for (const item of list) {
        if (baseCol[item.id] !== PCW.serializeEntityForDiff(col, item)) return true;
      }
    }
    return false;
  }

  function getStateMutationFingerprint(state) {
    if (!state) return '';
    return COLLECTIONS.map((col) => {
      const list = state[col] || [];
      let maxTs = 0;
      for (let i = 0; i < list.length; i += 1) {
        const ts = Number(list[i].updatedAt) || 0;
        if (ts > maxTs) maxTs = ts;
      }
      return `${col}:${list.length}:${maxTs}`;
    }).join('|');
  }

  function isGraphInteracting() {
    return Boolean(PCW.graph && PCW.graph.isInteracting && PCW.graph.isInteracting());
  }

  async function runSyncCycle(options) {
    if (!isLinked()) return false;
    if (!global.navigator.onLine) {
      PCW.setStatus('離線（已存本機，待連線同步）', false, { offline: true });
      return false;
    }
    if (syncPromise) return syncPromise;

    const interactive = Boolean(options && options.interactive);
    if (!interactive && isGraphInteracting()) {
      scheduleSync(1500);
      return false;
    }

    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }

    syncPromise = (async () => {
      try {
        await PCW.flushPendingLocalSave();
        await ensureValidToken(interactive);

        const meta = PCW.storage.getSyncMeta();
        const localDirty = hasLocalDirtyChanges();
        if (localDirty || interactive) {
          PCW.setStatus('同步雲端中…', true);
        }

        const { remoteState, remoteRefs, nextPageToken, hadRemoteChanges } = await pullRemoteDeltaState(meta);
        lastRemoteCheckAt = Date.now();

        if (!hadRemoteChanges && !localDirty) {
          meta.pageToken = nextPageToken;
          meta.lastSyncAt = Date.now();
          await PCW.storage.saveSyncMeta(meta);
          retryCount = 0;
          PCW.setStatus('已同步 Google Drive', false);
          return true;
        }

        if (hadRemoteChanges && localDirty) {
          await PCW.storage.createBackupSnapshot('跨裝置同步合併前自動備份');
        }

        const localFingerprintBeforeSync = getStateMutationFingerprint(PCW.state);
        const { mergedState, conflictCopies, remoteFilesToDelete, hasAnyConflictOrRemoteDiff } = reconcileThreeWay(
          meta.baseSnapshot,
          meta.tombstones,
          PCW.state,
          remoteState
        );

        meta.pageToken = nextPageToken;
        await pushDirtyShardsToDrive(meta, mergedState, remoteState, remoteRefs, remoteFilesToDelete);

        meta.baseSnapshot = buildBaseSnapshotFromState(mergedState);
        meta.lastSyncAt = Date.now();

        const localChangedDuringSync =
          getStateMutationFingerprint(PCW.state) !== localFingerprintBeforeSync || isGraphInteracting();

        if (localChangedDuringSync) {
          // 同步傳輸期間使用者又拖曳節點或編輯了內容：不以舊快照覆蓋 PCW.state，保留本機最新狀態並排程下一輪補傳
          await PCW.storage.saveSyncMeta(meta);
          retryCount = 0;
          scheduleSync(DEBOUNCE_UPLOAD_MS);
          return true;
        }

        meta.tombstones = PCW.storage.createDefaultSyncMeta().tombstones;
        PCW.state = mergedState;
        await PCW.writeFullWorkspaceToDb(PCW.state, { syncMeta: meta });

        if (hasAnyConflictOrRemoteDiff) {
          if (PCW.writing && PCW.writing.refresh) {
            PCW.writing.refresh({ preserveActiveEditor: true });
          }
          if (PCW.graph && PCW.graph.refresh) {
            PCW.graph.refresh();
          }
        }
        if (PCW.writing && PCW.writing.updateRevisionsButtonState) {
          PCW.writing.updateRevisionsButtonState();
        }

        retryCount = 0;
        PCW.setStatus('已同步 Google Drive', false);

        if (conflictCopies.length > 0) {
          const names = conflictCopies.map((d) => `• ${d.title}`).join('\n');
          PCW.openDialog({
            title: '已自動保留離線衝突副本',
            message: `偵測到多台裝置在離線期間同時修改了同一份文件內容。為確保您的創作一字不漏，已自動將另一版本另存為副本文件：\n\n${names}`,
            confirmText: '知道了',
            hideCancel: true,
          });
        }

        // 若同步期間使用者又輸入了新內容，排程下一輪上傳
        if (hasLocalDirtyChanges()) {
          scheduleSync(DEBOUNCE_UPLOAD_MS);
        }
        return true;
      } catch (err) {
        if (err && (err.message === 'OFFLINE' || !global.navigator.onLine)) {
          PCW.setStatus('離線（已存本機，待連線同步）', false, { offline: true });
          return false;
        }
        if (authExpired) {
          return false;
        }
        console.warn('Google Drive 同步暫時失敗：', err);
        retryCount = Math.min(retryCount + 1, 5);
        const backoffMs = Math.min(60000, 2000 * Math.pow(2, retryCount)) + Math.round(Math.random() * 1000);
        scheduleSync(backoffMs);
        PCW.setStatus('雲端同步稍後重試（已存本機）', false, {
          warning: true,
          title: '點擊立即重試同步',
          onClick: () => reconnectAndSyncInteractive(),
        });
        return false;
      } finally {
        syncPromise = null;
      }
    })();

    return syncPromise;
  }

  function scheduleSync(delayMs) {
    if (!isLinked() || authExpired || !global.navigator.onLine) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      runSyncCycle({ interactive: false });
    }, delayMs);
  }

  function notifyLocalChange(options) {
    lastUserActivityAt = Date.now();
    if (!isLinked()) return;
    if (!global.navigator.onLine) {
      PCW.setStatus('離線（已存本機，待連線同步）', false, { offline: true });
      return;
    }
    if (authExpired) {
      markAuthExpiredUi();
      return;
    }
    const isSilent = Boolean(options && options.silent);
    const immediate = Boolean(options && options.immediate);
    if (!isSilent) {
      PCW.setStatus('已存本機 · 準備同步…', true);
    }
    scheduleSync(immediate ? 800 : isSilent ? DEBOUNCE_UI_MS : DEBOUNCE_UPLOAD_MS);
  }

  function scheduleNextForegroundPoll() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!isLinked() || document.visibilityState === 'hidden' || !global.navigator.onLine || authExpired) {
      return;
    }
    const isIdle = Date.now() - lastUserActivityAt > USER_IDLE_THRESHOLD_MS;
    const interval = isIdle ? POLL_IDLE_MS : POLL_ACTIVE_MS;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      if (isLinked() && document.visibilityState === 'visible' && global.navigator.onLine && !authExpired) {
        await runSyncCycle({ interactive: false });
      }
      scheduleNextForegroundPoll();
    }, interval);
  }

  // ---------------- 首次連結、重新驗證與中斷連結流程 ----------------

  function promptConfigureClientId(onConfigured) {
    PCW.openDialog({
      title: '設定 Google Drive OAuth Client ID',
      message:
        '請輸入您在 Google Cloud Console 建立的「OAuth 2.0 用戶端 ID（網頁應用程式）」，並確認已啟用 Google Drive API 且將目前網站網址加入「已授權的 JavaScript 來源」。\n（亦可在專案 cloud-config.js 中預設填入。）',
      fields: [
        {
          name: 'clientId',
          label: 'Google OAuth Client ID',
          type: 'text',
          value: getConfiguredClientId(),
          placeholder: '例如：123456789-xxxx.apps.googleusercontent.com',
          required: true,
        },
      ],
      confirmText: '儲存並連結',
      onConfirm: (values) => {
        const val = (values.clientId || '').trim();
        saveCustomClientId(val);
        if (onConfigured) onConfigured();
      },
    });
  }

  function promptConfirmLocalOverwriteCloud(remoteState) {
    return new Promise((resolve) => {
      PCW.openDialog({
        title: '再次確認：確定要以本機資料覆蓋雲端嗎？',
        message:
          `警告：此操作會將您 Google Drive 上的既有資料（共 ${remoteState.documents.length} 篇文件、${remoteState.folders.length} 個資料夾、${remoteState.graphs.length} 張關聯圖）移至雲端硬碟垃圾桶，` +
          `並完全改以此裝置本機目前的資料（共 ${PCW.state.documents.length} 篇文件、${PCW.state.graphs.length} 張關聯圖）取代！\n\n` +
          '若您是在新裝置上想開啟雲端原有的舊資料，請按「返回重選」，並改選「僅使用雲端資料」或「合併本地與雲端資料」。',
        confirmText: '確定覆蓋雲端資料',
        cancelText: '返回重選',
        danger: true,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  }

  function promptFirstLinkStrategyOnce(remoteState, defaultStrategy) {
    const initialChoice = defaultStrategy || 'merge';
    return new Promise((resolve) => {
      PCW.openDialog({
        title: '本地與 Google Drive 皆有資料',
        message:
          `此裝置本地已有 ${PCW.state.documents.length} 篇文件與 ${PCW.state.graphs.length} 張關聯圖，` +
          `而您的 Google Drive 內也有 ${remoteState.documents.length} 篇文件與 ${remoteState.graphs.length} 張關聯圖。\n請選擇同步整合方式（執行前系統已自動建立本機備份快照）：`,
        fields: [
          {
            name: 'strategy',
            label: '同步整合方式',
            type: 'custom',
            value: initialChoice,
            render(container, hiddenInput) {
              const choices = [
                {
                  value: 'merge',
                  title: '合併本地與雲端資料（建議）',
                  desc: '保留兩邊的所有文件、資料夾與關聯圖，不刪除任何一方內容。',
                },
                {
                  value: 'cloudOnly',
                  title: '僅使用雲端資料（載入舊資料，覆蓋此裝置）',
                  desc: '適合換新裝置時直接載入 Google Drive 既有內容（本機現有資料仍可從本機快照還原）。',
                },
                {
                  value: 'localOnly',
                  title: '以本機資料覆蓋雲端（危險）',
                  desc: '將 Google Drive 上的舊檔案移至雲端垃圾桶，完全改以此裝置目前內容取代（下一步需二次確認）。',
                  danger: true,
                },
              ];

              const listWrap = document.createElement('div');
              listWrap.className = 'sync-strategy-list';

              const optionEls = [];
              function updateSelectedVisual(val) {
                hiddenInput.value = val;
                optionEls.forEach((entry) => {
                  const active = entry.value === val;
                  entry.card.classList.toggle('is-selected', active);
                  entry.radio.checked = active;
                });
              }

              choices.forEach((ch) => {
                const card = document.createElement('label');
                card.className = `sync-strategy-card ${ch.danger ? 'is-danger' : ''}`;

                const radio = document.createElement('input');
                radio.type = 'radio';
                radio.name = 'pcw_sync_strategy_radio';
                radio.value = ch.value;
                radio.checked = ch.value === initialChoice;
                radio.addEventListener('change', () => {
                  if (radio.checked) updateSelectedVisual(ch.value);
                });

                const textWrap = document.createElement('div');
                textWrap.className = 'sync-strategy-body';

                const titleEl = document.createElement('div');
                titleEl.className = 'sync-strategy-title';
                titleEl.textContent = ch.title;

                const descEl = document.createElement('div');
                descEl.className = 'sync-strategy-desc';
                descEl.textContent = ch.desc;

                textWrap.append(titleEl, descEl);
                card.append(radio, textWrap);
                listWrap.appendChild(card);
                optionEls.push({ value: ch.value, card, radio });
              });

              updateSelectedVisual(initialChoice);
              container.appendChild(listWrap);
            },
          },
        ],
        confirmText: '繼續',
        cancelText: '取消連結',
        onConfirm: (values) => resolve(values.strategy || 'merge'),
        onCancel: () => resolve('cancel'),
      });
    });
  }

  async function promptFirstLinkStrategy(remoteState) {
    let lastSelected = 'merge';
    while (true) {
      const choice = await promptFirstLinkStrategyOnce(remoteState, lastSelected);
      if (choice === 'cancel') {
        return 'cancel';
      }
      if (choice === 'localOnly') {
        lastSelected = 'localOnly';
        const confirmed = await promptConfirmLocalOverwriteCloud(remoteState);
        if (confirmed) {
          return 'localOnly';
        }
        continue;
      }
      return choice;
    }
  }

  async function connectGoogleDriveInteractive() {
    if (!isSupportedProtocol()) {
      PCW.openDialog({
        title: '無法在 file:// 模式連結 Google Drive',
        message: 'Google OAuth 授權需要透過 http://localhost 或 https:// 網站開啟。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    if (!global.navigator.onLine) {
      PCW.openDialog({
        title: '目前處於離線狀態',
        message: '請在恢復網路連線後再連結 Google Drive。離線期間您的所有創作仍會完整儲存在本地 IndexedDB。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    if (!getConfiguredClientId()) {
      promptConfigureClientId(() => connectGoogleDriveInteractive());
      return;
    }

    if (els.btnCloudSync) els.btnCloudSync.disabled = true;
    try {
      await PCW.flushPendingLocalSave();
      await requestToken({ interactive: true, forceConsent: !isLinked() });
      PCW.setStatus('正在連線至 Google Drive…', true);

      const profile = await fetchDriveUserProfile();
      const meta = PCW.storage.createDefaultSyncMeta();
      meta.provider = 'gdrive';
      meta.linkedUser = profile;

      await ensureWorkspaceFolders(meta);
      const catalog = await scanAllRemotePcwFiles(meta);
      const { state: remoteState, refs: remoteRefs } = await fetchFullRemoteState(catalog);

      const isUntouchedWelcome = Boolean(
        PCW.storage.isUntouchedWelcomeState && PCW.storage.isUntouchedWelcomeState(PCW.state)
      );
      const localHasCustomData = PCW.hasAnyUserContent(PCW.state) && !isUntouchedWelcome;
      const remoteHasData = PCW.hasAnyUserContent(remoteState);

      let targetState = PCW.state;
      let baselineRemote = remoteState;

      if (localHasCustomData && remoteHasData) {
        await PCW.storage.createBackupSnapshot('首次連結 Google Drive 合併前備份');
        const strategy = await promptFirstLinkStrategy(remoteState);
        if (strategy === 'cancel') {
          PCW.setStatus('已儲存（本機）', false);
          return;
        }
        if (strategy === 'cloudOnly') {
          targetState = remoteState;
        } else if (strategy === 'localOnly') {
          targetState = PCW.state;
          // 將雲端上不在本地的檔案標記移除
          const localDocIds = new Set(PCW.state.documents.map((d) => d.id));
          const localGraphIds = new Set(PCW.state.graphs.map((g) => g.id));
          for (const rDoc of remoteState.documents) {
            if (!localDocIds.has(rDoc.id) && remoteRefs.docs[rDoc.id]) {
              await trashDriveFile(remoteRefs.docs[rDoc.id].id);
              delete remoteRefs.docs[rDoc.id];
            }
          }
          for (const rGraph of remoteState.graphs) {
            if (!localGraphIds.has(rGraph.id) && remoteRefs.graphs[rGraph.id]) {
              await trashDriveFile(remoteRefs.graphs[rGraph.id].id);
              delete remoteRefs.graphs[rGraph.id];
            }
          }
          baselineRemote = PCW.createEmptyState();
        } else {
          // 合併兩邊資料（同 ID 取較新、不同 ID 並集保留）
          const emptyBase = PCW.storage.createDefaultSyncMeta().baseSnapshot;
          const emptyTombs = PCW.storage.createDefaultSyncMeta().tombstones;
          const { mergedState } = reconcileThreeWay(emptyBase, emptyTombs, PCW.state, remoteState);
          targetState = mergedState;
        }
      } else if (!localHasCustomData && remoteHasData) {
        // 若本地為空，或僅有完全未修改過的預設歡迎範本，直接無感載入雲端既有資料而不覆蓋或重複上傳範本
        targetState = remoteState;
      }

      const emptyDelete = { docs: new Set(), graphs: new Set() };
      await pushDirtyShardsToDrive(meta, targetState, baselineRemote, remoteRefs, emptyDelete);

      const tokenRes = await driveFetch(`${DRIVE_API_BASE}/changes/startPageToken`, { method: 'GET' });
      meta.pageToken = (tokenRes && tokenRes.startPageToken) || null;
      meta.baseSnapshot = buildBaseSnapshotFromState(targetState);
      meta.lastSyncAt = Date.now();

      // 僅在確認完成首次雲端同步與狀態寫入時，才一併清除 welcomeBaseline（若中途取消或網路失敗則完整保留）
      const nextAppMeta = { ...PCW.storage.getAppMeta(), welcomeBaseline: null };
      PCW.state = targetState;
      await PCW.storage.saveSyncMeta(meta);
      await PCW.writeFullWorkspaceToDb(PCW.state, { syncMeta: meta, appMeta: nextAppMeta });

      renderAuthUi(meta);
      PCW.writing.resetTransientState();
      PCW.graph.resetTransientState();
      PCW.switchView(PCW.state.ui.activeView || 'write');
      PCW.writing.refresh();
      PCW.graph.refresh();
      PCW.setStatus('已同步 Google Drive', false);
      scheduleNextForegroundPoll();
    } catch (err) {
      if (err && err.message !== 'popup_closed') {
        console.error('連結 Google Drive 失敗：', err);
        PCW.openDialog({
          title: '連結 Google Drive 失敗',
          message: `無法完成 Google Drive 授權或連線（${err.message || '未知錯誤'}）。請確認網路正常，且 OAuth Client ID 已授權目前網域並啟用 Google Drive API。`,
          confirmText: '知道了',
          extraActionText: '重設 Client ID',
          onExtraAction: () => promptConfigureClientId(() => connectGoogleDriveInteractive()),
          hideCancel: true,
        });
      }
      PCW.setStatus('已儲存（本機）', false);
    } finally {
      if (els.btnCloudSync) els.btnCloudSync.disabled = false;
    }
  }

  async function reconnectAndSyncInteractive() {
    if (!isLinked()) {
      await connectGoogleDriveInteractive();
      return;
    }
    try {
      await requestToken({ interactive: true, forceConsent: false });
      await runSyncCycle({ interactive: true });
      scheduleNextForegroundPoll();
    } catch (err) {
      console.warn('手動恢復同步未完成：', err);
    }
  }

  function promptDisconnectDrive() {
    const dirty = hasLocalDirtyChanges();
    const warnMsg = dirty
      ? '注意：目前尚有離線變更還未上傳至 Google Drive。中斷連結後，所有資料仍會完整保留在此裝置本地 IndexedDB，雲端硬碟上的既有檔案也不會被刪除。'
      : '中斷連結後將停止雲端同步，但此裝置本地的所有文件與關聯圖都會完整保留（Google Drive 上的備份檔案亦會保留）。';

    PCW.openDialog({
      title: 'Google Drive 同步管理',
      message: warnMsg,
      confirmText: '立即同步一次',
      cancelText: '關閉',
      extraActionText: '中斷雲端連結（保留本地資料）',
      extraActionDanger: true,
      onConfirm: () => {
        reconnectAndSyncInteractive();
      },
      onExtraAction: async () => {
        if (syncTimer) clearTimeout(syncTimer);
        if (pollTimer) clearTimeout(pollTimer);
        if (accessToken && global.google?.accounts?.oauth2?.revoke) {
          try {
            global.google.accounts.oauth2.revoke(accessToken, () => {});
          } catch (_) {}
        }
        accessToken = null;
        tokenExpiresAt = 0;
        authExpired = false;
        saveSessionToken(null, 0);
        await PCW.storage.resetSyncMeta(false);
        renderAuthUi();
        PCW.setStatus('已儲存（本機）', false);
      },
    });
  }

  // ---------------- Google Drive Revisions API（大型歷史版本回檔） ----------------

  async function openDocumentRevisionsDialog(doc, onRestoreContent) {
    if (!isLinked()) {
      PCW.openDialog({
        title: '尚未連結 Google Drive',
        message: '連結 Google Drive 並完成同步後，即可透過 Google Drive Revisions API 檢視與回檔雲端歷史版本。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    const meta = PCW.storage.getSyncMeta();
    const fileRef = meta.fileRefs && meta.fileRefs.docs && meta.fileRefs.docs[doc.id];
    if (!fileRef || !fileRef.id) {
      PCW.openDialog({
        title: '此文件尚無雲端歷史版本',
        message: '此文件目前尚未同步上傳至 Google Drive，請先等待同步完成後再檢視雲端版本紀錄。',
        confirmText: '立即同步',
        cancelText: '關閉',
        onConfirm: () => reconnectAndSyncInteractive(),
      });
      return;
    }

    try {
      await ensureValidToken(true);
      PCW.setStatus('讀取雲端版本紀錄…', true);
      const res = await driveFetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileRef.id)}/revisions?fields=revisions(id,modifiedTime,size)&pageSize=50`,
        { method: 'GET' }
      );
      PCW.setStatus('已同步 Google Drive', false);

      const revisions = Array.isArray(res && res.revisions) ? res.revisions.slice().reverse() : [];
      if (revisions.length === 0) {
        PCW.openDialog({
          title: '尚無可用歷史版本',
          message: 'Google Drive 目前尚未回報此文件的歷史修訂紀錄。',
          confirmText: '知道了',
          hideCancel: true,
        });
        return;
      }

      const options = revisions.map((rev, idx) => {
        const ts = Date.parse(rev.modifiedTime);
        const timeStr = Number.isNaN(ts) ? rev.modifiedTime : PCW.formatTime(ts);
        const kb = rev.size ? ` · ${(Number(rev.size) / 1024).toFixed(1)} KB` : '';
        const tag = idx === 0 ? '（最新雲端版）' : '';
        return {
          value: rev.id,
          label: `${timeStr}${kb} ${tag}`,
        };
      });

      PCW.openDialog({
        title: `雲端歷史版本回檔：${doc.title || '未命名文件'}`,
        message:
          '選擇要回檔的 Google Drive 修訂版本。回檔前會自動保留目前內容至復原紀錄（可按 Ctrl+Z 或「↶ 復原」撤銷）並建立本機快照：',
        fields: [
          {
            name: 'revisionId',
            label: `共找到 ${revisions.length} 個雲端修訂版本`,
            type: 'select',
            value: options[0].value,
            options,
          },
        ],
        confirmText: '載入並回檔至此版本',
        onConfirm: async (values) => {
          if (!values.revisionId) return;
          try {
            PCW.setStatus('下載歷史版本中…', true);
            await PCW.storage.createBackupSnapshot(`版本回檔前自動備份（${doc.title || '未命名'}）`);
            const revData = await driveFetch(
              `${DRIVE_API_BASE}/files/${encodeURIComponent(fileRef.id)}/revisions/${encodeURIComponent(values.revisionId)}?alt=media`,
              { method: 'GET' }
            );
            const parsed = typeof revData === 'object' && revData ? revData : JSON.parse(String(revData));
            if (typeof onRestoreContent === 'function') {
              onRestoreContent(parsed.contentMarkdown || '');
            }
            PCW.setStatus('已回檔至所選版本', false);
          } catch (dlErr) {
            console.error('下載歷史版本失敗：', dlErr);
            PCW.openDialog({
              title: '載入歷史版本失敗',
              message: `無法從 Google Drive 讀取該修訂版本（${dlErr.message || '錯誤'}）。`,
              confirmText: '知道了',
              hideCancel: true,
            });
            PCW.setStatus('已同步 Google Drive', false);
          }
        },
      });
    } catch (err) {
      PCW.setStatus('已存本機', false);
      console.error('查詢雲端歷史版本失敗：', err);
      PCW.openDialog({
        title: '無法讀取雲端版本紀錄',
        message: '請確認網路連線正常且已完成 Google Drive 授權。',
        confirmText: '重新授權',
        cancelText: '關閉',
        onConfirm: () => reconnectAndSyncInteractive(),
      });
    }
  }

  // ---------------- 生命週期與網路事件綁定 ----------------

  function bindEvents() {
    if (els.btnCloudSync) {
      els.btnCloudSync.addEventListener('click', connectGoogleDriveInteractive);
    }
    if (els.btnCloudMenu) {
      els.btnCloudMenu.addEventListener('click', (e) => {
        const rect = els.btnCloudMenu.getBoundingClientRect();
        const items = [
          { label: authExpired ? '重新授權並立即同步' : '立即同步 Google Drive', onClick: () => reconnectAndSyncInteractive() },
          { label: '重新設定 OAuth Client ID…', onClick: () => promptConfigureClientId() },
          { divider: true },
          { label: '中斷 Google Drive 連結…', danger: true, onClick: () => promptDisconnectDrive() },
        ];
        e.stopPropagation();
        PCW.openContextMenu(rect.right, rect.bottom + 4, items);
      });
    }

    const markActive = () => {
      lastUserActivityAt = Date.now();
    };
    global.addEventListener('pointerdown', markActive, { passive: true });
    global.addEventListener('keydown', markActive, { passive: true });

    global.addEventListener('online', () => {
      if (!isLinked()) {
        PCW.setStatus('已儲存（本機）', false);
        return;
      }
      PCW.setStatus('網路已恢復 · 準備同步…', true);
      setTimeout(() => {
        runSyncCycle({ interactive: false });
        scheduleNextForegroundPoll();
      }, 1200);
    });

    global.addEventListener('offline', () => {
      if (syncTimer) {
        clearTimeout(syncTimer);
        syncTimer = null;
      }
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      PCW.setStatus(isLinked() ? '離線（已存本機，待連線同步）' : '離線（已存本機）', false, {
        offline: true,
      });
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        PCW.flushPendingLocalSave();
        if (pollTimer) {
          clearTimeout(pollTimer);
          pollTimer = null;
        }
        if (isLinked() && hasValidToken() && hasLocalDirtyChanges() && global.navigator.onLine) {
          runSyncCycle({ interactive: false });
        }
      } else if (document.visibilityState === 'visible') {
        lastUserActivityAt = Date.now();
        if (isLinked() && global.navigator.onLine && !authExpired) {
          if (Date.now() - lastRemoteCheckAt > 6000 || hasLocalDirtyChanges()) {
            runSyncCycle({ interactive: false });
          }
          scheduleNextForegroundPoll();
        }
      }
    });

    global.addEventListener('pagehide', () => {
      PCW.flushPendingLocalSave();
    });
  }

  async function init() {
    cacheElements();
    loadSessionToken();
    bindEvents();
    renderAuthUi();

    if (!global.navigator.onLine) {
      PCW.setStatus(isLinked() ? '離線（已存本機，待連線同步）' : '離線（已存本機）', false, {
        offline: true,
      });
      return;
    }

    if (isLinked()) {
      // 啟動後自動嘗試同步（若 Token 尚有效或可靜默續期則自動無感同步，否則提示一鍵恢復）
      runSyncCycle({ interactive: false });
      scheduleNextForegroundPoll();
    } else {
      PCW.setStatus('已儲存（本機）', false);
    }
  }

  PCW.sync = {
    init,
    isLinked,
    isSignedIn: isLinked,
    notifyLocalChange,
    flushPendingChanges: () => runSyncCycle({ interactive: false }),
    hasPendingChanges: hasLocalDirtyChanges,
    connectGoogleDriveInteractive,
    reconnectAndSyncInteractive,
    openDocumentRevisionsDialog,
  };
})(window);
