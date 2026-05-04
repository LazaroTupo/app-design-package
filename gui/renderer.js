const runBtn = document.getElementById('run-btn');
const statusIndicator = document.getElementById('status-indicator');
const consoleOutput = document.getElementById('console-output');

const inputPathDisplay = document.getElementById('input-path-display');
const outputPathDisplay = document.getElementById('output-path-display');
const selectInputDirBtn = document.getElementById('select-input-dir-btn');
const selectInputFilesBtn = document.getElementById('select-input-files-btn');
const selectOutputBtn = document.getElementById('select-output-btn');
const inputHint = document.getElementById('input-hint');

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
    if (msg.includes('>>')) type = 'sys';
    appendLog(msg, type);
});

window.electronAPI.onConsoleError((msg) => {
    appendLog(msg, 'error');
});

runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    runBtn.innerText = 'PROCESANDO...';
    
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
            if (statusIndicator.className.includes('success') || statusIndicator.className.includes('error')) {
                runBtn.innerText = 'INICIAR NUEVO ALGORITMO';
            }
        }, 3000);
    }
});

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

/** Guarda los valores del panel al config */
settingsSaveBtn.addEventListener('click', async () => {
    const updates = {
        dpi:            Number(cfgFields.dpi.value),
        sourceDpi:      Number(cfgFields.sourceDpi.value),
        maxWidthCm:     Number(cfgFields.maxWidthCm.value),
        gapCm:          Number(cfgFields.gapCm.value),
        headerHeightCm: Number(cfgFields.headerHeightCm.value),
        maxSizeMB:      Number(cfgFields.maxSizeBytes.value),     // guardamos directo en MB
        downscaleStep:  Number(cfgFields.downscaleStep.value)
    };

    await window.electronAPI.saveConfig(updates);

    // Feedback visual de guardado exitoso
    settingsSaveBtn.textContent = '✅ Guardado';
    settingsSaveBtn.classList.add('saved');
    setTimeout(() => {
        settingsSaveBtn.textContent = '💾 Guardar cambios';
        settingsSaveBtn.classList.remove('saved');
        closeSettings();
    }, 1200);
});

