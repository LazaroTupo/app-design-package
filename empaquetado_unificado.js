import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { fileURLToPath } from 'url';
import { readConfig } from './config-path.js';  // cross-platform: Electron + Node CLI

const require = createRequire(import.meta.url);
const { readPsd, initializeCanvas } = require('ag-psd');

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

// Activamos el canvas de sistema de Node (permite renderizado de textos y vectores en RAM de alta calidad)
initializeCanvas(createCanvas);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let config = {};
let maxW_px = 0;
let gap_px = 0;
let clientOffset_px = 0;

function cmToPx(cm) { return Math.round(cm * (config.dpi / 2.54)); }

function estimateMB(width, height) {
    return (width * height * 4.5) / (1024 * 1024); // Overhead estimado predictivo
}

function scanColorFromCanvas(node) {
    if (!node.canvas) return "#000000"; // fallback
    const ctx = node.canvas.getContext('2d');
    const w = node.canvas.width;
    const h = node.canvas.height;
    if (w === 0 || h === 0) return "#000000";

    const imgData = ctx.getImageData(0, 0, w, h).data;
    let rSum = 0, gSum = 0, bSum = 0, cnt = 0;

    for (let i = 0; i < imgData.length; i += 4) {
        if (imgData[i + 3] > 60) { // Omitir transparente
            rSum += imgData[i];
            gSum += imgData[i + 1];
            bSum += imgData[i + 2];
            cnt++;
        }
    }

    if (cnt === 0) return "#000000";
    let aR = rSum / cnt, aG = gSum / cnt, aB = bSum / cnt;

    if (aR > 130 && aR > aG * 1.5 && aR > aB * 1.5) return "#ef4444"; // Rojo (Prioridad)
    if (aG > 130 && aG > aR * 1.2 && aG > aB * 1.2) return "#10b981"; // Verde (Lima)
    return "#000000"; // Negro (Provincia)
}

async function generateHeaderItem(clientNumberStr, orderNumberStr, colorCode) {
    const sourceDpi = config.sourceDpi || 72;
    const cmToPxSrc = (cm) => Math.round(cm * (sourceDpi / 2.54));
    const gapCm = config.gapCm ?? 1.0;
    const gapSrc = cmToPxSrc(gapCm);
    const w = cmToPxSrc(config.maxWidthCm) - gapSrc * 2;
    const headerHeightCm = config.headerHeightCm || 7.0;
    const h = cmToPxSrc(headerHeightCm);
    const fontPx = cmToPxSrc(headerHeightCm * 0.65);

    const headerSvg = `
        <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
            <rect width="100%" height="100%" fill="none" />
            <text x="1%" y="50%" font-family="Arial, sans-serif" font-size="${fontPx}" font-weight="bold" fill="${colorCode}" text-anchor="start" dominant-baseline="middle">
                ${orderNumberStr}
            </text>
            <text x="99%" y="50%" font-family="Arial, sans-serif" font-size="${fontPx}" font-weight="bold" fill="${colorCode}" text-anchor="end" dominant-baseline="middle">
                ${clientNumberStr}
            </text>
        </svg>
    `;
    // Rasterizar SVG a PNG para poder pasarlo por el upscale como el resto de items
    const pngBuf = await sharp(Buffer.from(headerSvg)).png().toBuffer();
    const scaled = await upscaleItem(pngBuf, w, h);
    return {
        isSvg: false,
        width: scaled.w,
        height: scaled.h,
        pixelData: scaled.buf,
        name: 'Cabecera'
    };
}



// Escalar un buffer de imagen al ratio DPI (fuente 72ppi → destino 300ppi)
async function upscaleItem(pixelBuff, w, h) {
    const sourceDpi = config.sourceDpi || 72;
    const targetDpi = config.dpi || 300;
    if (sourceDpi === targetDpi) return { buf: pixelBuff, w, h };
    const scale = targetDpi / sourceDpi;
    const newW = Math.round(w * scale);
    const newH = Math.round(h * scale);
    const buf = await sharp(pixelBuff).resize(newW, newH, { kernel: sharp.kernel.lanczos3 }).png().toBuffer();
    return { buf, w: newW, h: newH };
}

