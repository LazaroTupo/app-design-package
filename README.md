# Motor de Empaquetado Industrial para Plotter (PSD/PSB a TIF)

Este proyecto contiene un conjunto de algoritmos de **Bin Packing de Alta Eficiencia** diseñados específicamente para el entorno textil industrial. Su objetivo es leer archivos crudos de Photoshop (`.psd`, `.psb`) que contienen múltiples pedidos desordenados, diseccionarlos quirúrgicamente capa por capa, agruparlos inteligentemente y acomodarlos ("entrelatarlos") minimizando el desperdicio de lona en rollos de **57cm** (o el ancho configurable).

El proyecto actualmente aloja los dos motores definitivos: **Pipeline V3** (Archivos Globales Segmentados) y **Pipeline V4** (Archivos por Cliente). Ambas versiones comparten una inteligencia artificial geométrica y de análisis óptico.

---

## La Arquitectura "Tri-Nivel" (Estructura de Photoshop Exigida)

Para que el algoritmo funcione y no fragmente el arte de manera errónea, el archivo de Photoshop debe seguir reglas jerárquicas muy específicas. El escáner buscará exhaustivamente **3 niveles** dentro del archivo (omitiendo automáticamente cualquier carpeta llamada `PLANTILLA`):

### Nivel 1: Capa Identificativa "N" y Carpetas de Cliente
En el primer nivel se esperan carpetas con el nombre del cliente (o número de cliente) y, opcionalmente, de manera "suelta" en esta raíz, una capa de texto llamada estrictamente **`N`**.
- **El Ojo Lector Óptico:** Si el algoritmo encuentra la capa `N`, entrará a sus píxeles internamente, promediará el RGB del texto (ignorado fondos transparentes) y adivinará si el diseñador la pintó de Rojo, Verde o Negro. Luego, extraerá su texto (el número de pedido).
- Si un diseñador olvida poner la capa `N`, la consola arrojará una alerta `[AVISO]` y utilizará un color Azul `#3b82f6` estándar como plan de contingencia.

### Nivel 2: Prendas Individuales (Desacople)
Dentro de la carpeta del cliente pueden venir prendas sueltas o subcarpetas de Tallas (ej. `TALLA M`). 
- **La magia del Nivel 2:** Cualquier capa de dibujo rastrerizada que el script encuentre aquí será **desacoplada**. Pasará a ser una pieza tridimensional libre. Esto permite que el algoritmo rote y meta piezas pequeñas (como mangas y cuellos) dentro de los grandes huecos irregulares que dejan las piezas enormes (como pechos o espaldas), logrando una densidad de empaquetado.

### Nivel 3: Grupos Inamovibles (Sub-Carpetas dentro de Tallas)
Si dentro de la `TALLA M` hay una carpeta extra que adentro contiene 4 o 5 capas (por ejemplo, un escudo conformado por un texto, una estrella y un fondo), el algoritmo **bloquea esa carpeta**. Combinará los píxeles de todos sus elementos visuales en la memoria RAM y formará una sola "roca" unitaria para que nunca sea desperdigada por el algoritmo, preservando la integridad del diseño.

---

## Características Centrales del Algoritmo

1. **Testeo Inteligente de Rotación Geométrica:**
   Cada vez que el empaquetador "Tetris" intenta insertar una prenda o grupo en la lona, hace una simulación física: evalúa cómo cabe de forma normal, y cómo cabe rotada exactamente a **90 Grados**. El código compara ambas opciones y escoge autónomamente la postura matemática que "gaste menos milímetros de altura en la tela".

2. **Gaps y Espaciados Absolutos:**
   - La distancia asegurada entre cualquier par de retazos es de **1.0 cm** exacto de margen respirable sin choques.
   - Todo se mantiene automáticamente en su **Tamaño 1:1 Nativo** y la exportación inyecta explícitamente el `DPI` (Puntos Por Pulgada) dentro de la metadata del formato `.TIF` para blindarlo contra re-escalados externos al mandarlo al programa RIP.

