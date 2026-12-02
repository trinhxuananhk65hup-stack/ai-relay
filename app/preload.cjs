// Cầu nối an toàn giữa giao diện và tiến trình chính.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const names = [
  'state', 'addAccount', 'updateAccount', 'removeAccount', 'createProject', 'updateProject', 'removeProject', 'readDocs',
  'pickFolder', 'addFiles', 'copy', 'handoffPrompt', 'resumePrompt', 'startMove', 'pasteHandoff', 'autoDigest',
  'completeMove', 'cancelMove', 'openFolder', 'openFiles', 'openDoc', 'openHome', 'openAiApp', 'installBridge',
  'updateSettings', 'runDailyNow', 'autoSaveNow', 'setLinks', 'openShared', 'setNearLimit', 'autoHandoff', 'accessibility', 'openAccessibility', 'testPaste', 'sendResume', 'pressSend', 'saveApp', 'resetApp',
  'markSeen', 'listTasks', 'addTask', 'setTaskDone', 'editTask', 'removeTask', 'addMilestone', 'folderReport', 'addFolder', 'removeFolder',
  'setPrimaryFolder', 'openProjectFolder', 'revealFile', 'replaceFolder',
  'listTools', 'toolMeta', 'saveTool', 'removeTool', 'setToolEnabled', 'setToolStatus', 'setToolOrder', 'setApiKey',
  'permissions', 'openPermission', 'testAutomation', 'relaunchApp', 'stopAll',
  'listJobs', 'createJob', 'approveJob', 'cancelJob', 'retryJob', 'submitJobText', 'submitJobFiles', 'copyJobPrompt',
  'listAssets', 'assetPreview', 'revealPath', 'openPath',
  'listTemplates', 'fileDiff', 'revertCheckpoint',
  'listThreads', 'createThread', 'readThread', 'sendThread', 'smartSend', 'interruptThread', 'clearThreadQueue', 'setRouting', 'setAutopilot', 'submitThreadReply', 'changeThreadTool', 'renameThread', 'markThreadSeen', 'setThreadResult', 'mergeThread', 'discardWorktree', 'archiveThread', 'collectResults', 'exportResults',
  'readChat', 'sendChat', 'setOrchestrator', 'setAutoContinue', 'acceptSwitch', 'dismissSwitch',
  'backupSettings', 'addBackupTarget', 'removeBackupTarget', 'setBackupOptions', 'backupNow', 'syncBackupTarget', 'history', 'projectAt', 'restoreProjectAt', 'restoreFrom',
  'listLibrary', 'saveLibraryItem', 'deleteLibraryItem', 'importLibraryFile', 'extractLibraryFromProject', 'setProjectLibrary', 'applyLibraryToProjects', 'openLibraryFile',
  'linkedFiles', 'copyLinkedFile', 'openLinkedPath',
  'importChatPrompt', 'sendImportPromptToApp', 'importFromMarkdown', 'discoverLocalSessions', 'importLocalSession', 'importFromFolder', 'cloneProject', 'setAccountTokenState',
  'listApiKeys', 'saveApiKey', 'setApiKeyState', 'setDefaultApiKey', 'removeApiKey', 'copyApiKey', 'revealApiKey',
  'syncProjectFolder', 'openWorkdirProgress',
  'defaultWorkspaceRoot', 'pickImportFiles', 'scanRecentDownloads', 'ingestProjectFiles',
  'trackImportWait', 'dismissActivity', 'clearDoneActivities',
];

const api = {};
for (const n of names) {
  api[n] = async (arg) => {
    const r = await ipcRenderer.invoke(`relay:${n}`, arg);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  };
}
api.onChanged = (cb) => ipcRenderer.on('relay:changed', () => cb());
// Đường dẫn thật của file kéo-thả vào cửa sổ (để nộp kết quả việc con).
api.pathForFile = (file) => {
  try {
    return webUtils.getPathForFile(file);
  } catch {
    return null;
  }
};

contextBridge.exposeInMainWorld('relay', api);
