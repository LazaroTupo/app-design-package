import fs from 'fs';
import path from 'path';
import { readPsd, initializeCanvas } from 'ag-psd';
import { createCanvas, createImageData } from 'canvas';

// Helper to safely read files larger than Node's 2GB fs.readFileSync limit
function readFileSyncSafe(filePath) {
    const stats = fs.statSync(filePath);
    if (stats.size > 2147483647) {
        const fd = fs.openSync(filePath, 'r');
        const buf = Buffer.allocUnsafe(stats.size);
        let bytesRead = 0;
        const chunkSize = 512 * 1024 * 1024; // 512MB chunks
        while (bytesRead < stats.size) {
            const toRead = Math.min(chunkSize, stats.size - bytesRead);
            fs.readSync(fd, buf, bytesRead, toRead, bytesRead);
            bytesRead += toRead;
        }
        fs.closeSync(fd);
        return buf;
    }
    return fs.readFileSync(filePath);
}

// Inicializar Canvas (Requerido por prevención aunque no modelemos píxeles)
initializeCanvas(createCanvas, createImageData);

const inDir = path.resolve('inputs');
const fileArg = process.argv[2];
let filePath = '';

if (fileArg) {
    if (fs.existsSync(fileArg)) {
        filePath = path.resolve(fileArg);
    } else if (fs.existsSync(path.join(inDir, fileArg))) {
        filePath = path.join(inDir, fileArg);
    } else {
        console.error(`[X] No se pudo encontrar el archivo: ${fileArg}`);
        process.exit(1);
    }
} else {
    if (!fs.existsSync(inDir)) {
        console.error("[!] Directorio /inputs no existe.");
        process.exit(1);
    }
    const files = fs.readdirSync(inDir).filter(f => f.toLowerCase().match(/\.ps(b|d)$/));
    if (files.length > 0) {
        filePath = path.join(inDir, files[0]);
    } else {
        console.error("[!] No se encontraron archivos en /inputs. Por favor especifica un archivo: node photoshop_tree.js miArchivo.psb");
        process.exit(1);
    }
}

console.log(`\n==============================================`);
console.log(`🔍 ANALIZADOR DE ESTRUCTURA PSD/PSB`);
console.log(`==============================================`);
console.log(`Archivo: ${path.basename(filePath)}\n`);

const startTime = Date.now();
let psdBuffer;
try {
    psdBuffer = readFileSyncSafe(filePath);
} catch (e) {
    console.error(`[X] Error leyendo el archivo: ${e.message}`);
    process.exit(1);
}

// skipLayerImageData = true ES LA CLAVE. Permite leer la estructura en 1 segundo en lugar de tardar 25 segundos leyendo Megabytes de píxeles visuales que no ocuparemos.
const psd = readPsd(psdBuffer, { skipThumbnail: true, skipLayerImageData: true });
const timeTaken = ((Date.now() - startTime) / 1000).toFixed(2);

console.log(`[ METADATOS DEL DOCUMENTO ]`);
console.log(`  - 📏 Dimensiones:       ${psd.width} x ${psd.height} píxeles`);
console.log(`  - 🎨 Modo de Color:     ${psd.colorMode === 3 ? 'RGB' : psd.colorMode === 4 ? 'CMYK' : psd.colorMode}`);
console.log(`  - 📺 Canales:           ${psd.channels}`);
console.log(`  - 💾 Bits por canal:    ${psd.bitsPerChannel} bits`);
console.log(`  - 🕒 Tiempo Escaneo:    ${timeTaken} segundos\n`);

console.log(`[ ÁRBOL DE JERARQUÍA ]`);

function printNodeTree(nodes, indent = "") {
    if (!nodes) return;
    
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const isFolder = !!node.children;
        const isLast = i === nodes.length - 1;
        
        let connectorStr = isLast ? "└──" : "├──";
        let childIndent = indent + (isLast ? "    " : "│   ");
        
        let icon = isFolder ? "📁" : "📄";
        let status = node.hidden ? "\x1b[90m(Oculto)\x1b[0m " : "";
        let details = "";
        
        if (!isFolder) {
            // Calcular tamaño si está disponible
            let w = (node.right || 0) - (node.left || 0);
            let h = (node.bottom || 0) - (node.top || 0);
            details = ` \x1b[36m[${w}x${h}px]\x1b[0m`;
            
            // Si es texto, ver su contenido (opcional)
            if (node.text) {
                icon = "📝";
                details += ` \x1b[32m"${node.text.text.substring(0, 20).replace(/\r|\n/g, '')}..."\x1b[0m`;
            }
        } else {
            details = ` \x1b[33m(${node.children.length} capas)\x1b[0m`;
        }

        console.log(`${indent}${connectorStr} ${icon} ${status}${node.name}${details}`);
        
        if (isFolder && node.children.length > 0) {
            printNodeTree(node.children, childIndent);
        }
    }
}

if (!psd.children || psd.children.length === 0) {
    console.log("  [!] El documento está completamente plano y no tiene capas.");
} else {
    printNodeTree(psd.children);
}

console.log(`\n==============================================\n`);
