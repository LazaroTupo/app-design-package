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

// Archivo V4: Empaquetador Por Mayor - Extrae cantidad del nombre de grupo y duplica el diseño

initializeCanvas(createCanvas);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let config = {};
let maxW_px = 0;
let gap_px = 0;

function cmToPx(cm) { return Math.round(cm * (config.dpi / 2.54)); }

function scanColorFromCanvas(node) {
    if (!node.canvas) return "#000000";
    const ctx = node.canvas.getContext('2d');
    const w = node.canvas.width, h = node.canvas.height;
    if (w === 0 || h === 0) return "#000000";

    const imgData = ctx.getImageData(0, 0, w, h).data;
    let rSum = 0, gSum = 0, bSum = 0, cnt = 0;

    for (let i = 0; i < imgData.length; i += 4) {
        if (imgData[i + 3] > 60) {
            rSum += imgData[i]; gSum += imgData[i + 1]; bSum += imgData[i + 2]; cnt++;
        }
    }

    if (cnt === 0) return "#000000";
    let aR = rSum / cnt, aG = gSum / cnt, aB = bSum / cnt;

    if (aR > 130 && aR > aG * 1.5 && aR > aB * 1.5) return "#ef4444";
    if (aG > 130 && aG > aR * 1.2 && aG > aB * 1.2) return "#10b981";
    return "#000000";
}

