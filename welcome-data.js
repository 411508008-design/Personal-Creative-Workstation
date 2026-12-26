(function (global) {
  'use strict';

  const PCW = (global.PCW = global.PCW || {});

  const BASE_ROOT_FOLDER_NAME = '歡迎使用 PCW';
  const SUB_FOLDER_NAME = '範例設定集';
  const BASE_GRAPH_TITLE = '範例關聯圖';

  function pickUniqueName(baseName, existingNamesSet) {
    if (!existingNamesSet || !existingNamesSet.has(baseName)) {
      return baseName;
    }
    let idx = 2;
    while (existingNamesSet.has(`${baseName} (${idx})`)) {
      idx += 1;
    }
    return `${baseName} (${idx})`;
  }

  function buildDoc01Welcome() {
    return [
      '# 歡迎來到個人創作工作站（PCW）',
      '',
      '這裡是一個**本機優先、免註冊、離線也能隨時使用**的寫作與脈絡整理空間。你可以用多層資料夾管理文件，並將想法與文件在視覺化關聯圖上自由串聯。',
      '',
      '> 這份歡迎資料夾與「範例關聯圖」皆是一般資料，你可以直接修改試玩，也可以隨時整包刪除開始自己的工作。',
      '',
      '## 30 秒介面導覽',
      '',
      '- **左側文件庫**：管理多層資料夾與文件，上方搜尋框可即時檢索所有文件的**標題與內文**。',
      '- **中央編輯區**：支援輕量 Markdown 即時語法高亮、單篇獨立復原紀錄與**專注模式**。',
      '- **頂部 Writing ／ Graph 分頁**：隨時在「文字寫作」與「視覺化關聯圖」兩個工作區之間切換。',
      '- **右上角工具列**：可切換亮色／深色主題、從「**備份**」匯出入 JSON 備份檔或還原本機快照，亦可選用「**連結雲端硬碟**」透過自己的 Google Drive 跨裝置同步。',
      '',
      '## 建議體驗順序',
      '',
      '- 點選左側 **02｜寫作與文件管理教學**，實際試試文字格式快捷鍵與資料夾操作。',
      '- 點選左側 **03｜關聯圖與備份同步教學**，了解節點與雲端備份機制。',
      '- 點擊頂部導覽列的 **Graph** 分頁，開啟預先建好的「**範例關聯圖**」，點選紫色的文件節點體驗一鍵跳回對應文件。',
      '',
      '若日後刪除了這組教學範例，隨時可點擊右上角「**備份 ▸ 重新載入教學範例…**」重新取回（不會覆蓋你既有的任何資料）。',
    ].join('\n');
  }

  function buildDoc02WritingGuide() {
    return [
      '# 寫作與文件管理教學',
      '',
      'PCW 編輯器採用即時語法高亮設計，保留純文字的輕快手感，同時提供清楚的層次視覺。你可以直接在下方段落動手修改看看效果：',
      '',
      '## 常用 Markdown 語法示範',
      '',
      '- 輸入井字號加空白可建立標題（如上方的 `# 標題 1` 與 `## 標題 2`）',
      '- 行內強調支援 **粗體文字**、*斜體文字* 以及 ***粗斜體文字***',
      '- 以減號 `- ` 或星號 `* ` 開頭可建立像這樣的項目清單',
      '',
      '> 以大於符號 `> ` 開頭可建立引用段落，適合用來標註摘要、備忘或重點提示。',
      '',
      '你也可以選取文字後點擊上方工具列按鈕，或直接使用快捷鍵：**Ctrl+B**（粗體）、**Ctrl+I**（斜體）。點擊工具列的「**內文**」可移除行首標題／清單／引用符號並保留行內粗斜體；「**清除格式**」則會移除選取段落的所有語法標記。',
      '',
      '## 資料夾與文件操作',
      '',
      '- **快速新增**：將滑鼠移到左側任一資料夾列上，點擊右側浮現的 **+頁** 可直接在該資料夾新增文件，點擊 **+夾** 可建立子資料夾。',
      '- **更多管理選單**：點擊資料夾或文件列右側的 **⋯**（電腦版亦可按**右鍵**，手機／平板可**長按**），即可重新命名、移動位置或刪除。',
      '- **獨立復原紀錄**：每篇文件皆有各自獨立的 **↶ 復原 (Ctrl+Z)** 與 **↷ 重作 (Ctrl+Y)** 歷史，切換文件不會互相干擾。',
      '- **專注模式**：在桌面瀏覽器點擊右上角「**專注模式**」可隱藏側邊欄沉浸寫作，按 **Esc** 即可退出。',
    ].join('\n');
  }

  function buildDoc03GraphAndSyncGuide() {
    return [
      '# 關聯圖與備份同步教學',
      '',
      '點擊畫面頂部的 **Graph** 分頁，即可切換至關聯圖工作區，並查看隨附的「**範例關聯圖**」。',
      '',
      '## 節點與文件連結',
      '',
      '- **文件節點（▤）**：直接綁定 Writing 工作區中的某篇文件。點選節點後，可在右側資訊面板（或右鍵／長按選單）點擊「**開啟關聯文件**」，立刻跳回該篇文章閱讀或編輯。',
      '- **獨立節點（◇）**：不需綁定文件，適合用來放置任何抽象概念、項目或尚未成文的想法。',
      '- **節點備註與色票**：選取節點後可在右側面板設定顏色與補充說明，說明前兩行會直接預覽顯示在畫布節點卡片上。',
      '- **跨圖共用節點**：點擊左側「**＋ 加入既有節點**」，可將同一顆節點放進多張不同的關聯圖中；名稱、顏色與說明會自動同步，而在各張圖上的擺放座標則各自獨立。',
      '',
      '## 建立與編輯連線',
      '',
      '- 點擊左側「**⌁ 建立連線**」（或在節點上按右鍵／長按選擇「從此節點建立連線」），再點選目標節點即可連線。',
      '- 每條連線皆可自訂**關係名稱**、**箭頭方向**（單向 →、雙向 ↔、無箭頭 —）、**線條樣式**（實線、虛線、點線）與**顏色**。',
      '- **同節點多條連線**：同一對節點之間可以建立兩條以上的連線，畫布會自動計算弧線錯開，不會重疊。',
      '- **畫布瀏覽**：拖曳空白處可平移，滾輪（或手機雙指）可縮放；點擊右上角「**置中**」可一鍵將全部節點縮放置中於畫面。',
      '',
      '## 本機儲存、備份與雲端同步',
      '',
      '- **自動存檔**：所有變更都會即時儲存在此瀏覽器的本地資料庫（IndexedDB），無網路也能正常運作。',
      '- **JSON 備份與本機快照**：養成定期點擊右上角「**備份 ▸ 匯出完整 JSON 備份檔**」的習慣；系統在匯入或跨裝置合併前也會自動建立本機安全快照供隨時還原。',
      '- **Google Drive 選用同步**：點擊右上角「**連結雲端硬碟**」，可將資料增量同步至你個人的 Google Drive 專屬資料夾，支援多裝置雙向合併、離線衝突自動另存副本保護，以及單篇文件的雲端「**歷史版本**」回檔。',
    ].join('\n');
  }

  function buildSampleDocA() {
    return [
      '# 範例文件 A',
      '',
      '這是一份位於子資料夾「**範例設定集**」內的中性範例文件，用來示範**多層資料夾整理**以及**與關聯圖雙向串聯**的效果。',
      '',
      '## 結構化紀錄示範',
      '',
      '- **項目代號**：A',
      '- **關聯對象**：與「範例文件 B」為雙向關聯，並與「節點 C」之間示範同節點多條連線',
      '- **狀態備忘**：*可直接修改本頁標題與內容，或刪除此範例*',
      '',
      '> 試試看：點擊頂部導覽列的 **Graph** 分頁，在「範例關聯圖」點選紫色的 **範例文件 A** 或 **範例文件 B** 節點，再按右側面板的「**開啟關聯文件**」即可一鍵跳轉回來。',
    ].join('\n');
  }

  function buildSampleDocB() {
    return [
      '# 範例文件 B',
      '',
      '這是「**範例設定集**」子資料夾中的第二份中性範例文件，同樣已綁定至「**範例關聯圖**」中的文件節點。',
      '',
      '## 你可以嘗試的操作',
      '',
      '- 在上方標題欄修改這份文件的名稱，再切到 **Graph** 分頁觀察文件節點的關聯標題顯示。',
      '- 點擊本頁右上角的「**移動**」按鈕，試著把這份文件移到其他資料夾或根目錄。',
      '- 在左上角搜尋框輸入 `雙向關聯` 或 `範例文件`，體驗跨資料夾的標題與內文即時搜尋。',
    ].join('\n');
  }

  function createWelcomeWorkspace(options) {
    const opts = options || {};
    const existingRootFolderNames = new Set();
    const existingGraphTitles = new Set();

    if (opts.existingState) {
      (opts.existingState.folders || []).forEach((f) => {
        if (!f.parentId && f.name) existingRootFolderNames.add(f.name.trim());
      });
      (opts.existingState.graphs || []).forEach((g) => {
        if (g.title) existingGraphTitles.add(g.title.trim());
      });
    }

    const rootFolderName = pickUniqueName(BASE_ROOT_FOLDER_NAME, existingRootFolderNames);
    const graphTitle = pickUniqueName(BASE_GRAPH_TITLE, existingGraphTitles);

    const rootFolderId = PCW.uid('folder');
    const subFolderId = PCW.uid('folder');

    const doc01Id = PCW.uid('doc');
    const doc02Id = PCW.uid('doc');
    const doc03Id = PCW.uid('doc');
    const docAId = PCW.uid('doc');
    const docBId = PCW.uid('doc');

    const graphId = PCW.uid('graph');
    const nodeAId = PCW.uid('node');
    const nodeBId = PCW.uid('node');
    const nodeCId = PCW.uid('node');
    const nodeDId = PCW.uid('node');

    const ts = () => PCW.nextTimestamp();

    const folders = [
      {
        id: rootFolderId,
        name: rootFolderName,
        parentId: null,
        updatedAt: ts(),
      },
      {
        id: subFolderId,
        name: SUB_FOLDER_NAME,
        parentId: rootFolderId,
        updatedAt: ts(),
      },
    ];

    const documents = [
      {
        id: doc01Id,
        title: '01｜歡迎與介面導覽',
        folderId: rootFolderId,
        contentMarkdown: buildDoc01Welcome(),
        updatedAt: ts(),
      },
      {
        id: doc02Id,
        title: '02｜寫作與文件管理教學',
        folderId: rootFolderId,
        contentMarkdown: buildDoc02WritingGuide(),
        updatedAt: ts(),
      },
      {
        id: doc03Id,
        title: '03｜關聯圖與備份同步教學',
        folderId: rootFolderId,
        contentMarkdown: buildDoc03GraphAndSyncGuide(),
        updatedAt: ts(),
      },
      {
        id: docAId,
        title: '範例文件 A',
        folderId: subFolderId,
        contentMarkdown: buildSampleDocA(),
        updatedAt: ts(),
      },
      {
        id: docBId,
        title: '範例文件 B',
        folderId: subFolderId,
        contentMarkdown: buildSampleDocB(),
        updatedAt: ts(),
      },
    ];

    const graphs = [
      {
        id: graphId,
        title: graphTitle,
        panX: 0,
        panY: 0,
        zoom: 1,
        updatedAt: ts(),
      },
    ];

    const nodes = [
      {
        id: nodeAId,
        type: 'document',
        documentId: docAId,
        name: '範例文件 A',
        note: '點選此節點後，可從右側面板點擊「開啟關聯文件」直接跳回對應文章。',
        color: '#7c5cbf',
        updatedAt: ts(),
      },
      {
        id: nodeBId,
        type: 'document',
        documentId: docBId,
        name: '範例文件 B',
        note: '文件節點會與 Writing 文件保持連結；在畫布上可自由拖曳排列位置。',
        color: '#7c5cbf',
        updatedAt: ts(),
      },
      {
        id: nodeCId,
        type: 'independent',
        documentId: null,
        name: '節點 C',
        note: '獨立節點不需綁定文件，適合直接放置概念、項目或待整理的想法。',
        color: '#3867d6',
        updatedAt: ts(),
      },
      {
        id: nodeDId,
        type: 'independent',
        documentId: null,
        name: '節點 D',
        note: '可在右側面板修改名稱、切換色票或補充備註（前兩行會預覽於卡片上）。',
        color: '#20966a',
        updatedAt: ts(),
      },
    ];

    const graphNodes = [
      {
        id: `${graphId}__${nodeAId}`,
        graphId,
        nodeId: nodeAId,
        x: 90,
        y: 70,
        updatedAt: ts(),
      },
      {
        id: `${graphId}__${nodeCId}`,
        graphId,
        nodeId: nodeCId,
        x: 470,
        y: 70,
        updatedAt: ts(),
      },
      {
        id: `${graphId}__${nodeBId}`,
        graphId,
        nodeId: nodeBId,
        x: 90,
        y: 300,
        updatedAt: ts(),
      },
      {
        id: `${graphId}__${nodeDId}`,
        graphId,
        nodeId: nodeDId,
        x: 470,
        y: 300,
        updatedAt: ts(),
      },
    ];

    const edges = [
      {
        id: PCW.uid('edge'),
        graphId,
        fromNodeId: nodeAId,
        toNodeId: nodeCId,
        label: '單向關聯',
        direction: 'forward',
        color: '#3867d6',
        style: 'solid',
        updatedAt: ts(),
      },
      {
        id: PCW.uid('edge'),
        graphId,
        fromNodeId: nodeCId,
        toNodeId: nodeAId,
        label: '同節點多條連線（虛線）',
        direction: 'forward',
        color: '#d97706',
        style: 'dashed',
        updatedAt: ts(),
      },
      {
        id: PCW.uid('edge'),
        graphId,
        fromNodeId: nodeAId,
        toNodeId: nodeBId,
        label: '雙向關聯',
        direction: 'both',
        color: '#7c5cbf',
        style: 'solid',
        updatedAt: ts(),
      },
      {
        id: PCW.uid('edge'),
        graphId,
        fromNodeId: nodeBId,
        toNodeId: nodeDId,
        label: '延伸項目',
        direction: 'forward',
        color: '#20966a',
        style: 'solid',
        updatedAt: ts(),
      },
      {
        id: PCW.uid('edge'),
        graphId,
        fromNodeId: nodeCId,
        toNodeId: nodeDId,
        label: '無方向點線',
        direction: 'none',
        color: '#667085',
        style: 'dotted',
        updatedAt: ts(),
      },
    ];

    return PCW.normalizeState({
      folders,
      documents,
      graphs,
      nodes,
      graphNodes,
      edges,
      ui: {
        activeView: 'write',
        activeDocId: doc01Id,
        activeGraphId: graphId,
        collapsedFolderIds: [],
        updatedAt: ts(),
      },
    });
  }

  function buildWelcomeBaseline(state) {
    if (!state || typeof PCW.serializeEntityForDiff !== 'function') return null;
    const cols = PCW.COLLECTIONS || ['folders', 'documents', 'graphs', 'nodes', 'graphNodes', 'edges'];
    const entities = {};
    let totalCount = 0;

    cols.forEach((col) => {
      const mapObj = {};
      (state[col] || []).forEach((item) => {
        if (item && item.id) {
          mapObj[item.id] = PCW.serializeEntityForDiff(col, item);
          totalCount += 1;
        }
      });
      entities[col] = mapObj;
    });

    if (totalCount === 0) return null;
    return {
      version: 1,
      createdAt: Date.now(),
      entities,
    };
  }

  function isUntouchedWelcomeWorkspace(state, baseline) {
    if (!state || !baseline || typeof baseline !== 'object' || !baseline.entities) {
      return false;
    }
    if (typeof PCW.serializeEntityForDiff !== 'function') return false;

    const cols = PCW.COLLECTIONS || ['folders', 'documents', 'graphs', 'nodes', 'graphNodes', 'edges'];
    let totalBaselineCount = 0;

    for (const col of cols) {
      const list = Array.isArray(state[col]) ? state[col] : [];
      const baseMap = baseline.entities[col] || {};
      const baseKeys = Object.keys(baseMap);
      totalBaselineCount += baseKeys.length;

      if (list.length !== baseKeys.length) {
        return false;
      }
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        if (!item || !Object.prototype.hasOwnProperty.call(baseMap, item.id)) {
          return false;
        }
        if (baseMap[item.id] !== PCW.serializeEntityForDiff(col, item)) {
          return false;
        }
      }
    }

    return totalBaselineCount > 0;
  }

  PCW.welcome = {
    createWelcomeWorkspace,
    buildWelcomeBaseline,
    isUntouchedWelcomeWorkspace,
  };
})(window);