// Transformación a PNG seguro y comprimido por memoria RAM
async function parseSingleNodeToItem(node) {
    let w = node.right - node.left;
    let h = node.bottom - node.top;
    if (w <= 0 || h <= 0) return null;

    let pixelBuff;
    if (node.canvas) {
        pixelBuff = node.canvas.toBuffer('image/png');
    } else {
        pixelBuff = await sharp(Buffer.from(node.imageData.data), { raw: { width: w, height: h, channels: node.channels || 4 } }).png().toBuffer();
    }
    const scaled = await upscaleItem(pixelBuff, w, h);
    return { width: scaled.w, height: scaled.h, pixelData: scaled.buf, name: node.name };
}

async function mergeGroupNodesToItem(nodes) {
    if (nodes.length === 0) return null;

    const minX = Math.min(...nodes.map(n => n.left));
    const minY = Math.min(...nodes.map(n => n.top));
    const maxX = Math.max(...nodes.map(n => n.right));
    const maxY = Math.max(...nodes.map(n => n.bottom));
    const w = maxX - minX;
    const h = maxY - minY;

    if (w <= 0 || h <= 0) return null;

    const composites = nodes.map(l => {
        return {
            input: l.canvas ? l.canvas.toBuffer('image/png') : Buffer.from(l.imageData.data),
            left: l.left - minX,
            top: l.top - minY,
            premultiplied: true,
            ...(l.canvas ? {} : { raw: { width: l.right - l.left, height: l.bottom - l.top, channels: l.channels || 4 } })
        }
    });

    const buf = await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(composites).png().toBuffer();
    const scaled = await upscaleItem(buf, w, h);
    return { width: scaled.w, height: scaled.h, pixelData: scaled.buf, name: "Merged_Level3" };
}

class MaxRects {
    constructor(width, height) {
        this.freeRects = [{ x: 0, y: 0, w: width, h: height }];
    }

    insert(w, h, allowRotate) {
        let bestNode = { x: 0, y: 0, w: 0, h: 0 };
        let bestY = Infinity;
        let bestX = Infinity;
        let bestIndex = -1;
        let rotated = false;

        for (let i = 0; i < this.freeRects.length; i++) {
            let r = this.freeRects[i];

            if (r.w >= w && r.h >= h) {
                if (r.y < bestY || (r.y === bestY && r.x < bestX)) {
                    bestNode = { x: r.x, y: r.y, w: w, h: h };
                    bestY = r.y;
                    bestX = r.x;
                    bestIndex = i;
                    rotated = false;
                }
            }

            if (allowRotate && r.w >= h && r.h >= w) {
                if (r.y < bestY || (r.y === bestY && r.x < bestX)) {
                    bestNode = { x: r.x, y: r.y, w: h, h: w };
                    bestY = r.y;
                    bestX = r.x;
                    bestIndex = i;
                    rotated = true;
                }
            }
        }

        if (bestIndex === -1) return null;

        this.splitFreeNode(bestNode);
        this.pruneFreeList();

        return { x: bestNode.x, y: bestNode.y, rotated: rotated };
    }

    splitFreeNode(usedNode) {
        let newRects = [];
        for (let i = 0; i < this.freeRects.length; i++) {
            let r = this.freeRects[i];
            if (this.intersect(r, usedNode)) {
                if (usedNode.y > r.y && usedNode.y < r.y + r.h) {
                    newRects.push({ x: r.x, y: r.y, w: r.w, h: usedNode.y - r.y });
                }
                if (usedNode.y + usedNode.h < r.y + r.h) {
                    newRects.push({ x: r.x, y: usedNode.y + usedNode.h, w: r.w, h: r.y + r.h - (usedNode.y + usedNode.h) });
                }
                if (usedNode.x > r.x && usedNode.x < r.x + r.w) {
                    newRects.push({ x: r.x, y: r.y, w: usedNode.x - r.x, h: r.h });
                }
                if (usedNode.x + usedNode.w < r.x + r.w) {
                    newRects.push({ x: usedNode.x + usedNode.w, y: r.y, w: r.x + r.w - (usedNode.x + usedNode.w), h: r.h });
                }
                this.freeRects.splice(i, 1);
                i--;
            }
        }
        this.freeRects = this.freeRects.concat(newRects);
    }