async function generateHeaderItem(clientNumberStr, orderNumberStr, colorCode) {
    const sourceDpi = config.sourceDpi || 72;
    const cmToPxSrc = (cm) => Math.round(cm * (sourceDpi / 2.54));
    const gapSrc = cmToPxSrc(1.0);
    const w = cmToPxSrc(config.maxWidthCm) - gapSrc * 2;
    const h = cmToPxSrc(7.0); // 7.0cm de alto para texto de 4.5cm
    const fontPx = cmToPxSrc(4.5); // 4.5cm de fuente en el resultado final impreso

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
    const pngBuf = await sharp(Buffer.from(headerSvg)).png().toBuffer();
    const scaled = await upscaleItem(pngBuf, w, h);
    return { width: scaled.w, height: scaled.h, pixelData: scaled.buf, name: 'Cabecera', isSvg: false };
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

async function parseSingleNodeToItem(node) {
    let w = node.right - node.left;
    let h = node.bottom - node.top;
    if (w <= 0 || h <= 0) return null;

    let pixelBuff = node.canvas ? node.canvas.toBuffer('image/png') : await sharp(Buffer.from(node.imageData.data), { raw: { width: w, height: h, channels: node.channels || 4 } }).png().toBuffer();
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

function packItems(items) {
    // Modo Unificado Forzoso: No hay límite de tamaño (splitHeight gigante)
    const splitHeight = 9999999999;

    let canvases = [];
    let placedLocally = [];
    let localMaxY = 0;
    let packer = new MaxRects(maxW_px, splitHeight);

    let headerItem = items.find(i => i.name === 'Cabecera');
    let itemPool = items.filter(i => i.name !== 'Cabecera').sort((a, b) => {
        return Math.max(b.width, b.height) - Math.max(a.width, a.height);
    });

    const startNewCanvas = () => {
        if (placedLocally.length > 0) {
            canvases.push({ placedLocally, localMaxY });
        }
        packer = new MaxRects(maxW_px, splitHeight);
        placedLocally = [];
        localMaxY = 0;

        if (headerItem) {
            let res = packer.insert(Math.min(headerItem.width + gap_px * 2, maxW_px), headerItem.height + gap_px * 2, false);
            if (res) {
                placedLocally.push({ input: headerItem.pixelData, rotated: false, left: Math.round(res.x + gap_px), top: Math.round(res.y + gap_px) });
                localMaxY = res.y + headerItem.height + gap_px * 2;
            }
        }
    };

    if (headerItem) {
        let res = packer.insert(Math.min(headerItem.width + gap_px * 2, maxW_px), headerItem.height + gap_px * 2, false);
        if (res) {
            placedLocally.push({ input: headerItem.pixelData, rotated: false, left: Math.round(res.x + gap_px), top: Math.round(res.y + gap_px) });
            localMaxY = res.y + headerItem.height + gap_px * 2;
        }
    }

    for (const item of itemPool) {
        let canRotate = !item.isSvg;
        let res = packer.insert(item.width + gap_px * 2, item.height + gap_px * 2, canRotate);

        if (!res) {
            startNewCanvas();
            res = packer.insert(item.width + gap_px * 2, item.height + gap_px * 2, canRotate);
        }

        if (res) {
            let actualW = res.rotated ? item.height : item.width;
            let actualH = res.rotated ? item.width : item.height;
            placedLocally.push({ input: item.pixelData, rotated: res.rotated, left: Math.round(res.x + gap_px), top: Math.round(res.y + gap_px) });
            if (res.y + actualH + gap_px * 2 > localMaxY) {
                localMaxY = res.y + actualH + gap_px * 2;
            }
        } else {
            console.log(`     [AVISO] Ítem ${item.name} es demasiado grande para caber en un canvas limpio. Se omitirá.`);
        }
    }

    if (placedLocally.length > 0) {
        canvases.push({ placedLocally, localMaxY });
    }

    return canvases;
}

export async function run() {
    config = readConfig();
    maxW_px = cmToPx(config.maxWidthCm);
    gap_px = cmToPx(1.0);

    console.log(`>> Pipeline Por Mayor (Cantidades Dinámicas) Iniciado >>\n`);

    const inputConfig = path.resolve(config.inputFolder);
    let inDir, psdFiles;

    if (config.inputFiles && config.inputFiles.length > 0) {
        // Archivos específicos seleccionados por el usuario
        inDir = path.dirname(config.inputFiles[0]);
        psdFiles = config.inputFiles.map(f => path.basename(f));
        console.log(`  [MODO] Archivos específicos: ${psdFiles.length} archivo(s)`);
    } else if (fs.existsSync(inputConfig) && fs.statSync(inputConfig).isFile()) {
        // Retrocompatibilidad: inputFolder apunta a un archivo directo
        inDir = path.dirname(inputConfig);
        psdFiles = [path.basename(inputConfig)];
    } else {
        // Carpeta completa
        inDir = inputConfig;
        if (!fs.existsSync(inDir)) fs.mkdirSync(inDir);
        psdFiles = fs.readdirSync(inDir).filter(f => f.toLowerCase().match(/\.ps(b|d)$/));
        console.log(`  [MODO] Carpeta completa: ${psdFiles.length} archivo(s) encontrados`);
    }

    const outDir = path.resolve(config.outputFolder);
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

    if (psdFiles.length === 0) return;

    let processedFiles = 0;

    for (const file of psdFiles) {
        console.log(`\n================================`);
        console.log(`  -> Diseccionando archivo global: ${file}`);

        try {
            const buf = readFileSyncSafe(path.join(inDir, file));
            const psd = readPsd(buf, { skipThumbnail: true });
            if (!psd.children) {
                processedFiles++;
                console.log(`##PROGRESS:${Math.round((processedFiles / psdFiles.length) * 100)}`);
                continue;
            }

            let validClients = psd.children.filter(c => c.children && c.name.trim().toUpperCase() !== 'PLANTILLA');
            let processedClients = 0;

            for (const child of validClients) {
                processedClients++;
                const clientIdRaw = child.name.trim();
                
                // Extraer cantidad del nombre (ej. "L TALLA (5 VECES)" o "(5veces)")
                let quantity = 1;
                const match = clientIdRaw.match(/\((\d+)\s*veces?\)/i);
                let clientId = clientIdRaw;
                if (match) {
                    quantity = parseInt(match[1], 10);
                    // Limpiar el nombre para que el archivo final quede limpio
                    clientId = clientIdRaw.replace(match[0], '').trim();
                }

                let clientCache = { items: [], text: clientId, color: "#3b82f6", foundN: false, quantity: quantity };

                for (const level1Node of child.children) {
                    if (!level1Node.children) {
                        if (level1Node.name.trim().toUpperCase() === "N") {
                            clientCache.foundN = true;
                            if (level1Node.text && level1Node.text.text) clientCache.text = level1Node.text.text.trim();
                            clientCache.color = scanColorFromCanvas(level1Node);
                        }
                        continue;
                    }
                    for (const level2Node of level1Node.children) {
                        if (!level2Node.children) {
                            if (level2Node.canvas || level2Node.imageData) {
                                const unItem = await parseSingleNodeToItem(level2Node);
                                if (unItem) clientCache.items.push(unItem);
                            }
                        } else {
                            let rawNodes = [];
                            const co = (n) => { if (n.children) n.children.forEach(co); else if (n.canvas || n.imageData) rawNodes.push(n); };
                            co(level2Node);
                            const nCluster = await mergeGroupNodesToItem(rawNodes);
                            if (nCluster) clientCache.items.push(nCluster);
                        }
                    }
                }

                if (clientCache.items.length === 0) continue;

                if (clientCache.foundN) {
                    console.log(`     [OK] Capa 'N' Encontrada en '${clientId}' -> Pedido: ${clientCache.text} | Color analizado: ${clientCache.color}`);
                } else {
                    console.log(`     [AVISO] Capa 'N' AUSENTE en '${clientId}' -> Se usará fondo Azul automáticamente.`);
                }

                console.log(`     [·] Multiplicando diseño x${clientCache.quantity} para Cliente [${clientCache.text}]...`);

                // Duplicar los items según la cantidad extraída
                let duplicatedItems = [];
                for (let i = 0; i < clientCache.quantity; i++) {
                    for (const item of clientCache.items) {
                        duplicatedItems.push({ ...item });
                    }
                }

                // Sumamos la cabecera dinámica de su propio color (solo 1 vez por archivo)
                duplicatedItems.push(await generateHeaderItem(clientId, clientCache.text, clientCache.color));

                // Acomodación dividida dinámicamente según maxSizeBytes
                const canvases = packItems(duplicatedItems);

                let safeName = clientId.replace(/[\/\?<>\\:\*\|"]/g, '-').trim();
                console.log(`     [·] Procesando TIF Único para Cliente [${clientCache.text}]...`);

                const simulation = canvases[0]; // Solo habrá un canvas
                const canvasHeight = Math.round(simulation.localMaxY + (gap_px * 2));
                const finalPath = path.join(outDir, `${safeName}.tif`);

                // Procesar Rotaciones Físicas en Memoria antes de Componer
                const processedItems = await Promise.all(simulation.placedLocally.map(async (pItem) => {
                    let finalBuffer = pItem.input;
                    if (pItem.rotated) {
                        finalBuffer = await sharp(pItem.input).rotate(90, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
                    }
                    return {
                        input: finalBuffer,
                        left: pItem.left,
                        top: pItem.top
                    };
                }));

                const baseBuffer = await sharp({
                    create: { width: maxW_px, height: canvasHeight, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } },
                    limitInputPixels: false
                }).composite(processedItems).raw().toBuffer({ resolveWithObject: true });

                let finalScale = 1.0;
                const maxBytes = config.maxSizeMB * 1024 * 1024;
                const maxPixels = maxBytes / 4;
                const totalPixels = maxW_px * canvasHeight;

                let baseDpi = config.dpi || 300;
                let finalDpi = baseDpi;
                let finalW = maxW_px;
                let finalH = canvasHeight;

                const maxMBLabel = Math.round(maxBytes / (1024 * 1024));

                if (totalPixels > maxPixels) {
                    finalScale = Math.sqrt(maxPixels / totalPixels);
                    finalW = Math.round(maxW_px * finalScale);
                    finalH = Math.round(canvasHeight * finalScale);
                    finalDpi = Math.round(baseDpi * finalScale);

                    const originalMB = (totalPixels * 4) / (1024 * 1024);
                    if (originalMB > 450) {
                        console.error(`       [ALERTA] La lona superaba los ${Math.round(originalMB)}MB. Reducirla a ${maxMBLabel}MB causará una DISMINUCIÓN SIGNIFICATIVA de calidad visual (Bajando a ${finalDpi} DPI).`);
                    } else {
                        console.log(`       [~] RAM Excede ${maxMBLabel}MB. Reduciendo píxeles y bajando a ${finalDpi} DPI para mantener medidas físicas intactas.`);
                    }
                } else {
                    console.log(`       [~] Generando TIF a resolución real de ${finalDpi} DPI...`);
                }

                let sharpProcess = sharp(baseBuffer.data, { raw: baseBuffer.info });

                if (finalScale < 1.0) {
                    sharpProcess = sharpProcess.resize(finalW, finalH, { kernel: sharp.kernel.lanczos3, fastShrinkOnLoad: false });
                }

                const tiffBuffer = await sharpProcess
                    .withMetadata({ density: finalDpi })
                    .tiff({ compression: 'lzw', squash: true })
                    .toBuffer();

                fs.writeFileSync(finalPath, tiffBuffer);
                const mb = (tiffBuffer.length / (1024 * 1024)).toFixed(2);
                console.log(`      > [ÉXITO] Lona generada: ${safeName}.tif (${mb} MB)`);

                let globalPct = Math.round(((processedFiles + (processedClients / validClients.length)) / psdFiles.length) * 100);
                console.log(`##PROGRESS:${globalPct}`);
            }
        } catch (e) {
            console.error(`Error de parseo en ${file}:`, e);
        }
        processedFiles++;
        console.log(`##PROGRESS:${Math.round((processedFiles / psdFiles.length) * 100)}`);
    }
    console.log(`\n>> Algoritmo Finalizado >>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    run();
}
