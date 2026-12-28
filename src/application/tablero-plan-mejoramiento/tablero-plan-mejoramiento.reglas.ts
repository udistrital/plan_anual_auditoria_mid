import { environment } from 'src/config/configuration';
import {
  fechaBogota,
  sumarDiasHabiles,
} from 'src/shared/utils/dias-habiles.util';
import { clasificarAccion } from '../gestion-acciones/gestion-acciones.service';
import {
  AccionTablero,
  ConjuntoTablero,
  DatosCrud,
  ESTADOS_EJECUCION,
  EstadoEjecucion,
  FiltrosTablero,
  GRUPOS_ACCION,
  GRUPOS_PLAN,
  GrupoPlan,
  OrigenPlan,
  PlanCrud,
  PlanTablero,
  RANGOS_CALIFICACION,
  RangoCalificacion,
  SEMAFOROS,
  SIN_DEPENDENCIA,
  SIN_FECHA,
  SegmentoAcciones,
  Semaforo,
} from './tablero-plan-mejoramiento.tipos';

const {
  AUDITORIA_ESTADO,
  PLAN_MEJORAMIENTO_ESTADO: ESTADO,
  ACCION_MEJORA,
  ACCION_MEJORA_ESTADO,
  TABLERO_PLAN_MEJORAMIENTO: TABLERO,
} = environment;

const MS_POR_DIA = 86_400_000;

/** Día de una fecha de calendario: se guardan como instante UTC y el día que vale es el de UTC. */
const diaCalendario = (fecha: string): string =>
  new Date(fecha).toISOString().substring(0, 10);

export const porcentaje = (parte: number, total: number): number | null =>
  total ? Math.round((parte / total) * 100) : null;

// ── Clasificación ───────────────────────────────────────────

const GRUPO_POR_ESTADO = new Map<number, GrupoPlan>([
  [ESTADO.SIN_PLAN_MEJORAMIENTO, 'SIN_FORMULAR'],
  [ESTADO.CREANDO_PLAN_MEJORAMIENTO, 'EN_FORMULACION'],
  [ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR, 'EN_REVISION'],
  [ESTADO.RECHAZADO_PLAN_MEJORAMIENTO, 'CON_OBSERVACIONES'],
  [ESTADO.APROBADO_PLAN_MEJORAMIENTO, 'APROBADO'],
  [ESTADO.FIN_PLAN_MEJORAMIENTO, 'FINALIZADO'],
]);

/**
 * Grupo del plan. Un estado que no está en la tabla es un paso intermedio de la formulación
 * (p. ej. la firma de las dependencias, #979): el plan no se pierde de los conteos.
 */
export function grupoDelPlan(estadoId: number | null): GrupoPlan {
  if (estadoId === null) return 'SIN_FORMULAR';
  return GRUPO_POR_ESTADO.get(estadoId) ?? 'EN_FORMULACION';
}

/** Último día para la etapa en la que está el plan; null si no aplica o falta la fecha base. */
export function plazoDelPlan(plan: PlanCrud, grupo: GrupoPlan): string | null {
  const habiles = (base: string | null, dias: number) =>
    base ? fechaBogota(sumarDiasHabiles(base, dias)) : null;

  switch (grupo) {
    case 'SIN_FORMULAR':
    case 'EN_FORMULACION':
      // Internas: desde la aprobación del informe final. Externas: desde su registro en SISIFO.
      return plan.fecha_limite
        ? diaCalendario(plan.fecha_limite)
        : habiles(
            plan.fecha_aprobacion_informe ?? plan.fecha_registro_externa,
            TABLERO.DIAS_FORMULACION_PLAN,
          );
    case 'CON_OBSERVACIONES':
      return habiles(plan.fecha_estado, TABLERO.DIAS_FORMULACION_PLAN);
    case 'EN_REVISION':
      return habiles(plan.fecha_estado, TABLERO.DIAS_REVISION_PLAN_AUDITOR);
    default:
      return null;
  }
}

