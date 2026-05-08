/**
 * config-path.js
 * Resuelve la ruta del config.json de forma cross-platform.
 * Funciona tanto dentro de Electron como en modo standalone (node pipeline.js).
 *
 * Prioridad de búsqueda:
 *   1. Si corre dentro de Electron → usa app.getPath('userData')
 *        Windows : %APPDATA%\MotorEmpaquetador\config.json
 *        Linux   : ~/.config/MotorEmpaquetador/config.json
 *   2. Si corre como script Node.js directo → usa la carpeta raíz del proyecto
 */

import path from 'path';
import fs from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

/** Ruta del config.json en la raíz del proyecto (siempre disponible). */
const PROJECT_CONFIG = path.join(__dirname, 'config.json');

/**
 * Detecta si el proceso actual es Electron (main process).
 * En el renderer el módulo 'electron' existe pero app puede no estar listo.
 */
function isElectronMain() {
    return (
        typeof process !== 'undefined' &&
        process.versions?.electron != null &&
        process.type === 'browser'   // 'browser' = proceso principal de Electron
    );
}

/**
 * Devuelve la ruta absoluta al config.json activo.
 *
 * En Electron main:  userData/config.json  (cross-platform automático por Electron)
 * En Node CLI:       <proyecto>/config.json
 */
export function getConfigPath() {
    if (process.env.CONFIG_OVERRIDE_PATH) {
        return process.env.CONFIG_OVERRIDE_PATH;
    }

    if (isElectronMain()) {
        const require = createRequire(import.meta.url);
        try {
            const { app } = require('electron');
            return path.join(app.getPath('userData'), 'config.json');
        } catch {
            // Si electron no está disponible por alguna razón, caemos al fallback
        }
    }
    return PROJECT_CONFIG;
}

/**
 * Lee y parsea el config.json.
 * Si el archivo de usuario (Electron) no existe aún, copia el del proyecto como base.
 */
export function readConfig() {
    const cfgPath = getConfigPath();

    // Si es la ruta de Electron userData y aún no existe, crear desde la plantilla
    if (cfgPath !== PROJECT_CONFIG && !fs.existsSync(cfgPath)) {
        const dir = path.dirname(cfgPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        if (fs.existsSync(PROJECT_CONFIG)) {
            fs.copyFileSync(PROJECT_CONFIG, cfgPath);
        } else {
            // Config mínimo de emergencia
            fs.writeFileSync(cfgPath, JSON.stringify({
                dpi: 300,
                sourceDpi: 72,
                maxWidthCm: 57,
                gapCm: 1,
                maxSizeMB: 270,
                inputFolder: '',
                inputFiles: [],
                outputFolder: '',
                headerHeightCm: 5,
                downscaleStep: 0.05
            }, null, 2));
        }
    }

    return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
}
