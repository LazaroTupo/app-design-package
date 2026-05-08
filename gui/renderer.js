const runBtn = document.getElementById('run-btn');
const statusIndicator = document.getElementById('status-indicator');
const consoleOutput = document.getElementById('console-output');

const inputPathDisplay = document.getElementById('input-path-display');
const outputPathDisplay = document.getElementById('output-path-display');
const selectInputDirBtn = document.getElementById('select-input-dir-btn');
const selectInputFilesBtn = document.getElementById('select-input-files-btn');
const selectOutputBtn = document.getElementById('select-output-btn');
const inputHint = document.getElementById('input-hint');

// Pipeline Segmented Control
const pipeUnificado = document.getElementById('pipe-unificado');
const pipeSeparado = document.getElementById('pipe-separado');
const pipePormayor = document.getElementById('pipe-pormayor');
const pipelineDesc = document.getElementById('pipeline-desc');

const descriptions = {
    'unificado': 'Fuerza todos los pedidos en una sola lona gigante (reduce DPI automáticamente si excede la RAM máxima).',
    'separado': 'Separa los diseños en diferentes lienzos cuando superan el límite, conservando siempre el DPI máximo.',
    'pormayor': 'Duplica las cantidades indicadas y las separa en múltiples archivos para procesar grandes volúmenes sin perder calidad.'
};

[pipeUnificado, pipeSeparado, pipePormayor].forEach(radio => {
    radio.addEventListener('change', (e) => {
        if(e.target.checked) {
            window.electronAPI.saveConfig({ pipelineType: e.target.value });
            pipelineDesc.textContent = descriptions[e.target.value];
        }
    });
});

// Cargar config actual al abrir
window.electronAPI.getConfig().then(cfg => {
    if (cfg.inputFiles && cfg.inputFiles.length > 0) {
        const count = cfg.inputFiles.length;
        inputPathDisplay.value = count === 1
            ? cfg.inputFiles[0]
            : `${count} archivos en: ${cfg.inputFolder}`;
        inputHint.textContent = count === 1
            ? '1 archivo seleccionado específicamente'
            : `${count} archivos seleccionados específicamente`;
    } else {
        inputPathDisplay.value = cfg.inputFolder || '';
        inputHint.textContent = cfg.inputFolder
            ? 'Carpeta seleccionada → procesará todos los PSB/PSD que contenga'
            : 'Sin configurar — selecciona una carpeta o archivos';
    }
    outputPathDisplay.value = cfg.outputFolder || '';

    if (cfg.pipelineType === 'separado') {
        pipeSeparado.checked = true;
        pipelineDesc.textContent = descriptions['separado'];
    } else if (cfg.pipelineType === 'pormayor') {
        pipePormayor.checked = true;
        pipelineDesc.textContent = descriptions['pormayor'];
    } else {
        pipeUnificado.checked = true;
        pipelineDesc.textContent = descriptions['unificado'];
    }
});

// Botón Carpeta: abre carpeta, procesa todos los PSB/PSD dentro
selectInputDirBtn.addEventListener('click', async () => {
    const result = await window.electronAPI.selectInputDir();
    if (!result) return;
    inputPathDisplay.value = result.folder;
    inputHint.textContent = 'Carpeta seleccionada → procesará todos los PSB/PSD que contenga';
});

// Botón Archivo(s): abre selector con archivos visibles, soporta multi-selección
selectInputFilesBtn.addEventListener('click', async () => {
    const result = await window.electronAPI.selectInputFiles();
    if (!result) return;
    const count = result.files.length;
    inputPathDisplay.value = count === 1
        ? result.files[0]
        : `${count} archivos en: ${result.folder}`;
    inputHint.textContent = count === 1
        ? '1 archivo seleccionado específicamente'
        : `${count} archivos seleccionados específicamente (Ctrl+clic para más)`;
});

selectOutputBtn.addEventListener('click', async () => {
    const selected = await window.electronAPI.selectOutput();
    if (selected) outputPathDisplay.value = selected;
});

function appendLog(msg, type = '') {
    const div = document.createElement('div');
    div.className = `log-entry ${type}`;
    div.innerText = msg;
    consoleOutput.appendChild(div);
    consoleOutput.scrollTop = consoleOutput.scrollHeight;
}

window.electronAPI.onConsoleMsg((msg) => {
    if (typeof msg === 'string' && msg.startsWith('##PROGRESS:')) {
        const pct = msg.replace('##PROGRESS:', '').trim();
        document.getElementById('progress-fill').style.width = pct + '%';
        document.getElementById('progress-text').innerText = pct + '%';
        return;
    }

    let type = '';
    if (msg.includes('[OK]') || msg.includes('[ÉXITO]')) type = 'success';
    if (msg.includes('[AVISO]')) type = 'error';
    if (msg.includes('[ALERTA]')) type = 'warning';
    if (msg.includes('>>')) type = 'sys';
    appendLog(msg, type);
});