/** Cumplida → Vencida → En ejecución → Pendiente: gana la primera que se cumpla. */
export function estadoEjecucion(
  accion: {
    eficaz: boolean;
    dias_para_vencer: number | null;
    grupo: string;
    fecha_inicio: string | null;
  },
  hoy: Date,
): EstadoEjecucion {
  if (accion.eficaz) return 'CUMPLIDA';
  if (accion.dias_para_vencer !== null && accion.dias_para_vencer < 0) {
    return 'VENCIDA';
  }
  const inicio =
    accion.fecha_inicio !== null &&
    diaCalendario(accion.fecha_inicio) <= fechaBogota(hoy);
  return inicio || accion.grupo !== 'PENDIENTE_HABILITAR'
    ? 'EN_EJECUCION'
    : 'PENDIENTE';
}

export function semaforo(
  eficaz: boolean,
  diasParaVencer: number | null,
): Semaforo | null {
  if (eficaz) return null;
  if (diasParaVencer === null) return 'SIN_FECHA';
  if (diasParaVencer < 0) return 'VENCIDA';
  return diasParaVencer <= ACCION_MEJORA.DIAS_RIESGO ? 'POR_VENCER' : 'AL_DIA';
}

export const estaAprobado = (plan: PlanTablero): boolean =>
  plan.grupo === 'APROBADO' || plan.grupo === 'FINALIZADO';

/**
 * Clasifica los datos del CRUD con las mismas reglas de Gestión de Acciones y Formulación de
 * Planes, para que las cifras coincidan. `fuenteDe` completa la fuente de los planes que no la tienen.
 */
export function clasificarDatos(
  datos: DatosCrud,
  fuenteDe: (plan: PlanCrud) => number | null,
  hoy: Date,
): ConjuntoTablero {
  const planes = datos.planes
    .map((plan): PlanTablero => {
      const grupo = grupoDelPlan(plan.estado_id);
      const plazo = plazoDelPlan(plan, grupo);
      return {
        ...plan,
        fuente: fuenteDe(plan),
        grupo,
        plazo,
        fuera_de_plazo: plazo !== null && plazo < fechaBogota(hoy),
      };
    })
    // Formulación de Planes solo muestra auditorías con el informe final aprobado
    .filter(
      (p) =>
        p.origen === 'EXTERNA' ||
        estaAprobado(p) ||
        p.estado_auditoria_id === AUDITORIA_ESTADO.APROBADO_INFORME_FINAL_JEFE,
    );

  const planPorId = new Map(planes.map((p) => [p._id, p]));
  const acciones: AccionTablero[] = [];
  for (const accion of datos.acciones) {
    const plan = planPorId.get(accion.plan_mejoramiento_id);
    if (!plan || accion.estado_id === ACCION_MEJORA_ESTADO.RECHAZADA) continue;
    const { grupo, eficaz, dias_para_vencer } = clasificarAccion(accion, hoy);
    acciones.push({
      ...accion,
      plan,
      grupo,
      eficaz,
      dias_para_vencer,
      estado_ejecucion: estadoEjecucion(
        { ...accion, grupo, eficaz, dias_para_vencer },
        hoy,
      ),
      semaforo: semaforo(eficaz, dias_para_vencer),
    });
  }
  return { planes, acciones };
}

// ── Alcance por rol ─────────────────────────────────────────

const lidera = (accion: AccionTablero, dependencias: Set<number>): boolean =>
  accion.responsables.some(
    (r) => r.lider && dependencias.has(Number(r.dependencia_id)),
  );

/** Planes donde la persona es auditor de la auditoría de origen o del plan. */
export function alcanceAuditor(
  c: ConjuntoTablero,
  personaId: number,
): ConjuntoTablero {
  return conPlanes(
    c,
    (p) =>
      p.auditores.some((a) => Number(a.auditor_id) === personaId) ||
      p.auditores_auditoria.some((id) => Number(id) === personaId),
  );
}

