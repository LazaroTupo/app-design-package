import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { executePipeline } from './adapter.js';

// Incrementar el límite de RAM de V8 a 6GB para permitir archivos PSB/PSD gigantes (> 2GB)
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=6144');

// Estabilidad en Linux: evita el crash GLib g_object_ref/unref (SIGTRAP) al cerrar la ventana.
// Causado por un conflicto entre Electron v41 y GTK/D-Bus en ciertas distros Linux.
if (process.platform === 'linux') {
    app.disableHardwareAcceleration();  // elimina la ruta GPU → GLib que causa el SIGTRAP
    app.commandLine.appendSwitch('disable-gpu');
    app.commandLine.appendSwitch('disable-features', 'GlobalMediaControls,MediaRouter');
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1000,
        height: 940,
        title: "Empaquetador de Diseños",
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

    console.log = function (...args) {
        if (mainWindow) mainWindow.webContents.send('console-msg', args.join(' '));
        originalLog.apply(console, args);
    };

    console.error = function (...args) {
        if (mainWindow) mainWindow.webContents.send('console-error', args.join(' '));
        originalError.apply(console, args);
    };

    mainWindow.loadFile(path.join(__dirname, 'gui', 'index.html'));

    // Quitar la barra de menús habitual de windows
    mainWindow.setMenuBarVisibility(false);
}

// Utilitario para el canal de configuración segura en APPDATA
function getUserConfigPath() {
    return path.join(app.getPath('userData'), 'config.json');
}

function ensureConfigExists() {
    const userPath = getUserConfigPath();
    if (!fs.existsSync(userPath)) {
        try {
            const fallback = fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8');
            fs.writeFileSync(userPath, fallback);
        } catch (e) {
            fs.writeFileSync(userPath, JSON.stringify({ inputFolder: '', outputFolder: '', dpi: 300, sourceDpi: 72, maxWidthCm: 57, gapCm: 1, maxSizeMB: 270, inputFiles: [], headerHeightCm: 5, downscaleStep: 0.05, pipelineType: 'unificado' }, null, 2));
        }
    }
}

app.whenReady().then(() => {
    ensureConfigExists();
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

// Cierre limpio: destruir ventana activa y forzar exit del proceso completo
// (Evita que Windows bloquee archivos de la carpeta tras cerrar la app)
app.on('before-quit', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.removeAllListeners('close');
        mainWindow.destroy();
    }
});

app.on('window-all-closed', () => {
    app.quit();
    // Forzar la salida del proceso en 500ms por si algun handler interno lo demora
    setTimeout(() => process.exit(0), 500);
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
        return JSON.parse(fs.readFileSync(getUserConfigPath(), 'utf8'));
    } catch (e) {
        return { inputFolder: '', outputFolder: '' };
    }
});

// Canal para seleccionar entrada por CARPETA (todos los PSB/PSD dentro)
ipcMain.handle('select-input-dir', async () => {
    const configPath = getUserConfigPath();
    let cfg = { inputFolder: '' };
    if (fs.existsSync(configPath)) {
        try { cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { }
    }

    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Seleccionar Carpeta de Entrada',
        defaultPath: fs.existsSync(cfg.inputFolder) ? cfg.inputFolder : undefined,
        properties: ['openDirectory']
    });
    if (canceled || filePaths.length === 0) return null;

    cfg.inputFolder = filePaths[0];
    cfg.inputFiles = [];
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));

    return { isSingleDir: true, folder: filePaths[0], files: [] };
});

// Canal para seleccionar entrada por ARCHIVOS específicos (uno o múltiples)
ipcMain.handle('select-input-files', async () => {
    const configPath = getUserConfigPath();
    let cfg = { inputFolder: '' };
    if (fs.existsSync(configPath)) {
        try { cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { }
    }

    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Seleccionar Archivo(s) de Entrada',
        defaultPath: fs.existsSync(cfg.inputFolder) ? cfg.inputFolder : undefined,
        properties: ['openFile', 'multiSelections'],
        filters: [
            { name: 'Photoshop (PSB, PSD)', extensions: ['psb', 'psd'] },
            { name: 'Todos los archivos', extensions: ['*'] }
        ]
    });
    if (canceled || filePaths.length === 0) return null;

    cfg.inputFolder = path.dirname(filePaths[0]);
    cfg.inputFiles = filePaths;
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));

    return { isSingleDir: false, folder: cfg.inputFolder, files: filePaths };
});

// Canal para seleccionar Salida (Directorio de Guardado TIF)
ipcMain.handle('select-output', async () => {
    const configPath = getUserConfigPath();
    let cfg = { outputFolder: '' };
    if (fs.existsSync(configPath)) {
        try { cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { }
    }

    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Seleccionar Carpeta Destino',
        defaultPath: fs.existsSync(cfg.outputFolder) ? cfg.outputFolder : undefined,
        properties: ['openDirectory']
    });
    if (canceled || filePaths.length === 0) return null;

    // Guardar automáticamente
    cfg.outputFolder = filePaths[0];
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));

    return filePaths[0];
});

// Canal para guardar configuración avanzada del motor desde la GUI
ipcMain.handle('save-config', (_, updates) => {
    const configPath = getUserConfigPath();
    let cfg = {};
    try { cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { }

    // Mergear solo los campos que vienen del panel (no tocar rutas)
    const allowed = ['dpi', 'sourceDpi', 'maxWidthCm', 'gapCm', 'maxSizeMB', 'headerHeightCm', 'downscaleStep', 'pipelineType', 'nodeRamMB'];
    for (const key of allowed) {
        if (updates[key] !== undefined) cfg[key] = updates[key];
    }

    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
    return true;
});

