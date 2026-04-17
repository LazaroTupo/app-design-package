const runBtn = document.getElementById('run-btn');
const statusIndicator = document.getElementById('status-indicator');
const consoleOutput = document.getElementById('console-output');

const inputPathDisplay = document.getElementById('input-path-display');
const outputPathDisplay = document.getElementById('output-path-display');
const selectInputFileBtn = document.getElementById('select-input-file-btn');
const selectInputDirBtn = document.getElementById('select-input-dir-btn');
const selectOutputBtn = document.getElementById('select-output-btn');

// Cargar config actual al abrir
window.electronAPI.getConfig().then(cfg => {
    inputPathDisplay.value = cfg.inputFolder || './inputs';
    outputPathDisplay.value = cfg.outputFolder || './outputs';
});

selectInputFileBtn.addEventListener('click', async () => {
    const selected = await window.electronAPI.selectInputFile();
    if (selected) inputPathDisplay.value = selected;
});

selectInputDirBtn.addEventListener('click', async () => {
    const selected = await window.electronAPI.selectInputDir();
    if (selected) inputPathDisplay.value = selected;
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
    // Colorear logs basados en palabras clave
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
    
    consoleOutput.innerHTML = ''; // Clear previous logs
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
