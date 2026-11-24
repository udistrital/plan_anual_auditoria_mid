import { environment } from 'src/config/configuration';
import { fechaBogota, sumarMeses } from 'src/shared/utils/dias-habiles.util';

const { MESES_MAXIMOS_EJECUCION } = environment.PLAN_MEJORAMIENTO_FECHAS;

/** Último día (de Bogotá, `AAAA-MM-DD`) permitido como fecha límite de ejecución de una acción. */
export function ultimoDiaEjecucion(fechaApertura: Date | string): string {
  return fechaBogota(sumarMeses(fechaApertura, MESES_MAXIMOS_EJECUCION));
}

/**
 * Valida que la fecha límite de ejecución de una acción esté entre la apertura del plan y la apertura
 * más 12 meses, ambos días incluidos. Compara días de Bogotá: la hora no cuenta.
 * Devuelve el motivo del rechazo o `null` si está en rango.
 */
export function motivoFechaFinFueraDeRango(
  fechaApertura: Date | string,
  fechaFin: Date | string | null | undefined,
): string | null {
  if (fechaFin == null || fechaFin === '') {
    return 'La fecha límite de ejecución es obligatoria';
  }
  let diaFin: string;
  try {
    diaFin = fechaBogota(fechaFin);
  } catch {
    return 'La fecha límite de ejecución no es una fecha válida';
  }
  const diaApertura = fechaBogota(fechaApertura);
  if (diaFin < diaApertura) {
    return `La fecha límite de ejecución (${diaFin}) no puede ser anterior al inicio del plan (${diaApertura})`;
  }
  const limite = ultimoDiaEjecucion(fechaApertura);
  if (diaFin > limite) {
    return `La fecha límite de ejecución (${diaFin}) no puede superar ${MESES_MAXIMOS_EJECUCION} meses desde el inicio del plan (${limite})`;
  }
  return null;
}
