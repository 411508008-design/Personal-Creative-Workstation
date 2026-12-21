(function (global) {
  'use strict';

  const PCW = (global.PCW = global.PCW || {});
  const SDK_VERSION = '11.6.0';
  const BATCH_CHUNK_SIZE = 400;
  const COLLECTIONS = ['folders', 'documents', 'graphs', 'nodes', 'graphNodes', 'edges'];

  const els = {};
  let sdk = null;
  let firebaseApp = null;
  let auth = null;
  let db = null;
  let currentUser = null;
  let unsubscribers = [];
  let syncTimer = null;
  let isFlushing = false;
  let flushPromise = null;
  let isSigningOut = false;

  // 記錄上次與雲端一致的快照，用於差異比對，避免無謂寫入
  let lastSynced = createEmptySnapshotMap();
  const oversizedWarnedIds = new Set();

  function createEmptySnapshotMap() {
    return {
      folders: new Map(),
      documents: new Map(),
      graphs: new Map(),
      nodes: new Map(),
      graphNodes: new Map(),
      edges: new Map(),
      preferences: null,
    };
  }

  function cacheElements() {
    els.btnGoogleSignIn = document.getElementById('btnGoogleSignIn');
    els.userChip = document.getElementById('userChip');
    els.userAvatar = document.getElementById('userAvatar');
    els.userName = document.getElementById('userName');
    els.btnSignOut = document.getElementById('btnSignOut');
  }

  function isSupportedProtocol() {
    return global.location && (global.location.protocol === 'http:' || global.location.protocol === 'https:');
  }

  function hasValidConfig() {
    const cfg = global.PCW_FIREBASE_CONFIG;
    return Boolean(cfg && cfg.apiKey && cfg.authDomain && cfg.projectId);
  }

  function renderAuthUi() {
    if (!els.btnGoogleSignIn || !els.userChip) return;
    if (currentUser) {
      els.btnGoogleSignIn.hidden = true;
      els.userChip.hidden = false;
      els.userName.textContent = currentUser.displayName || currentUser.email || '已登入使用者';
      if (currentUser.photoURL) {
        els.userAvatar.src = currentUser.photoURL;
        els.userAvatar.hidden = false;
      } else {
        els.userAvatar.hidden = true;
      }
    } else {
      els.btnGoogleSignIn.hidden = false;
      els.userChip.hidden = true;
      els.userName.textContent = '';
      els.userAvatar.hidden = true;
      els.userAvatar.removeAttribute('src');
    }
  }

  function serializeEntity(colName, item) {
    switch (colName) {
      case 'folders':
        return JSON.stringify({
          name: item.name || '未命名資料夾',
          parentId: item.parentId || null,
          updatedAt: item.updatedAt || 0,
        });
      case 'documents':
        return JSON.stringify({
          title: item.title || '',
          folderId: item.folderId || null,
          contentHtml: item.contentHtml || '',
          updatedAt: item.updatedAt || 0,
        });
      case 'graphs':
        return JSON.stringify({
          title: item.title || '未命名關聯圖',
          panX: Number(item.panX) || 0,
          panY: Number(item.panY) || 0,
          zoom: Number(item.zoom) || 1,
          updatedAt: item.updatedAt || 0,
        });
      case 'nodes':
        return JSON.stringify({
          type: item.type === 'document' ? 'document' : 'independent',
          documentId: item.type === 'document' ? item.documentId || null : null,
          name: item.name || '新節點',
          note: item.note || '',
          color: item.color || '#3867d6',
          updatedAt: item.updatedAt || 0,
        });
      case 'graphNodes':
        return JSON.stringify({
          graphId: item.graphId,
          nodeId: item.nodeId,
          x: Number(item.x) || 0,
          y: Number(item.y) || 0,
          updatedAt: item.updatedAt || 0,
        });
      case 'edges':
        return JSON.stringify({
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

  function serializePreferences(ui) {
    return JSON.stringify({
      activeView: ui.activeView === 'graph' ? 'graph' : 'write',
      activeDocId: ui.activeDocId || null,
      activeGraphId: ui.activeGraphId || null,
      collapsedFolderIds: Array.isArray(ui.collapsedFolderIds) ? ui.collapsedFolderIds : [],
      updatedAt: ui.updatedAt || 0,
    });
  }

  function rebuildLastSyncedFromState(state) {
    lastSynced = createEmptySnapshotMap();
    COLLECTIONS.forEach((col) => {
      (state[col] || []).forEach((item) => {
        lastSynced[col].set(item.id, serializeEntity(col, item));
      });
    });
    lastSynced.preferences = serializePreferences(state.ui || {});
  }

  function buildFirestorePayload(colName, item) {
    return JSON.parse(serializeEntity(colName, item));
  }

  async function commitBatchChunked(operations) {
    if (!operations || operations.length === 0) return;
    for (let i = 0; i < operations.length; i += BATCH_CHUNK_SIZE) {
      const chunk = operations.slice(i, i + BATCH_CHUNK_SIZE);
      const batch = sdk.writeBatch(db);
      chunk.forEach((op) => {
        if (op.type === 'set') {
          batch.set(op.ref, op.data);
        } else if (op.type === 'delete') {
          batch.delete(op.ref);
        }
      });
      await batch.commit();
    }
  }

  function computePendingOperations(userId) {
    const ops = [];
    const committedSnapshots = [];
    const oversizedDocs = [];
    const state = PCW.state;

    COLLECTIONS.forEach((col) => {
      const currentItems = state[col] || [];
      const currentMap = new Map();
      const prevMap = lastSynced[col];

      currentItems.forEach((item) => {
        if (col === 'documents') {
          const bytes = PCW.getUtf8ByteLength(item.contentHtml || '');
          if (bytes > PCW.MAX_DOC_CONTENT_BYTES) {
            oversizedDocs.push({ item, bytes });
            currentMap.set(item.id, prevMap.get(item.id) || null);
            return;
          }
        }
        const serialized = serializeEntity(col, item);
        currentMap.set(item.id, serialized);
        if (prevMap.get(item.id) !== serialized) {
          ops.push({
            type: 'set',
            ref: sdk.doc(db, 'users', userId, col, item.id),
            data: buildFirestorePayload(col, item),
          });
          committedSnapshots.push(() => lastSynced[col].set(item.id, serialized));
        }
      });

      prevMap.forEach((_, oldId) => {
        if (!currentMap.has(oldId)) {
          ops.push({
            type: 'delete',
            ref: sdk.doc(db, 'users', userId, col, oldId),
          });
          committedSnapshots.push(() => lastSynced[col].delete(oldId));
        }
      });
    });

    const prefsSerialized = serializePreferences(state.ui || {});
    if (lastSynced.preferences !== prefsSerialized) {
      ops.push({
        type: 'set',
        ref: sdk.doc(db, 'users', userId, 'meta', 'preferences'),
        data: JSON.parse(prefsSerialized),
      });
      committedSnapshots.push(() => {
        lastSynced.preferences = prefsSerialized;
      });
    }

    return { ops, committedSnapshots, oversizedDocs };
  }

  function hasPendingChanges() {
    if (!currentUser || !db) return false;
    const { ops } = computePendingOperations(currentUser.uid);
    return ops.length > 0;
  }

  function hasPendingDocChange(docId) {
    if (!currentUser) return false;
    const doc = PCW.state.documents.find((d) => d.id === docId);
    if (!doc) return false;
    return lastSynced.documents.get(docId) !== serializeEntity('documents', doc);
  }

  function handleOversizedWarnings(oversizedDocs) {
    if (!oversizedDocs || oversizedDocs.length === 0) return;
    const firstNew = oversizedDocs.find((entry) => !oversizedWarnedIds.has(entry.item.id));
    if (firstNew) {
      oversizedWarnedIds.add(firstNew.item.id);
      const kb = Math.round(firstNew.bytes / 1024);
      PCW.openDialog({
        title: '文件超過雲端單篇大小限制',
        message: `文件「${firstNew.item.title || '未命名文件'}」目前約 ${kb} KB，已超過雲端單篇安全上限（約 800 KB）。該文件會完整保留在本機，但無法同步至雲端，建議拆分為多篇較短文件。`,
        confirmText: '知道了',
        hideCancel: true,
      });
    }
  }

  async function flushPendingChanges() {
    if (!currentUser || !db) return true;
    if (flushPromise) return flushPromise;

    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }

    flushPromise = (async () => {
      isFlushing = true;
      try {
        const { ops, committedSnapshots, oversizedDocs } = computePendingOperations(currentUser.uid);
        handleOversizedWarnings(oversizedDocs);

        if (ops.length === 0) {
          PCW.setStatus(
            oversizedDocs.length > 0 ? '部分文件超過 800 KB，僅保留於本機' : '已同步雲端',
            false
          );
          return true;
        }

        PCW.setStatus('同步雲端中…', true);
        await commitBatchChunked(ops);
        committedSnapshots.forEach((apply) => apply());

        // 若在傳輸期間又有新編輯，排程下一次同步
        const remaining = computePendingOperations(currentUser.uid);
        if (remaining.ops.length > 0) {
          scheduleCloudSync(500);
        } else {
          PCW.setStatus(
            oversizedDocs.length > 0 ? '部分文件超過 800 KB，僅保留於本機' : '已同步雲端',
            false
          );
        }
        return true;
      } catch (err) {
        console.error('雲端同步失敗：', err);
        PCW.setStatus('雲端同步失敗（已暫存於本機）', false);
        return false;
      } finally {
        isFlushing = false;
        flushPromise = null;
      }
    })();

    return flushPromise;
  }

  function scheduleCloudSync(delayMs) {
    if (!currentUser || !db || isSigningOut) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      flushPendingChanges();
    }, delayMs);
  }

  function notifyLocalChange(options) {
    if (!currentUser || !db || isSigningOut) return;
    const isSilent = Boolean(options && options.silent);
    const immediate = Boolean(options && options.immediate);
    if (!isSilent) {
      PCW.setStatus('準備同步…', true);
    }
    scheduleCloudSync(immediate ? 300 : 1200);
  }

  function detachListeners() {
    unsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch (_) {}
    });
    unsubscribers = [];
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
  }

  async function fetchCloudState(userId) {
    const snaps = await Promise.all([
      ...COLLECTIONS.map((col) => sdk.getDocs(sdk.collection(db, 'users', userId, col))),
      sdk.getDoc(sdk.doc(db, 'users', userId, 'meta', 'preferences')),
    ]);

    const raw = PCW.createEmptyState();
    COLLECTIONS.forEach((col, idx) => {
      snaps[idx].forEach((docSnap) => {
        raw[col].push({ id: docSnap.id, ...docSnap.data() });
      });
    });

    const prefSnap = snaps[COLLECTIONS.length];
    if (prefSnap.exists()) {
      raw.ui = { ...raw.ui, ...prefSnap.data() };
    }

    return PCW.normalizeState(raw);
  }

  function remapLocalDataForMerge(localState) {
    const folderMap = new Map();
    const docMap = new Map();
    const graphMap = new Map();
    const nodeMap = new Map();

    localState.folders.forEach((f) => folderMap.set(f.id, PCW.uid('folder')));
    localState.documents.forEach((d) => docMap.set(d.id, PCW.uid('doc')));
    localState.graphs.forEach((g) => graphMap.set(g.id, PCW.uid('graph')));
    localState.nodes.forEach((n) => nodeMap.set(n.id, PCW.uid('node')));

    const remapped = PCW.createEmptyState();
    remapped.folders = localState.folders.map((f) => ({
      ...f,
      id: folderMap.get(f.id),
      parentId: f.parentId ? folderMap.get(f.parentId) || null : null,
    }));
    remapped.documents = localState.documents.map((d) => ({
      ...d,
      id: docMap.get(d.id),
      folderId: d.folderId ? folderMap.get(d.folderId) || null : null,
    }));
    remapped.graphs = localState.graphs.map((g) => ({
      ...g,
      id: graphMap.get(g.id),
    }));
    remapped.nodes = localState.nodes.map((n) => ({
      ...n,
      id: nodeMap.get(n.id),
      documentId: n.type === 'document' && n.documentId ? docMap.get(n.documentId) || null : null,
    }));
    remapped.graphNodes = localState.graphNodes
      .map((gn) => {
        const gId = graphMap.get(gn.graphId);
        const nId = nodeMap.get(gn.nodeId);
        if (!gId || !nId) return null;
        return {
          ...gn,
          id: `${gId}__${nId}`,
          graphId: gId,
          nodeId: nId,
        };
      })
      .filter(Boolean);
    remapped.edges = localState.edges
      .map((e) => {
        const gId = graphMap.get(e.graphId);
        const fId = nodeMap.get(e.fromNodeId);
        const tId = nodeMap.get(e.toNodeId);
        if (!gId || !fId || !tId) return null;
        return {
          ...e,
          id: PCW.uid('edge'),
          graphId: gId,
          fromNodeId: fId,
          toNodeId: tId,
        };
      })
      .filter(Boolean);

    return remapped;
  }

  function mergeStates(baseState, incomingState) {
    const merged = PCW.normalizeState(baseState);
    COLLECTIONS.forEach((col) => {
      merged[col] = merged[col].concat(incomingState[col]);
    });
    if (!merged.ui.activeDocId && merged.documents[0]) {
      merged.ui.activeDocId = merged.documents[0].id;
    }
    if (!merged.ui.activeGraphId && merged.graphs[0]) {
      merged.ui.activeGraphId = merged.graphs[0].id;
    }
    return PCW.normalizeState(merged);
  }

  function mergeUnsyncedAccountCache(cloudState, localAccountCache) {
    if (!localAccountCache || !PCW.hasAnyUserContent(localAccountCache)) {
      return { merged: cloudState, hasLocalNewer: false };
    }
    const result = PCW.normalizeState(cloudState);
    let hasLocalNewer = false;

    COLLECTIONS.forEach((col) => {
      const cloudMap = new Map(result[col].map((item) => [item.id, item]));
      localAccountCache[col].forEach((localItem) => {
        const cloudItem = cloudMap.get(localItem.id);
        if (!cloudItem || (localItem.updatedAt || 0) > (cloudItem.updatedAt || 0)) {
          cloudMap.set(localItem.id, localItem);
          hasLocalNewer = true;
        }
      });
      result[col] = Array.from(cloudMap.values());
    });

    if ((localAccountCache.ui?.updatedAt || 0) > (result.ui?.updatedAt || 0)) {
      result.ui = localAccountCache.ui;
      hasLocalNewer = true;
    }

    return { merged: PCW.normalizeState(result), hasLocalNewer };
  }

  function promptLocalMigration(userId, cloudState, guestData) {
    return new Promise((resolve) => {
      const cloudHasData = PCW.hasAnyUserContent(cloudState);
      if (!cloudHasData) {
        PCW.openDialog({
          title: '發現本機創作資料',
          message: `偵測到這台裝置的本機空間有 ${guestData.documents.length} 份文件與 ${guestData.graphs.length} 張關聯圖。是否要將這些資料轉移到您的 Google 帳號雲端？`,
          confirmText: '上傳至雲端',
          cancelText: '暫不上傳',
          onConfirm: () => resolve('upload'),
          onCancel: () => resolve('skip'),
        });
      } else {
        PCW.openDialog({
          title: '雲端與本機皆有資料',
          message: `您的 Google 帳號雲端已有資料，且此裝置本機尚有 ${guestData.documents.length} 份文件與 ${guestData.graphs.length} 張關聯圖。請選擇處理方式：`,
          confirmText: '將本機資料合併匯入雲端',
          cancelText: '僅使用雲端資料',
          onConfirm: () => resolve('merge'),
          onCancel: () => resolve('cloudOnly'),
        });
      }
    });
  }

  function attachRealtimeListeners(userId) {
    detachListeners();

    COLLECTIONS.forEach((col) => {
      let isFirst = true;
      const colRef = sdk.collection(db, 'users', userId, col);
      const unsub = sdk.onSnapshot(
        colRef,
        (snapshot) => {
          if (isFirst) {
            isFirst = false;
            return;
          }
          if (snapshot.metadata.hasPendingWrites) {
            return;
          }

          let treeNeedsRefresh = false;
          let graphNeedsRefresh = false;
          let editorNeedsRefresh = false;

          snapshot.docChanges().forEach((change) => {
            const docId = change.doc.id;
            const remoteData = change.type === 'removed' ? null : { id: docId, ...change.doc.data() };
            const currentList = PCW.state[col];
            const idx = currentList.findIndex((item) => item.id === docId);

            if (change.type === 'removed') {
              if (idx !== -1) {
                const localItem = currentList[idx];
                if (col === 'documents' && PCW.writing.isEditingDocument(docId)) {
                  return;
                }
                if (lastSynced[col].get(docId) !== serializeEntity(col, localItem)) {
                  return;
                }
                currentList.splice(idx, 1);
                lastSynced[col].delete(docId);
                if (col === 'folders' || col === 'documents') {
                  treeNeedsRefresh = true;
                  if (col === 'documents' && PCW.state.ui.activeDocId === docId) {
                    PCW.state.ui.activeDocId = PCW.state.documents[0]?.id || null;
                    editorNeedsRefresh = true;
                  }
                } else {
                  graphNeedsRefresh = true;
                }
              }
              return;
            }

            const remoteSerialized = serializeEntity(col, remoteData);
            if (lastSynced[col].get(docId) === remoteSerialized && idx !== -1) {
              return;
            }

            const localItem = idx !== -1 ? currentList[idx] : null;
            if (localItem && (localItem.updatedAt || 0) > (remoteData.updatedAt || 0)) {
              return;
            }

            // 保護正在編輯中的文件：不覆蓋 DOM、不跳動游標
            if (col === 'documents' && PCW.writing.isEditingDocument(docId)) {
              if (localItem && serializeEntity(col, localItem) !== remoteSerialized) {
                lastSynced[col].set(docId, remoteSerialized);
                PCW.writing.notifyRemoteDocConflict(remoteData);
              }
              return;
            }

            if (idx !== -1) {
              currentList[idx] = remoteData;
            } else {
              currentList.push(remoteData);
            }
            lastSynced[col].set(docId, remoteSerialized);

            if (col === 'folders' || col === 'documents') {
              treeNeedsRefresh = true;
              if (col === 'documents' && PCW.state.ui.activeDocId === docId) {
                editorNeedsRefresh = true;
              }
            } else {
              graphNeedsRefresh = true;
            }
          });

          if (treeNeedsRefresh || editorNeedsRefresh || graphNeedsRefresh) {
            PCW.state = PCW.normalizeState(PCW.state);
            PCW.writeCurrentToLocalStorage();
            if (treeNeedsRefresh || editorNeedsRefresh) {
              PCW.writing.refresh({ preserveActiveEditor: true });
            }
            if (graphNeedsRefresh) {
              PCW.graph.refresh();
            }
          }
        },
        (err) => {
          console.error(`監聽 ${col} 同步失敗：`, err);
        }
      );
      unsubscribers.push(unsub);
    });
  }

  async function handleUserSignedIn(user) {
    currentUser = user;
    renderAuthUi();
    PCW.setStatus('載入雲端資料中…', true);

    try {
      // 切換為該使用者的專屬 localStorage 空間
      const localAccountCache = PCW.switchAccountStorage(user.uid);
      const cloudState = await fetchCloudState(user.uid);
      const { merged: baseState, hasLocalNewer } = mergeUnsyncedAccountCache(cloudState, localAccountCache);

      let finalState = baseState;
      let shouldUploadAll = hasLocalNewer;

      const unmigratedGuest = PCW.readUnmigratedLocalDataFor(user.uid);
      if (unmigratedGuest) {
        const choice = await promptLocalMigration(user.uid, cloudState, unmigratedGuest);
        if (choice === 'upload') {
          finalState = PCW.normalizeState(unmigratedGuest);
          shouldUploadAll = true;
          PCW.markGuestDataMigrated(user.uid);
        } else if (choice === 'merge') {
          const remapped = remapLocalDataForMerge(unmigratedGuest);
          finalState = mergeStates(baseState, remapped);
          shouldUploadAll = true;
          PCW.markGuestDataMigrated(user.uid);
        } else {
          PCW.markGuestDataMigrated(user.uid);
        }
      }

      PCW.state = finalState;
      PCW.writeCurrentToLocalStorage();

      if (shouldUploadAll) {
        // 先讓 lastSynced 對齊雲端原本內容，再透過 computePendingOperations 批次上傳差異
        rebuildLastSyncedFromState(cloudState);
        await flushPendingChanges();
      } else {
        rebuildLastSyncedFromState(finalState);
        PCW.setStatus('已同步雲端', false);
      }

      PCW.writing.resetTransientState();
      PCW.graph.resetTransientState();
      PCW.switchView(PCW.state.ui.activeView || 'write');
      PCW.writing.refresh();
      PCW.graph.refresh();

      attachRealtimeListeners(user.uid);
    } catch (err) {
      console.error('載入雲端資料失敗：', err);
      PCW.setStatus('雲端連線失敗（目前顯示本機快取）', false);
      PCW.writing.refresh();
      PCW.graph.refresh();
    }
  }

  function clearMemoryAndResetToGuest() {
    detachListeners();
    currentUser = null;
    lastSynced = createEmptySnapshotMap();
    oversizedWarnedIds.clear();

    PCW.writing.resetTransientState();
    PCW.graph.resetTransientState();
    PCW.switchAccountStorage(null);
    PCW.switchView(PCW.state.ui.activeView || 'write');
    PCW.writing.refresh();
    PCW.graph.refresh();
    renderAuthUi();
    PCW.setStatus('已儲存', false);
  }

  async function signInWithGoogle() {
    if (!isSupportedProtocol()) {
      PCW.openDialog({
        title: '無法在 file:// 模式登入',
        message: 'Google 登入需要透過 http://localhost 或 https:// 網站開啟。請先啟動本機伺服器或部署至 GitHub Pages 後再登入。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    if (!auth || !sdk) {
      PCW.openDialog({
        title: 'Firebase 尚未就緒',
        message: '請確認 firebase-config.js 已填入設定，且網路連線正常。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    els.btnGoogleSignIn.disabled = true;
    const provider = new sdk.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    try {
      await sdk.signInWithPopup(auth, provider);
    } catch (err) {
      if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
        try {
          await sdk.signInWithRedirect(auth, provider);
          return;
        } catch (redirErr) {
          console.error('Google 重新導向登入失敗：', redirErr);
        }
      }
      if (err && err.code !== 'auth/popup-closed-by-user') {
        console.error('Google 登入失敗：', err);
        PCW.openDialog({
          title: 'Google 登入失敗',
          message: `錯誤代碼：${err.code || 'unknown'}。請確認 Firebase Console 的 Authentication 已啟用 Google 登入且將目前網域加入 Authorized domains。`,
          confirmText: '知道了',
          hideCancel: true,
        });
      }
    } finally {
      els.btnGoogleSignIn.disabled = false;
    }
  }

  async function performSignOut() {
    isSigningOut = true;
    try {
      detachListeners();
      await sdk.signOut(auth);
      clearMemoryAndResetToGuest();
    } finally {
      isSigningOut = false;
    }
  }

  async function signOutSafely() {
    if (!currentUser || !auth) return;

    PCW.writeCurrentToLocalStorage();
    if (hasPendingChanges()) {
      PCW.setStatus('正在同步最後變更…', true);
      const ok = await flushPendingChanges();
      if (!ok) {
        PCW.openDialog({
          title: '尚有未上傳的變更',
          message: '無法將最後編輯的資料同步至雲端（可能是網路中斷）。為避免遺失您的創作，已暫停登出並將資料完整保留於本機。\n\n若選擇「仍要登出」，未同步資料仍會安全留在本機此帳號快取中，下次登入同一帳號即可接續同步。',
          confirmText: '重試上傳並登出',
          cancelText: '留在此帳號',
          extraActionText: '仍要登出（保留本機快取）',
          extraActionDanger: true,
          onConfirm: () => {
            signOutSafely();
          },
          onExtraAction: () => {
            performSignOut();
          },
        });
        return;
      }
    }

    await performSignOut();
  }

  function bindUiEvents() {
    els.btnGoogleSignIn.addEventListener('click', signInWithGoogle);
    els.btnSignOut.addEventListener('click', signOutSafely);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && currentUser && hasPendingChanges()) {
        flushPendingChanges();
      }
    });

    global.addEventListener('pagehide', () => {
      if (currentUser && hasPendingChanges()) {
        flushPendingChanges();
      }
    });
  }

  async function init() {
    cacheElements();
    bindUiEvents();
    renderAuthUi();

    if (!isSupportedProtocol() || !hasValidConfig()) {
      return;
    }

    try {
      const [appMod, authMod, fsMod] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-auth.js`),
        import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-firestore.js`),
      ]);

      sdk = {
        ...appMod,
        ...authMod,
        ...fsMod,
      };

      firebaseApp = sdk.initializeApp(global.PCW_FIREBASE_CONFIG);
      auth = sdk.getAuth(firebaseApp);
      // 明確使用預設記憶體快取，不啟用 Firestore 離線持久快取，以降低共用電腦快取隔離風險
      db = sdk.getFirestore(firebaseApp);

      try {
        await sdk.getRedirectResult(auth);
      } catch (redirErr) {
        console.error('處理登入重新導向結果失敗：', redirErr);
      }

      sdk.onAuthStateChanged(auth, (user) => {
        if (isSigningOut) return;
        if (user) {
          handleUserSignedIn(user);
        } else if (currentUser) {
          clearMemoryAndResetToGuest();
        }
      });
    } catch (err) {
      console.error('載入 Firebase SDK 失敗：', err);
      PCW.setStatus('離線模式（僅本機儲存）', false);
    }
  }

  PCW.sync = {
    init,
    isSignedIn: () => Boolean(currentUser),
    getCurrentUser: () => currentUser,
    notifyLocalChange,
    flushPendingChanges,
    hasPendingChanges,
    hasPendingDocChange,
  };
})(window);