window.electronAPI.onConsoleError((msg) => {
    if (msg.includes('[ALERTA]')) {
        appendLog(msg, 'warning');
    } else {
        appendLog(msg, 'error');
    }
});

runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    pipeUnificado.disabled = true;
    pipeSeparado.disabled = true;
    pipePormayor.disabled = true;
    runBtn.innerText = 'PROCESANDO...';
    
    // Abrir consola automáticamente
    openConsole();
    
    statusIndicator.className = 'status-indicator running';
    statusIndicator.innerHTML = '<span class="pulse"></span> Interconectando hilos...';
    
    document.getElementById('progress-section').style.display = 'block';
    document.getElementById('progress-fill').style.width = '0%';
    document.getElementById('progress-text').innerText = '0%';
    
    consoleOutput.innerHTML = '';
    appendLog('>> Inicializando Motor de Empaquetado...', 'sys');

    try {
        const result = await window.electronAPI.runPipeline();
        
        if (result.success) {
            statusIndicator.className = 'status-indicator success';
            statusIndicator.innerHTML = '<span class="pulse"></span> Proceso Finalizado con Éxito';
            runBtn.innerText = 'PROCESAMIENTO COMPLETADO';
        } else {
            statusIndicator.className = 'status-indicator error';
            statusIndicator.innerHTML = '<span class="pulse"></span> Error Crítico Detectado';
            runBtn.innerText = 'ERROR EN LA COMPILACIÓN';
            appendLog(result.message, 'error');
        }
    } catch(e) {
        statusIndicator.className = 'status-indicator error';
        statusIndicator.innerHTML = '<span class="pulse"></span> Error de Comunicación IPC';
        runBtn.innerText = 'REINTENTAR';
    } finally {
        setTimeout(() => {
            runBtn.disabled = false;
            pipeUnificado.disabled = false;
            pipeSeparado.disabled = false;
            pipePormayor.disabled = false;
            if (statusIndicator.className.includes('success') || statusIndicator.className.includes('error')) {
                runBtn.innerText = 'INICIAR NUEVO ALGORITMO';
            }
        }, 3000);
    }
});

// ═══════════════════════════════════════════════════════
//  PANEL DE CONSOLA (IZQUIERDA)
// ═══════════════════════════════════════════════════════
const consolePanel   = document.getElementById('console-panel');
const consoleOverlay = document.getElementById('console-overlay');
const openConsoleBtn = document.getElementById('open-console-btn');
const closeConsoleBtn = document.getElementById('close-console-btn');

function openConsole() {
    consolePanel.classList.add('active');
    consoleOverlay.classList.add('active');
}

function closeConsole() {
    consolePanel.classList.remove('active');
    consoleOverlay.classList.remove('active');
}

openConsoleBtn.addEventListener('click', openConsole);
closeConsoleBtn.addEventListener('click', closeConsole);
consoleOverlay.addEventListener('click', closeConsole);

// ═══════════════════════════════════════════════════════
//  PANEL DE CONFIGURACIÓN
// ═══════════════════════════════════════════════════════
const settingsPanel   = document.getElementById('settings-panel');
const settingsOverlay = document.getElementById('settings-overlay');
const openSettingsBtn = document.getElementById('open-settings-btn');
const closeSettingsBtn = document.getElementById('close-settings-btn');
const settingsCancelBtn = document.getElementById('settings-cancel-btn');
const settingsSaveBtn = document.getElementById('settings-save-btn');

// Referencia a todos los campos del panel
const cfgFields = {
    dpi:           document.getElementById('cfg-dpi'),
    sourceDpi:     document.getElementById('cfg-source-dpi'),
    maxWidthCm:    document.getElementById('cfg-max-width'),
    gapCm:         document.getElementById('cfg-gap'),
    headerHeightCm:document.getElementById('cfg-header-height'),
    maxSizeBytes:  document.getElementById('cfg-max-size'),      // ahora almacena MB directamente
    nodeRam:       document.getElementById('cfg-node-ram'),
    downscaleStep: document.getElementById('cfg-downscale')
};

