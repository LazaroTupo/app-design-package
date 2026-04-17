import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { executePipeline } from './adapter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1000,
        height: 750,
        title: "Motor Empaquetador Industrial",
        backgroundColor: '#0f172a', // Tailwind slate-900 oscuro
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });

    // Capturar console.log de todo el proceso de node para inyectarlo al frontend
    const originalLog = console.log;
    const originalError = console.error;

    console.log = function(...args) {
        if (mainWindow) mainWindow.webContents.send('console-msg', args.join(' '));
        originalLog.apply(console, args);
    };

    console.error = function(...args) {
        if (mainWindow) mainWindow.webContents.send('console-error', args.join(' '));
        originalError.apply(console, args);
    };

    mainWindow.loadFile(path.join(__dirname, 'gui', 'index.html'));
    
    // Quitar la barra de menús habitual de windows
    mainWindow.setMenuBarVisibility(false);
}

app.whenReady().then(() => {
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

// Canal seguro de ejecución
ipcMain.handle('run-pipeline', async () => {
    try {
        await executePipeline();
        return { success: true };
    } catch (error) {
        return { success: false, message: error.message };
    }
});

// Canal para leer config actual
ipcMain.handle('get-config', () => {
    try {
        const configPath = path.join(__dirname, 'config.json');
        return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch(e) {
        return { inputFolder: './inputs', outputFolder: './outputs' };
    }
});

// Canal para seleccionar Entrada (UN ARCHIVO)
ipcMain.handle('select-input-file', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Seleccionar Archivo Específico',
        properties: ['openFile'],
        filters: [{ name: 'Photoshop', extensions: ['psb', 'psd'] }]
    });
    if (canceled || filePaths.length === 0) return null;
    
    // Guardar automáticamente
    const configPath = path.join(__dirname, 'config.json');
    let cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    cfg.inputFolder = filePaths[0];
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
    
    return filePaths[0];
});

// Canal para seleccionar Entrada (UNA CARPETA ENTETA)
ipcMain.handle('select-input-dir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Seleccionar Carpeta de Entrada',
        properties: ['openDirectory']
    });
    if (canceled || filePaths.length === 0) return null;
    
    // Guardar automáticamente
    const configPath = path.join(__dirname, 'config.json');
    let cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    cfg.inputFolder = filePaths[0];
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
    
    return filePaths[0];
});

// Canal para seleccionar Salida (Directorio de Guardado TIF)
ipcMain.handle('select-output', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Seleccionar Carpeta Destino',
        properties: ['openDirectory']
    });
    if (canceled || filePaths.length === 0) return null;
    
    // Guardar automáticamente
    const configPath = path.join(__dirname, 'config.json');
    let cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    cfg.outputFolder = filePaths[0];
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
    
    return filePaths[0];
});