/** Solo las acciones que lideran sus dependencias, y los planes que tienen alguna. */
export function alcanceAuditado(
  c: ConjuntoTablero,
  dependenciaIds: number[],
): ConjuntoTablero {
  const dependencias = new Set(dependenciaIds.map(Number));
  const acciones = c.acciones.filter((a) => lidera(a, dependencias));
  const planes = new Set(acciones.map((a) => a.plan));
  return { planes: c.planes.filter((p) => planes.has(p)), acciones };
}

/** Planes que el ejecutor tiene asignados. */
export function alcanceEjecutor(
  c: ConjuntoTablero,
  planIds: string[],
): ConjuntoTablero {
  const ids = new Set(planIds);
  return conPlanes(c, (p) => p._id !== null && ids.has(p._id));
}

function conPlanes(
  c: ConjuntoTablero,
  cumple: (p: PlanTablero) => boolean,
): ConjuntoTablero {
  const planes = c.planes.filter(cumple);
  const visibles = new Set(planes);
  return { planes, acciones: c.acciones.filter((a) => visibles.has(a.plan)) };
}

// ── Filtros ─────────────────────────────────────────────────

/** Dependencias por las que cuenta una acción: la líder o, si se piden, también las de apoyo. */
function dependenciasDe(accion: AccionTablero, incluirApoyo: boolean) {
  const ids = accion.responsables
    .filter((r) => r.lider || incluirApoyo)
    .map((r) => Number(r.dependencia_id));
  return ids.length ? [...new Set(ids)] : [SIN_DEPENDENCIA];
}

/**
 * Aplica los filtros a planes y acciones a la vez. Las acciones que quedan son solo las de planes
 * aprobados o finalizados: las de planes en formulación todavía pueden cambiar.
 */
export function filtrar(
  c: ConjuntoTablero,
  f: FiltrosTablero,
): ConjuntoTablero {
  const permite = <T>(valores: T[], valor: T) =>
    !valores.length || valores.includes(valor);
  const deDependencia = (a: AccionTablero) =>
    !f.dependencia_ids.length ||
    dependenciasDe(a, f.incluir_apoyo).some((id) =>
      f.dependencia_ids.includes(id),
    );
  const planesConAcciones = new Set(
    c.acciones.filter(deDependencia).map((a) => a.plan),
  );

  const filtrado = conPlanes(
    c,
    (p) =>
      permite(f.fuente_ids, p.fuente as number) &&
      permite(f.tipo_evaluacion_ids, p.tipo_evaluacion_id as number) &&
      permite(f.estados_plan, p.grupo) &&
      (f.auditor_id === undefined ||
        p.auditores.some((a) => Number(a.auditor_id) === f.auditor_id)) &&
      (!f.dependencia_ids.length ||
        planesConAcciones.has(p) ||
        p.dependencia_ids.some((id) => f.dependencia_ids.includes(Number(id)))),
  );
  return {
    planes: filtrado.planes,
    acciones: filtrado.acciones.filter((a) => {
      if (!estaAprobado(a.plan) || !deDependencia(a)) return false;
      if (!permite(f.estados_accion, a.estado_ejecucion)) return false;
      if (!f.vence_desde && !f.vence_hasta) return true;
      if (!a.fecha_fin) return false;
      const dia = diaCalendario(a.fecha_fin);
      return (
        (!f.vence_desde || dia >= f.vence_desde) &&
        (!f.vence_hasta || dia <= f.vence_hasta)
      );
    }),
  };
}

export function rangoCalificacion(
  accion: Pick<AccionTablero, 'calificacion' | 'eficaz'>,
): RangoCalificacion | null {
  if (accion.calificacion === null) return null;
  if (accion.eficaz) return 'EFICAZ';
  return accion.calificacion < 60 ? 'MENOR_60' : 'ENTRE_60_79';
}

const mesDe = (accion: AccionTablero): string =>
  accion.fecha_fin
    ? diaCalendario(accion.fecha_fin).substring(0, 7)
    : SIN_FECHA;

