// Google Drive 雲端同步公開設定（僅包含前端 OAuth 2.0 用戶端 ID，不含任何私密金鑰）
// 設定步驟：
// 1. 前往 Google Cloud Console -> API 和服務 -> 啟用「Google Drive API」
// 2. 前往「OAuth 同意畫面」加入範圍：https://www.googleapis.com/auth/drive.file
// 3. 前往「憑證」建立「OAuth 2.0 用戶端 ID（網頁應用程式）」，將網站網址加入「已授權的 JavaScript 來源」
// 4. 將取得的 Client ID（格式如 xxxx.apps.googleusercontent.com）填入下方 googleClientId（亦可直接在網頁介面設定）
window.PCW_CLOUD_CONFIG = {
  googleClientId: '403261669514-d01nse1bk41sork0ns3t57kh4ea81hsv.apps.googleusercontent.com',
  appFolderName: 'PCW_個人創作工作站',
};
