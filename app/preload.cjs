// Cầu nối an toàn giữa giao diện và tiến trình chính.
const { contextBridge, ipcRenderer } = require('electron');

const names = [
  'state', 'addAccount', 'updateAccount', 'removeAccount', 'createProject', 'updateProject', 'removeProject', 'readDocs',
  'pickFolder', 'addFiles', 'copy', 'handoffPrompt', 'resumePrompt', 'startMove', 'pasteHandoff', 'autoDigest',
  'completeMove', 'cancelMove', 'openFolder', 'openFiles', 'openDoc', 'openHome', 'openAiApp', 'installBridge',
  'updateSettings', 'runDailyNow', 'autoSaveNow', 'setLinks', 'openShared', 'setNearLimit', 'autoHandoff', 'accessibility', 'openAccessibility', 'testPaste', 'sendResume', 'pressSend', 'saveApp', 'resetApp',
  'markSeen', 'listTasks', 'addTask', 'setTaskDone', 'editTask', 'removeTask', 'addMilestone', 'folderReport', 'addFolder', 'removeFolder',
  'setPrimaryFolder', 'openProjectFolder', 'revealFile',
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

contextBridge.exposeInMainWorld('relay', api);
