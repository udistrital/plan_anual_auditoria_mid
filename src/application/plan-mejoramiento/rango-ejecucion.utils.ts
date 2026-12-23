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

/**
 * Valida la fecha fin del plan (#979): entre la apertura y la apertura más 12 meses, ambos días incluidos.
 * Puede ser cualquier día, no solo hábil. Devuelve el motivo del rechazo o `null` si es válida.
 */
export function motivoFechaFinPlanFueraDeRango(
  fechaApertura: Date | string,
  fechaFinPlan: Date | string | null | undefined,
): string | null {
  if (fechaFinPlan == null || fechaFinPlan === '') {
    return 'La fecha fin del plan es obligatoria';
  }
  let diaFin: string;
  try {
    diaFin = fechaBogota(fechaFinPlan);
  } catch {
    return 'La fecha fin del plan no es una fecha válida';
  }
  const diaApertura = fechaBogota(fechaApertura);
  if (diaFin < diaApertura) {
    return `La fecha fin del plan (${diaFin}) no puede ser anterior a su inicio (${diaApertura})`;
  }
  const limite = ultimoDiaEjecucion(fechaApertura);
  if (diaFin > limite) {
    return `La fecha fin del plan (${diaFin}) no puede superar ${MESES_MAXIMOS_EJECUCION} meses desde su inicio (${limite})`;
  }
  return null;
}

/**
 * Una acción no puede terminar después del fin del plan (#979). Sin fecha fin del plan no hay tope adicional.
 * Devuelve el motivo del rechazo o `null`.
 */
export function motivoAccionDespuesDelPlan(
  fechaFinAccion: Date | string | null | undefined,
  fechaFinPlan: Date | string | null | undefined,
): string | null {
  if (!fechaFinAccion || !fechaFinPlan) return null;
  const diaAccion = fechaBogota(fechaFinAccion);
  const diaPlan = fechaBogota(fechaFinPlan);
  return diaAccion > diaPlan
    ? `La fecha límite de ejecución (${diaAccion}) no puede ser posterior a la fecha fin del plan (${diaPlan})`
    : null;
}