    intersect(r1, r2) {
        return r1.x < r2.x + r2.w && r1.x + r1.w > r2.x && r1.y < r2.y + r2.h && r1.y + r1.h > r2.y;
    }

    pruneFreeList() {
        for (let i = 0; i < this.freeRects.length; i++) {
            for (let j = i + 1; j < this.freeRects.length; j++) {
                if (this.isContained(this.freeRects[i], this.freeRects[j])) {
                    this.freeRects.splice(i, 1);
                    i--;
                    break;
                }
                if (this.isContained(this.freeRects[j], this.freeRects[i])) {
                    this.freeRects.splice(j, 1);
                    j--;
                }
            }
        }
    }

    isContained(r1, r2) {
        return r1.x >= r2.x && r1.y >= r2.y && r1.x + r1.w <= r2.x + r2.w && r1.y + r1.h <= r2.y + r2.h;
    }
}

function packItems(items, initialPacker) {
    let packer = new MaxRects(maxW_px, 9999999);
    packer.freeRects = JSON.parse(JSON.stringify(initialPacker.freeRects));

    let placedLocally = [];
    let localMaxY = 0;

    let headerItem = items.find(i => i.name === 'Cabecera');
    let itemPool = items.filter(i => i.name !== 'Cabecera').sort((a, b) => {
        return Math.max(b.width, b.height) - Math.max(a.width, a.height);
    });

    if (headerItem) {
        let res = packer.insert(Math.min(headerItem.width + gap_px, maxW_px), headerItem.height + gap_px, false);
        if (res) {
            placedLocally.push({ input: headerItem.pixelData, rotated: false, left: Math.round(res.x + gap_px / 2), top: Math.round(res.y + gap_px / 2) });
            localMaxY = res.y + headerItem.height + gap_px;
        }
    }

    for (const item of itemPool) {
        let canRotate = !item.isSvg;
        let res = packer.insert(item.width + gap_px, item.height + gap_px, canRotate);

        if (res) {
            let actualW = res.rotated ? item.height : item.width;
            let actualH = res.rotated ? item.width : item.height;
            placedLocally.push({ input: item.pixelData, rotated: res.rotated, left: Math.round(res.x + gap_px / 2), top: Math.round(res.y + gap_px / 2) });
            if (res.y + actualH + gap_px > localMaxY) {
                localMaxY = res.y + actualH + gap_px;
            }
        } else {
            console.log(`     [AVISO] Ítem ${item.name} es demasiado grande para caber en este lienzo.`);
        }
    }

    return { packer, placedLocally, localMaxY };
}

