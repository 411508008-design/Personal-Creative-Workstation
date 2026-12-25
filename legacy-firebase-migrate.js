(function (global) {
  'use strict';

  const PCW = (global.PCW = global.PCW || {});
  const SDK_VERSION = '11.6.0';
  const COLLECTIONS = ['folders', 'documents', 'graphs', 'nodes', 'graphNodes', 'edges'];

  async function runOneTimeFirebaseMigration() {
    if (!global.navigator.onLine) {
      PCW.openDialog({
        title: '目前處於離線狀態',
        message: '請先連線至網際網路，才能從舊版 Firebase 雲端拉取並備份歷史資料。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    const cfg = global.PCW_FIREBASE_CONFIG;
    if (!cfg || !cfg.apiKey || !cfg.projectId) {
      PCW.openDialog({
        title: '舊版 Firebase 設定已移除',
        message: '偵測不到 firebase-config.js（可能已完成遷移並移除舊版 Firebase 依賴）。若您手邊有先前匯出的 .json 備份檔，請改用「備份管理 → 匯入 JSON 備份」。',
        confirmText: '知道了',
        hideCancel: true,
      });
      return;
    }

    PCW.setStatus('載入舊版 Firebase 遷移工具…', true);

    try {
      const [appMod, authMod, fsMod] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-auth.js`),
        import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-firestore.js`),
      ]);

      const appName = 'pcw-legacy-migrator';
      const existingApp = appMod.getApps().find((a) => a.name === appName);
      const fbApp = existingApp || appMod.initializeApp(cfg, appName);
      const auth = authMod.getAuth(fbApp);
      const db = fsMod.getFirestore(fbApp);

      let user = auth.currentUser;
      if (!user) {
        const provider = new authMod.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        const cred = await authMod.signInWithPopup(auth, provider);
        user = cred.user;
      }

      if (!user) {
        PCW.setStatus('已儲存（本機）', false);
        return;
      }

      PCW.setStatus('正在讀取並備份舊版雲端資料…', true);

      const snaps = await Promise.all([
        ...COLLECTIONS.map((col) => fsMod.getDocs(fsMod.collection(db, 'users', user.uid, col))),
        fsMod.getDoc(fsMod.doc(db, 'users', user.uid, 'meta', 'preferences')),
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

      const cloudState = PCW.normalizeState(raw);
      if (!PCW.hasAnyUserContent(cloudState)) {
        await authMod.signOut(auth).catch(() => {});
        PCW.setStatus('已儲存（本機）', false);
        PCW.openDialog({
          title: '舊版 Firebase 帳號無資料',
          message: `帳號「${user.email || user.displayName || user.uid}」在舊版 Firebase 雲端中沒有任何文件或關聯圖資料。`,
          confirmText: '知道了',
          hideCancel: true,
        });
        return;
      }

      // 1. 自動下載一份舊版 Firebase 完整 JSON 備份檔到使用者裝置
      const backupFileName = PCW.storage.exportJsonBackup(
        'pcw-firebase-legacy-backup',
        cloudState,
        `legacy-firebase:${user.email || user.uid}`
      );

      // 2. 在本機 IndexedDB 建立匯入前快照，接著將舊版雲端資料合併匯入 IndexedDB
      await PCW.storage.createBackupSnapshot('匯入舊版 Firebase 雲端資料前備份');
      await PCW.storage.replaceOrMergeWorkspace(cloudState, 'merge');
      await PCW.storage.saveAppMeta({
        migratedFromFirebaseAt: Date.now(),
        upgradeNoticeDismissed: true,
      });

      // 3. 登出並清理一次性 Firebase 連線
      await authMod.signOut(auth).catch(() => {});

      if (PCW.hideUpgradeBanner) PCW.hideUpgradeBanner();
      if (PCW.writing && PCW.writing.refresh) PCW.writing.refresh();
      if (PCW.graph && PCW.graph.refresh) PCW.graph.refresh();
      PCW.setStatus('舊版資料已遷移至本機', false);

      PCW.openDialog({
        title: 'Firebase 資料備份與遷移完成',
        message:
          `已從舊版 Firebase 帳號（${user.email || user.displayName}）完整匯入至本地 IndexedDB：\n` +
          `• 資料夾：${cloudState.folders.length} 個\n` +
          `• 文件：${cloudState.documents.length} 篇\n` +
          `• 關聯圖：${cloudState.graphs.length} 張（共 ${cloudState.nodes.length} 個節點、${cloudState.edges.length} 條連線）\n\n` +
          `同時已自動為您下載備份檔「${backupFileName}」。確認所有內容無誤後，您即可連結 Google Drive 進行新版同步！`,
        confirmText: '完成',
        hideCancel: true,
      });
    } catch (err) {
      PCW.setStatus('已儲存（本機）', false);
      if (err && err.code === 'auth/popup-closed-by-user') return;
      console.error('一次性 Firebase 資料遷移失敗：', err);
      PCW.openDialog({
        title: '讀取舊版 Firebase 失敗',
        message: `無法連線讀取舊版 Firebase 資料（${err.code || err.message || '未知錯誤'}）。請確認網路正常且透過 http/https 開啟網頁。`,
        confirmText: '知道了',
        hideCancel: true,
      });
    }
  }

  PCW.runOneTimeFirebaseMigration = runOneTimeFirebaseMigration;
})(window);
