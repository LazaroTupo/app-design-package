# Notas de Compatibilidad y Arquitectura (Linux / Windows)

Este documento resume los cambios estructurales críticos realizados en la aplicación para asegurar que funcione perfectamente tanto en Windows como en Linux de forma portable, resolviendo conflictos técnicos nativos entre Electron y las librerías gráficas de Node (`sharp` y `@napi-rs/canvas`).

## 1. Arquitectura de Procesos Aislados (`adapter.js`)
**Problema:** En Linux, ejecutar procesamiento pesado de imágenes (`sharp`, `canvas`) directamente dentro del hilo principal de Electron causaba que las librerías del sistema (GLib, GTK) colisionaran con las integradas en Electron, provocando errores catastróficos (`SIGTRAP` y aserciones `G_IS_OBJECT`).

**Solución:** 
Se implementó un patrón de aislamiento de subprocesos usando `child_process.fork()` en `adapter.js`.
- Ahora, cuando se inicia el empaquetado, Electron genera un proceso puro de Node.js en segundo plano, completamente divorciado del motor de la interfaz de usuario (Chromium/GTK).
- Esto no solo previene los crasheos en Linux, sino que **mejora la estabilidad general en Windows**, asegurando que si una lona gigante devora demasiada RAM, colapsará el subproceso pero nunca congelará o cerrará la Interfaz Gráfica (GUI) principal.

## 2. Filtro de Consola (`adapter.js`)
**Problema:** Algunas instalaciones de Linux arrojan advertencias internas (`GLib-GObject-CRITICAL` o `VIPS-WARNING`) a través del canal de errores estándar (`stderr`) cuando se liberan punteros de memoria de `sharp`, incluso si el proceso fue exitoso. Esto inundaba la pantalla negra de la consola de la app y asustaba al usuario.

**Solución:** 
El canal `stderr` capturado por `fork()` ahora cuenta con un filtro estricto. Las líneas inofensivas de GLib o VIPS son ignoradas en código silenciosamente y nunca se envían a la GUI. Todos los demás errores reales se muestran como de costumbre.

## 3. Flags de Estabilidad de Electron (`main.js`)
**Problema:** La mera inicialización de características multimedia modernas de Electron v41 choca con los controladores de escritorio de ciertas distribuciones de Linux (Ubuntu, Fedora).

**Solución:** 
Se añadieron directivas específicas antes de inicializar la app, protegidas estrictamente para **actuar solo en Linux**:
```javascript
if (process.platform === 'linux') {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('disable-gpu');
    app.commandLine.appendSwitch('disable-features', 'GlobalMediaControls,MediaRouter');
}
```
*Nota importante:* **Esto no afecta a Windows.** Al compilar y abrir en Windows, estas banderas se ignoran y la aplicación usará la aceleración de hardware con normalidad.

## 4. Persistencia de Configuración entre Procesos (`config-path.js`)
**Problema:** Cuando el `adapter.js` lanzaba el algoritmo en su propio subproceso Node, este subproceso ya no tenía acceso directo al contexto de Electron (`app.getPath('userData')`), por lo que no sabía dónde leer el `config.json` del usuario en un ejecutable portable.

**Solución:** 
Antes de lanzar el subproceso, Electron calcula la ruta absoluta correcta de la configuración del usuario y se la inyecta al subproceso de Node mediante una variable de entorno: `process.env.CONFIG_OVERRIDE_PATH`.
El helper `config-path.js` prioriza esta variable por encima de todo. Esto garantiza que la configuración que modifiques en el panel visual se aplique instantáneamente al motor de cálculo, ya sea en Windows, Linux o MacOS.

---
**En conclusión:** Cuando vuelvas a Windows y compiles tu aplicación (`npm run build`), no tienes que revertir ninguno de estos cambios. Esta nueva arquitectura multi-proceso es el estándar profesional de la industria para aplicaciones Electron que realizan cálculos pesados o manejan archivos muy grandes.