/** Acciones de una parte del tablero, de la más atrasada a la más lejana; sin fecha, al final. */
export function accionesDelSegmento(
  acciones: AccionTablero[],
  s: SegmentoAcciones,
  incluirApoyo: boolean,
): AccionTablero[] {
  const orden = (a: AccionTablero) => a.dias_para_vencer ?? Infinity;
  return acciones
    .filter(
      (a) =>
        (!s.semaforos.length ||
          (a.semaforo !== null && s.semaforos.includes(a.semaforo))) &&
        (!s.grupo || a.grupo === s.grupo) &&
        (s.dependencia_lider_id === undefined ||
          dependenciasDe(a, incluirApoyo).includes(s.dependencia_lider_id)) &&
        (!s.plan_id || a.plan_mejoramiento_id === s.plan_id) &&
        (!s.mes || mesDe(a) === s.mes) &&
        (!s.rango_calificacion ||
          rangoCalificacion(a) === s.rango_calificacion),
    )
    .sort((a, b) => {
      const [x, y] = [orden(a), orden(b)];
      return x === y
        ? a.no_accion.localeCompare(b.no_accion, 'es', { numeric: true })
        : x - y;
    });
}

// ── Indicadores ─────────────────────────────────────────────

const contar = <T>(lista: T[], cumple: (x: T) => boolean): number =>
  lista.reduce((n, x) => n + (cumple(x) ? 1 : 0), 0);

const ORIGENES: OrigenPlan[] = ['INTERNA', 'EXTERNA'];

export function calcularResumen({ planes, acciones }: ConjuntoTablero) {
  const eficaces = contar(acciones, (a) => a.eficaz);
  // "A la fecha": acciones que ya debían terminar (fecha fin hasta hoy)
  const debidas = acciones.filter(
    (a) => a.dias_para_vencer !== null && a.dias_para_vencer <= 0,
  );
  const cumplidasALaFecha = contar(debidas, (a) => a.eficaz);
  const vencidas = acciones.filter((a) => a.semaforo === 'VENCIDA');

  return {
    planes: {
      total: planes.length,
      por_origen: ORIGENES.map((origen) => ({
        origen,
        total: contar(planes, (p) => p.origen === origen),
      })),
      por_estado: GRUPOS_PLAN.map((grupo) => {
        const delGrupo = planes.filter((p) => p.grupo === grupo);
        return {
          grupo,
          total: delGrupo.length,
          fuera_de_plazo: contar(delGrupo, (p) => p.fuera_de_plazo),
          por_origen: ORIGENES.map((origen) => ({
            origen,
            total: contar(delGrupo, (p) => p.origen === origen),
          })),
        };
      }),
      formulacion_fuera_plazo: contar(
        planes,
        (p) => p.fuera_de_plazo && p.grupo !== 'EN_REVISION',
      ),
      revision_fuera_plazo: contar(
        planes,
        (p) => p.fuera_de_plazo && p.grupo === 'EN_REVISION',
      ),
    },
    acciones: {
      total: acciones.length,
      eficaces,
      avance_pct: porcentaje(eficaces, acciones.length),
      con_fecha_cumplida: debidas.length,
      cumplidas_a_la_fecha: cumplidasALaFecha,
      cumplimiento_pct: porcentaje(cumplidasALaFecha, debidas.length),
      por_origen: ORIGENES.map((origen) => {
        const delOrigen = acciones.filter((a) => a.plan.origen === origen);
        const eficacesOrigen = contar(delOrigen, (a) => a.eficaz);
        return {
          origen,
          total: delOrigen.length,
          eficaces: eficacesOrigen,
          avance_pct: porcentaje(eficacesOrigen, delOrigen.length),
          vencidas: contar(delOrigen, (a) => a.semaforo === 'VENCIDA'),
        };
      }),
      por_estado_ejecucion: ESTADOS_EJECUCION.map((estado) => ({
        estado,
        total: contar(acciones, (a) => a.estado_ejecucion === estado),
      })),
      semaforo: SEMAFOROS.map((s) => ({
        semaforo: s,
        total: contar(acciones, (a) => a.semaforo === s),
      })),
      max_dias_atraso: vencidas.reduce(
        (max, a) => Math.max(max, -(a.dias_para_vencer as number)),
        0,
      ),
    },
  };
}