async function renderCanvas(placedGlobalItems, currentMaxY, clientId, outDir) {
    const canvasHeight = Math.round(currentMaxY + (gap_px * 2));
    
    // CALCULAR ESCALA DE REDUCCIÓN ANTES DE CREAR LA LONA
    const configMB = config.maxSizeMB || (config.maxSizeBytes ? config.maxSizeBytes / (1024*1024) : 270);
    const maxBytes = configMB * 1024 * 1024;
    const maxPixels = maxBytes / 4;
    const totalPixels = maxW_px * canvasHeight;

    let baseDpi = config.dpi || 300;
    let finalDpi = baseDpi;
    let finalW = maxW_px;
    let finalH = canvasHeight;
    let finalScale = 1.0;

    const maxMBLabel = Math.round(maxBytes / (1024 * 1024));
    if (totalPixels > maxPixels) {
        finalScale = Math.sqrt(maxPixels / totalPixels);
        finalW = Math.round(maxW_px * finalScale);
        finalH = Math.round(canvasHeight * finalScale);
        finalDpi = Math.round(baseDpi * finalScale);

        const originalMB = (totalPixels * 4) / (1024 * 1024);
        if (originalMB > 450) {
            console.warn(`     [ALERTA] La lona original superaría los ${Math.round(originalMB)}MB en RAM. Reduciéndola internamente al ${Math.round(finalScale*100)}% (${finalDpi} DPI) para evitar un crasheo de memoria.`);
        } else {
            console.log(`     [~] RAM Excede ${maxMBLabel}MB. Ajustando resolución a ${finalDpi} DPI (${Math.round(finalScale * 100)}%)...`);
        }
    } else {
        console.log(`     [~] Generando TIF a resolución real de ${finalDpi} DPI...`);
    }

    // Procesar Rotaciones y Escalas Físicas individualmente ANTES de componer
    const processedItems = await Promise.all(placedGlobalItems.map(async (pItem) => {
        let finalBuffer = pItem.input;
        
        if ((pItem.rotated && !pItem.alreadyRotated) || finalScale < 1.0) {
            const metadata = await sharp(finalBuffer).metadata();
            const baseW = metadata.width;
            const baseH = metadata.height;
            
            let sharpInst = sharp(finalBuffer);
            if (pItem.rotated && !pItem.alreadyRotated) {
                sharpInst = sharpInst.rotate(90, { background: { r: 0, g: 0, b: 0, alpha: 0 } });
            }
            
            if (finalScale < 1.0) {
                const newW = Math.max(1, Math.round((pItem.rotated ? baseH : baseW) * finalScale));
                const newH = Math.max(1, Math.round((pItem.rotated ? baseW : baseH) * finalScale));
                sharpInst = sharpInst.resize(newW, newH, { kernel: sharp.kernel.lanczos3 });
            }
            
            finalBuffer = await sharpInst.png().toBuffer();
            if (pItem.rotated) pItem.alreadyRotated = true; // Cachear
            if (finalScale < 1.0) pItem.input = finalBuffer; // Cachear si se reduce
        }
        
        return {
            input: finalBuffer,
            left: Math.round(pItem.left * finalScale),
            top: Math.round(pItem.top * finalScale)
        };
    }));

    // CREAR LA LONA BASE DIRECTAMENTE EN SU TAMAÑO REDUCIDO
    // (Esto evita el ERR_MEMORY_ALLOCATION_FAILED)
    const baseBuffer = await sharp({
        create: { width: finalW, height: finalH, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } },
        limitInputPixels: false
    }).composite(processedItems).raw().toBuffer({ resolveWithObject: true });

    let safeName = clientId.replace(/[\/\?<>\\:\*\|"]/g, '-').trim();
    const finalPath = path.join(outDir, `${safeName}_UNIFICADO.tif`);

    let sharpProcess = sharp(baseBuffer.data, { raw: baseBuffer.info });

    const tiffBuffer = await sharpProcess
        .withMetadata({ density: finalDpi })
        .tiff({ compression: 'lzw', squash: true })
        .toBuffer();

    fs.writeFileSync(finalPath, tiffBuffer);
    const mb = (tiffBuffer.length / (1024 * 1024)).toFixed(2);
    console.log(`  [ÉXITO] Lona física guardada: ${safeName}_UNIFICADO.tif (${mb} MB a ${finalDpi} DPI)`);
}

export async function run() {
    config = readConfig();
    maxW_px = cmToPx(config.maxWidthCm || 57);
    gap_px = cmToPx(config.gapCm ?? 1);
    clientOffset_px = cmToPx(1.0);

    console.log(`>> Pipeline Unificado (Arquitectura Tri-Nivel) Iniciado >>\n`);

    const inputConfig = path.resolve(config.inputFolder);
    let inDir, files;

    if (config.inputFiles && config.inputFiles.length > 0) {
        // Archivos específicos seleccionados por el usuario
        inDir = path.dirname(config.inputFiles[0]);
        files = config.inputFiles.map(f => path.basename(f));
        console.log(`  [MODO] Archivos específicos: ${files.length} archivo(s)`);
    } else if (fs.existsSync(inputConfig) && fs.statSync(inputConfig).isFile()) {
        // Retrocompatibilidad: inputFolder apunta a un archivo directo
        inDir = path.dirname(inputConfig);
        files = [path.basename(inputConfig)];
    } else {
        // Carpeta completa
        inDir = inputConfig;
        files = fs.readdirSync(inDir).filter(f => f.toLowerCase().match(/\.ps(b|d)$/));
        console.log(`  [MODO] Carpeta completa: ${files.length} archivo(s) encontrados`);
    }

    const outDir = path.resolve(config.outputFolder);
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir);

    if (files.length === 0) { console.log(`[!] No se encontraron .psd/.psb`); return; }

    const globalClients = new Map();

    let processedFiles = 0;
    for (const file of files) {
        console.log(`  -> Diseccionando ${file}...`);
        const buf = readFileSyncSafe(path.join(inDir, file));
        const psd = readPsd(buf, { skipThumbnail: true });
        if (!psd.children) continue;

        for (const child of psd.children) {
            if (!child.children) continue;
            if (child.name.trim().toUpperCase() === 'PLANTILLA') {
                console.log(`     (Omitiendo zona Plantilla detectada)`);
                continue;
            }

            // Client Folder
            const clientId = child.name.trim();
            const clientItemsArrays = globalClients.get(clientId) || { items: [], text: clientId, color: "#3b82f6", foundN: false }; // Default azul V3

            // Nivel 1
            for (const level1Node of child.children) {
                if (!level1Node.children) { // Capa suelta
                    if (level1Node.name.trim().toUpperCase() === "N") {
                        clientItemsArrays.foundN = true;
                        if (level1Node.text && level1Node.text.text) clientItemsArrays.text = level1Node.text.text.trim();
                        // Escáner R/G/B profundo
                        clientItemsArrays.color = scanColorFromCanvas(level1Node);
                    }
                    continue; // Rechazamos todo lo demás
                }

                // Nivel 2: Tallas/Segmentos
                for (const level2Node of level1Node.children) {
                    if (!level2Node.children) { // Nivel 2 Desacoplado: Es simple capa suelta
                        if (level2Node.canvas || level2Node.imageData) {
                            const unItem = await parseSingleNodeToItem(level2Node);
                            if (unItem) clientItemsArrays.items.push(unItem);
                        }
                    } else { // Nivel 3: Es subcarpeta (Debemos colapsarlo para que no se desarme visualmente)
                        let rawNodes = [];
                        const co = (n) => { if (n.children) n.children.forEach(co); else if (n.canvas || n.imageData) rawNodes.push(n); };
                        co(level2Node);
                        const nCluster = await mergeGroupNodesToItem(rawNodes);
                        if (nCluster) clientItemsArrays.items.push(nCluster);
                    }
                }
            }
            if (clientItemsArrays.items.length > 0) {
                if (clientItemsArrays.foundN) {
                    console.log(`     [OK] Capa 'N' Encontrada en '${clientId}' -> Pedido: ${clientItemsArrays.text} | Color analizado: ${clientItemsArrays.color}`);
                } else {
                    console.log(`     [AVISO] Capa 'N' AUSENTE en '${clientId}' -> Se usará fondo Azul automáticmante.`);
                }
                globalClients.set(clientId, clientItemsArrays);
            }
        }
        processedFiles++;
        console.log(`##PROGRESS:${Math.round((processedFiles / files.length) * 50)}`);
    }

    console.log(`\n  >> Preparando Acomodación Asíncrona de ${globalClients.size} clientes...`);

    let clientsProcessed = 0;
    let totalClients = globalClients.size;

    for (const [clientId, info] of globalClients.entries()) {
        console.log(`     [·] Entrelazando topologías de ${clientId}...`);

        info.items.push(await generateHeaderItem(clientId, info.text, info.color)); // 1 sola vez

        let activePacker = new MaxRects(maxW_px, 9999999999);
        const sim = packItems(info.items, activePacker);
        
        await renderCanvas(sim.placedLocally, sim.localMaxY, clientId, outDir);

        clientsProcessed++;
        console.log(`##PROGRESS:${Math.round(50 + ((clientsProcessed / totalClients) * 50))}`);
    }

    console.log(`>> Arquitectura de Renderización Completada con Éxito. >>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    run();
}
