// PATRON ADAPTADOR TECNOLÓGICO
// Este archivo actúa como una "Caja Negra" conectora entre la Interfaz Web y el Motor Crudo de Node.
// Si deseas cambiar el algoritmo en el futuro, simplemente cambia la ruta de importación de abajo.

import { run as algorithmRun } from './pipeline_v4.js';

export async function executePipeline() {
    console.log("=== INICIANDO ADAPTADOR DE EJECUCIÓN ===");
    try {
        await algorithmRun();
        console.log("=== ADAPTADOR: EJECUCIÓN FINALIZADA ===");
        return true;
    } catch (error) {
        console.error("=== ADAPTADOR: ERROR FATAL ===", error);
        throw error;
    }
}
