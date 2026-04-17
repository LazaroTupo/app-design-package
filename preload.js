const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    runPipeline: () => ipcRenderer.invoke('run-pipeline'),
    getConfig: () => ipcRenderer.invoke('get-config'),
    selectInputFile: () => ipcRenderer.invoke('select-input-file'),
    selectInputDir: () => ipcRenderer.invoke('select-input-dir'),
    selectOutput: () => ipcRenderer.invoke('select-output'),
    onConsoleMsg: (callback) => ipcRenderer.on('console-msg', (_event, value) => callback(value)),
    onConsoleError: (callback) => ipcRenderer.on('console-error', (_event, value) => callback(value))
});