3. **Cabecera "Label" Mínima al Tope Superior:**
   El encabezado donde va tu `[Número de Pedido] - [Nombre de Cliente]` no es arrojado al azar entre la sopa de ropa. Está estrictamente forzado a colocarse en la posición `Y = 0` (la cresta absolutal tope del bloque de cada cliente) y ha sido reducido matemáticamente a una minúscula franja horizontal de apenas 1cm de alto que encierra letras de 0.8cm, sin gastar nada de espacio alrededor.

---

## Uso de los Pipilines

### Opción A: Pipeline V3 (El Mosaico Global)
```bash
node pipeline_v3.js
```
Diseñado para ahorrar la mayor cantidad de material mezclando pedidos. 
- Extrae la ropa de TODOS los clientes de los archivos `.psb` y los comienza a embonar en la misma gigantesca tela infinita.
- Para ayudar en el corte humano posterior al acomodo masivo, traza una "Frontera" (línea negra de contorno topológico en Zig Zag) que enjaula a la perfección el arreglo de cliente "A", empuja físicamente los polígonos del lienzo **2 centímetros** de manera artificial, y recién mete la ropa del cliente "B", creando una barrera física gruesa perfecta para la cizalla.
- Posee un mecanismo de Censor de Peso (MaxMB en `config.json`): Si prevé que el mega-TIF pesará más de X Gigabytes, **renderiza el TIF hasta ese punto, corta la sábana virtual y abre el siguiente TIF**, garantizando que ninguna máquina de impresión se crashee.

### Opción B: Pipeline V4 (Aislamiento por Cliente)
```bash
node pipeline_v4.js
```
El motor V4 omite la mezcla global del V3 para generar limpieza absoluta en el flujo de carpetas de la empresa.
- Emplea también las rotaciones y los 3 niveles jerárquicos (el empaquetado ultra-denso), pero al terminar de analizar a un solo cliente, cierra repentinamente el lienzo allí mismo y genera automáticamente la exportación de un único archivo por cliente con su nombre de pedido: Ej. `outputs/903 545 496.tif`. No hay topologías ni cortes automáticos por peso excesivo porque cada lienzo le pertenece solamente a él.

---

## Modificación de Configuraciones

El archivo `config.json` gobierna las variables del universo tridimensional. Si el taller cambia el ancho de la londa o se calibra usando densidades en puntos diferidas, modifique este archivo y los milímetros computados por ambos scripts reaccionarán inmediatamente.

*Ejemplo:*
```json
{
  "dpi": 300,
  "maxWidthCm": 57.0,
  "maxSizeBytes": 214958080,
  ...
}
```

---

## Guía de Desarrollo y Compilación

### Requisitos previos
- [Node.js](https://nodejs.org/) v18 o superior
- Windows x64

### 1. Instalar dependencias
```bash
npm install
```

### 2. Correr en modo desarrollo (interfaz Electron en vivo)
```bash
npm run gui
```
Abre la interfaz gráfica directamente desde el código fuente. Ideal para probar cambios al vuelo sin necesidad de compilar.

### 3. Compilar el ejecutable distribuible (.exe portable)
```bash
npx electron-packager . MotorEmpaquetador --platform=win32 --arch=x64 --out=Release --ignore="^/(Release|inputs|outputs|test|\.git)" --overwrite
```
El ejecutable final quedará en:
```
Release/MotorEmpaquetador-win32-x64/MotorEmpaquetador.exe
```

### 4. Distribuir a otras computadoras
1. Comprimir **toda** la carpeta `Release/MotorEmpaquetador-win32-x64/` en un ZIP
2. Enviar ese ZIP por USB o red interna
3. La otra persona extrae el ZIP y ejecuta `MotorEmpaquetador.exe` — no requiere instalar Node.js ni nada adicional

> **Primera vez:** al abrir el programa se pedirá seleccionar las rutas de entrada y salida. Las rutas quedan guardadas automáticamente en `%AppData%\MotorEmpaquetador\config.json` de cada usuario para sesiones futuras.

### 5. Cambiar el motor activo (V3 ↔ V4)
Editar únicamente la línea de importación en `adapter.js`:
```js
// Pipeline V3 — mosaico global (todos los clientes en una lona compartida):
import { run as algorithmRun } from './pipeline_v3.js';

// Pipeline V4 — un TIF independiente por cliente:
import { run as algorithmRun } from './pipeline_v4.js';
```
No se requiere ningún otro cambio en el resto del sistema.