export interface FilaAvance<Id> {
  id: Id;
  total: number;
  cumplidas: number;
  en_curso: number;
  vencidas: number;
  avance_pct: number;
}

/** Avance por cada clave de las acciones, de menor a mayor. */
function avancePor<Id>(
  acciones: AccionTablero[],
  claves: (a: AccionTablero) => Id[],
): FilaAvance<Id>[] {
  const grupos = new Map<Id, AccionTablero[]>();
  for (const accion of acciones) {
    for (const clave of claves(accion)) {
      grupos.set(clave, [...(grupos.get(clave) ?? []), accion]);
    }
  }
  return [...grupos]
    .map(([id, lista]) => {
      const cumplidas = contar(lista, (a) => a.estado_ejecucion === 'CUMPLIDA');
      const vencidas = contar(lista, (a) => a.estado_ejecucion === 'VENCIDA');
      return {
        id,
        total: lista.length,
        cumplidas,
        vencidas,
        en_curso: lista.length - cumplidas - vencidas,
        avance_pct: porcentaje(cumplidas, lista.length) as number,
      };
    })
    .sort((a, b) => a.avance_pct - b.avance_pct || b.vencidas - a.vencidas);
}

export const avancePorPlan = (acciones: AccionTablero[]) =>
  avancePor(acciones, (a) => [a.plan_mejoramiento_id]);

/** Con un filtro de dependencias activo solo se muestran esas, aunque la acción tenga más. */
export const avancePorDependencia = (
  acciones: AccionTablero[],
  f: Pick<FiltrosTablero, 'dependencia_ids' | 'incluir_apoyo'>,
) =>
  avancePor(acciones, (a) =>
    dependenciasDe(a, f.incluir_apoyo).filter(
      (id) => !f.dependencia_ids.length || f.dependencia_ids.includes(id),
    ),
  );

export function calcularSeguimiento(acciones: AccionTablero[], hoy: Date) {
  const meses = [...new Set(acciones.map(mesDe))].sort((a, b) =>
    // "SIN_FECHA" va al final
    a === SIN_FECHA ? 1 : b === SIN_FECHA ? -1 : a.localeCompare(b),
  );
  const esperando = acciones.filter((a) => a.grupo === 'EN_REVISION');
  const dias = esperando
    .filter((a) => a.fecha_ultimo_soporte)
    .map((a) =>
      Math.max(
        0,
        (hoy.getTime() - new Date(a.fecha_ultimo_soporte).getTime()) /
          MS_POR_DIA,
      ),
    );

  return {
    mes_actual: fechaBogota(hoy).substring(0, 7),
    por_mes: meses.map((mes) => {
      const delMes = acciones.filter((a) => mesDe(a) === mes);
      const cumplidas = contar(
        delMes,
        (a) => a.estado_ejecucion === 'CUMPLIDA',
      );
      const vencidas = contar(delMes, (a) => a.estado_ejecucion === 'VENCIDA');
      return {
        mes,
        total: delMes.length,
        cumplidas,
        vencidas,
        por_cumplir: delMes.length - cumplidas - vencidas,
      };
    }),
    flujo_evidencias: GRUPOS_ACCION.map((grupo) => ({
      grupo,
      total: contar(acciones, (a) => a.grupo === grupo),
    })),
    esperando_calificacion: {
      total: esperando.length,
      dias_promedio: dias.length
        ? Math.round((dias.reduce((s, d) => s + d, 0) / dias.length) * 10) / 10
        : null,
    },
    calificaciones: RANGOS_CALIFICACION.map((rango) => ({
      rango,
      total: contar(acciones, (a) => rangoCalificacion(a) === rango),
    })),
    eficaces_por_tipo: Object.entries(ACCION_MEJORA.TIPOS).map(
      ([id, tipo]) => ({
        tipo,
        total: contar(acciones, (a) => a.eficaz && a.tipo_id === Number(id)),
      }),
    ),
  };
}
