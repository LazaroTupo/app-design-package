import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { fileURLToPath } from 'url';
import { app } from 'electron';

const require = createRequire(import.meta.url);
const { readPsd, initializeCanvas } = require('ag-psd');

// Archivo V4: Un TIF independiente por Cliente usando Inteligencia Tri-Nivel V3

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
        if (imgData[i+3] > 60) {
            rSum += imgData[i]; gSum += imgData[i+1]; bSum += imgData[i+2]; cnt++;
        }
    }
    
    if (cnt === 0) return "#000000";
    let aR = rSum/cnt, aG = gSum/cnt, aB = bSum/cnt;
    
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
    
    const buf = await sharp({ create: { width: w, height: h, channels: 4, background: {r:0,g:0,b:0,alpha:0} } }).composite(composites).png().toBuffer();
    const scaled = await upscaleItem(buf, w, h);
    return { width: scaled.w, height: scaled.h, pixelData: scaled.buf, name: "Merged_Level3" };
}

function packItems(items) {
    let shelves = [];
    let placedLocally = [];
    let localMaxY = 0;
    
    let headerItem = items.find(i => i.name === 'Cabecera');
    let itemPool = items.filter(i => i.name !== 'Cabecera').sort((a,b) => (b.width * b.height) - (a.width * a.height));

    if (headerItem) {
        let newY = gap_px;
        shelves.push({ y: newY, height: headerItem.height, usedWidth: headerItem.width + gap_px });
        placedLocally.push({ input: headerItem.pixelData, rotated: false, left: Math.round(gap_px), top: Math.round(newY) });
        localMaxY = newY + headerItem.height;
    }

    for (const item of itemPool) {
        let placed = false;
        for (const shelf of shelves) {
            let fitsNormal = (shelf.usedWidth + item.width + gap_px <= maxW_px - gap_px) && (item.height <= shelf.height);
            let fitsRotated = (shelf.usedWidth + item.height + gap_px <= maxW_px - gap_px) && (item.width <= shelf.height);
            
            if (item.isSvg || item.name === 'Cabecera') fitsRotated = false;

            if (fitsNormal && fitsRotated) {
                let wasteNormal = shelf.height - item.height;
                let wasteRotated = shelf.height - item.width;
                if (wasteRotated < wasteNormal) fitsNormal = false; 
                else fitsRotated = false;
            }

            if (fitsNormal) {
                placedLocally.push({ input: item.pixelData, rotated: false, left: Math.round(shelf.usedWidth + gap_px), top: Math.round(shelf.y) });
                shelf.usedWidth += item.width + gap_px;
                if (shelf.y + item.height > localMaxY) localMaxY = shelf.y + item.height;
                placed = true;
                break;
            } else if (fitsRotated) {
                placedLocally.push({ input: item.pixelData, rotated: true, left: Math.round(shelf.usedWidth + gap_px), top: Math.round(shelf.y) });
                shelf.usedWidth += item.height + gap_px;
                if (shelf.y + item.width > localMaxY) localMaxY = shelf.y + item.width;
                placed = true;
                break;
            }
        }
        
        if (!placed) {
            let rotateFallback = false;
            if (item.width + gap_px*2 > maxW_px && item.height + gap_px*2 <= maxW_px && !item.isSvg) {
                rotateFallback = true;
            }
            
            let newY = shelves.length > 0 ? shelves[shelves.length - 1].y + shelves[shelves.length - 1].height + gap_px : gap_px;
            
            if (!rotateFallback) {
                shelves.push({ y: newY, height: item.height, usedWidth: item.width + gap_px });
                placedLocally.push({ input: item.pixelData, rotated: false, left: Math.round(gap_px), top: Math.round(newY) });
                if (newY + item.height > localMaxY) localMaxY = newY + item.height;
            } else {
                shelves.push({ y: newY, height: item.width, usedWidth: item.height + gap_px });
                placedLocally.push({ input: item.pixelData, rotated: true, left: Math.round(gap_px), top: Math.round(newY) });
                if (newY + item.width > localMaxY) localMaxY = newY + item.width;
            }
        }
    }
    return { placedLocally, localMaxY };
}

export async function run() {
    const configPath = path.join(app.getPath('userData'), 'config.json');
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    maxW_px = cmToPx(config.maxWidthCm);
    gap_px = cmToPx(1.0);

    console.log(`>> Pipeline V4 (Independiente Tri-Nivel) Iniciado >>\n`);
    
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

    for (const file of psdFiles) {
        console.log(`\n================================`);
        console.log(`  -> Diseccionando archivo global: ${file}`);
        
        try {
            const buf = fs.readFileSync(path.join(inDir, file));
            const psd = readPsd(buf, { skipThumbnail: true });
            if (!psd.children) continue;

            for (const child of psd.children) {
                if (!child.children) continue;
                if (child.name.trim().toUpperCase() === 'PLANTILLA') continue;
                
                const clientId = child.name.trim();
                let clientCache = { items: [], text: clientId, color: "#3b82f6", foundN: false }; // Por defecto Azul
                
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
                            const co = (n) => { if(n.children) n.children.forEach(co); else if(n.canvas || n.imageData) rawNodes.push(n); };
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

                console.log(`     [·] Procesando TIF Único para Cliente [${clientCache.text}]...`);
                
                // Sumamos la cabecera dinámica de su propio color
                clientCache.items.push(await generateHeaderItem(clientId, clientCache.text, clientCache.color));
                
                // Acomodación cerrada a 1 lona
                const simulation = packItems(clientCache.items);
                const canvasHeight = Math.round(simulation.localMaxY + (gap_px * 2));
                
                let safeName = clientId.replace(/[\/\?<>\\:\*\|"]/g, '-').trim();
                console.log(`     [·] Procesando TIF Único para Cliente [${clientCache.text}]...`);
                
                // Procesar Rotaciones Físicas en Memoria antes de Componer
                const processedItems = await Promise.all(simulation.placedLocally.map(async (pItem) => {
                    let finalBuffer = pItem.input;
                    if (pItem.rotated) {
                        finalBuffer = await sharp(pItem.input).rotate(90, { background: {r:0,g:0,b:0,alpha:0} }).png().toBuffer();
                    }
                    return {
                        input: finalBuffer,
                        left: pItem.left,
                        top: pItem.top
                    };
                }));
                
                let pipeline = sharp({
                    create: { width: maxW_px, height: canvasHeight, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } },
                    limitInputPixels: false
                }).composite(processedItems);

                const finalPath = path.join(outDir, `${safeName}.tif`);
                
                await pipeline.withMetadata({ density: config.dpi }).tiff({ compression: 'lzw', squash: true }).toFile(finalPath);
                const mb = (fs.statSync(finalPath).size / (1024 * 1024)).toFixed(2);
                console.log(`      > [ÉXITO] Lona generada: ${safeName}.tif (${mb} MB)`);
            }
        } catch(e) {
            console.error(`Error de parseo en ${file}:`, e);
        }
    }
    console.log(`\n>> Algoritmo Finalizado >>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    run();
}