/** Abre el panel y carga los valores actuales */
function openSettings() {
    window.electronAPI.getConfig().then(cfg => {
        cfgFields.dpi.value            = cfg.dpi            ?? 300;
        cfgFields.sourceDpi.value      = cfg.sourceDpi      ?? 72;
        cfgFields.maxWidthCm.value     = cfg.maxWidthCm     ?? 57;
        cfgFields.gapCm.value          = cfg.gapCm          ?? 1;
        cfgFields.headerHeightCm.value = cfg.headerHeightCm ?? 5;
        // maxSizeMB se almacena directamente en MB
        cfgFields.maxSizeBytes.value   = cfg.maxSizeMB ?? 270;
        cfgFields.nodeRam.value        = cfg.nodeRamMB ?? 6144;
        cfgFields.downscaleStep.value  = cfg.downscaleStep  ?? 0.05;
    });

    settingsPanel.classList.add('active');
    settingsOverlay.classList.add('active');
}

/** Cierra el panel sin guardar */
function closeSettings() {
    settingsPanel.classList.remove('active');
    settingsOverlay.classList.remove('active');
}

const settingsResetBtn = document.getElementById('settings-reset-btn');

openSettingsBtn.addEventListener('click', openSettings);
closeSettingsBtn.addEventListener('click', closeSettings);
settingsCancelBtn.addEventListener('click', closeSettings);
settingsOverlay.addEventListener('click', closeSettings);

settingsResetBtn.addEventListener('click', () => {
    if(confirm('¿Estás seguro de querer restaurar los valores por defecto del motor?')) {
        cfgFields.dpi.value            = 300;
        cfgFields.sourceDpi.value      = 72;
        cfgFields.maxWidthCm.value     = 57;
        cfgFields.gapCm.value          = 1;
        cfgFields.headerHeightCm.value = 5;
        cfgFields.maxSizeBytes.value   = 270;
        cfgFields.downscaleStep.value  = 0.05;
    }
});

// Cerrar con Escape
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && settingsPanel.classList.contains('active')) closeSettings();
});

/** Asegura que el valor esté dentro de los límites */
function clamp(val, min, max) {
    return Math.min(Math.max(val, min), max);
}

/** Guarda los valores del panel al config */
settingsSaveBtn.addEventListener('click', async () => {
    // Definimos los límites rígidos para proteger el motor
    const limits = {
        dpi:            { min: 72, max: 1200 },
        sourceDpi:      { min: 72, max: 600 },
        maxWidthCm:     { min: 10, max: 350 },
        gapCm:          { min: 0, max: 10 },
        headerHeightCm: { min: 1, max: 20 },
        maxSizeMB:      { min: 10, max: 4096 }, // Min 10MB para evitar bucles infinitos
        nodeRamMB:      { min: 2048, max: 16384 },
        downscaleStep:  { min: 0.01, max: 0.20 }
    };

    const updates = {
        dpi:            clamp(Number(cfgFields.dpi.value), limits.dpi.min, limits.dpi.max),
        sourceDpi:      clamp(Number(cfgFields.sourceDpi.value), limits.sourceDpi.min, limits.sourceDpi.max),
        maxWidthCm:     clamp(Number(cfgFields.maxWidthCm.value), limits.maxWidthCm.min, limits.maxWidthCm.max),
        gapCm:          clamp(Number(cfgFields.gapCm.value), limits.gapCm.min, limits.gapCm.max),
        headerHeightCm: clamp(Number(cfgFields.headerHeightCm.value), limits.headerHeightCm.min, limits.headerHeightCm.max),
        maxSizeMB:      clamp(Number(cfgFields.maxSizeBytes.value), limits.maxSizeMB.min, limits.maxSizeMB.max),
        nodeRamMB:      clamp(Number(cfgFields.nodeRam.value), limits.nodeRamMB.min, limits.nodeRamMB.max),
        downscaleStep:  clamp(Number(cfgFields.downscaleStep.value), limits.downscaleStep.min, limits.downscaleStep.max)
    };

    // Actualizamos los campos visualmente si el usuario excedió los límites
    cfgFields.dpi.value            = updates.dpi;
    cfgFields.sourceDpi.value      = updates.sourceDpi;
    cfgFields.maxWidthCm.value     = updates.maxWidthCm;
    cfgFields.gapCm.value          = updates.gapCm;
    cfgFields.headerHeightCm.value = updates.headerHeightCm;
    cfgFields.maxSizeBytes.value   = updates.maxSizeMB;
    cfgFields.nodeRam.value        = updates.nodeRamMB;
    cfgFields.downscaleStep.value  = updates.downscaleStep;

    await window.electronAPI.saveConfig(updates);

    // Feedback visual de guardado exitoso
    settingsSaveBtn.textContent = 'Guardado';
    settingsSaveBtn.classList.add('saved');
    setTimeout(() => {
        settingsSaveBtn.textContent = 'Guardar cambios';
        settingsSaveBtn.classList.remove('saved');
        closeSettings();
    }, 1200);
});

