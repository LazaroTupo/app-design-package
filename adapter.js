import { fork } from 'child_process';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getConfigPath } from './config-path.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function executePipeline() {
    return new Promise((resolve, reject) => {
        const configPath = getConfigPath();
        let config = {};
        try {
            config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        } catch (e) {
            console.error("Error leyendo config en adaptador", e);
        }

        let targetPipeline = 'empaquetado_unificado.js';
        if (config.pipelineType === 'separado') targetPipeline = 'empaquetado_separado.js';
        if (config.pipelineType === 'pormayor') targetPipeline = 'empaquetado_por_mayor.js';

        console.log(`=== INICIANDO ADAPTADOR DE EJECUCIÓN (${targetPipeline}) ===`);
        
        const pipelinePath = path.join(__dirname, targetPipeline);
        const nodeRam = config.nodeRamMB || 6144;
        const child = fork(pipelinePath, [], {
            execArgv: [`--max-old-space-size=${nodeRam}`],
            silent: true, // Permite interceptar stdout/stderr
            env: {
                ...process.env,
                CONFIG_OVERRIDE_PATH: getConfigPath() // Pasar la ruta de config resuelta
            }
        });

        // Interceptar logs para que pasen por el sistema IPC de Electron
        child.stdout.on('data', (data) => {
            const lines = data.toString().split('\n');
            for (let line of lines) if (line.trim()) console.log(line);
        });

        child.stderr.on('data', (data) => {
            const lines = data.toString().split('\n');
            for (let line of lines) {
                line = line.trim();
                if (line) {
                    // Ignorar advertencias inofensivas de librerías nativas en Linux
                    if (line.includes('GLib-GObject') || line.includes('VIPS-WARNING')) {
                        continue;
                    }
                    console.error(line);
                }
            }
        });

        child.on('exit', (code) => {
            if (code === 0) {
                console.log("=== ADAPTADOR: EJECUCIÓN FINALIZADA ===");
                resolve(true);
            } else {
                console.error(`=== ADAPTADOR: ERROR FATAL (Código: ${code}) ===`);
                reject(new Error(`El algoritmo falló con código ${code}`));
            }
        });

        child.on('error', (err) => {
            console.error("=== ADAPTADOR: ERROR DE PROCESO ===", err);
            reject(err);
        });
    });
}
