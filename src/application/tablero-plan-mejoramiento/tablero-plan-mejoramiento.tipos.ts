import type { GrupoAccion } from '../gestion-acciones/gestion-acciones.service';

export type OrigenPlan = 'INTERNA' | 'EXTERNA';

export const GRUPOS_PLAN = [
  'SIN_FORMULAR',
  'EN_FORMULACION',
  'EN_REVISION',
  'CON_OBSERVACIONES',
  'APROBADO',
  'FINALIZADO',
] as const;
export type GrupoPlan = (typeof GRUPOS_PLAN)[number];

export const ESTADOS_EJECUCION = [
  'PENDIENTE',
  'EN_EJECUCION',
  'CUMPLIDA',
  'VENCIDA',
] as const;
export type EstadoEjecucion = (typeof ESTADOS_EJECUCION)[number];

export const SEMAFOROS = [
  'VENCIDA',
  'POR_VENCER',
  'AL_DIA',
  'SIN_FECHA',
] as const;
export type Semaforo = (typeof SEMAFOROS)[number];

export const GRUPOS_ACCION: readonly GrupoAccion[] = [
  'PENDIENTE_HABILITAR',
  'CARGUE_ABIERTO',
  'EN_REVISION',
  'CALIFICADAS',
];

export const RANGOS_CALIFICACION = [
  'MENOR_60',
  'ENTRE_60_79',
  'EFICAZ',
] as const;
export type RangoCalificacion = (typeof RANGOS_CALIFICACION)[number];

/** Columna de las acciones que no tienen fecha fin en la gráfica por mes. */
export const SIN_FECHA = 'SIN_FECHA';
/** Id con el que se agrupan las acciones sin dependencia líder. */
export const SIN_DEPENDENCIA = 0;

// ── Datos del CRUD (resumen-plan-mejoramiento/tablero) ──────

export interface PlanCrud {
  /** null: auditoría que todavía no tiene plan. */
  _id: string | null;
  origen: OrigenPlan;
  auditoria_id: string | null;
  estado_auditoria_id: number | null;
  vigencia_id: number | null;
  estado_id: number | null;
  fuente: number | null;
  tipo_evaluacion_id: number | null;
  codigo: string;
  nombre: string;
  nombre_entidad: string | null;
  dependencia_ids: number[];
  fecha_apertura: string | null;
  fecha_limite: string | null;
  fecha_estado: string | null;
  fecha_aprobacion_informe: string | null;
  fecha_registro_externa: string | null;
  auditores: { auditor_id: number; lider: boolean }[];
  auditores_auditoria: number[];
}

export interface AccionCrud {
  _id: string;
  plan_mejoramiento_id: string;
  no_accion: string;
  descripcion: string;
  tipo_id: number | null;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  estado_id: number | null;
  en_revision: boolean;
  responsables: { dependencia_id: number; lider: boolean }[];
  total_soportes: number;
  fecha_ultimo_soporte: string | null;
  calificacion: number | null;
  fecha_calificacion: string | null;
}

export interface DatosCrud {
  planes: PlanCrud[];
  acciones: AccionCrud[];
}

// ── Datos clasificados ──────────────────────────────────────

export interface PlanTablero extends PlanCrud {
  grupo: GrupoPlan;
  /** Último día (AAAA-MM-DD) para formular, ajustar o revisar; null si no aplica o no se conoce. */
  plazo: string | null;
  fuera_de_plazo: boolean;
}

export interface AccionTablero extends AccionCrud {
  plan: PlanTablero;
  grupo: GrupoAccion;
  eficaz: boolean;
  dias_para_vencer: number | null;
  estado_ejecucion: EstadoEjecucion;
  /** null cuando la acción ya está cumplida. */
  semaforo: Semaforo | null;
}

export interface ConjuntoTablero {
  planes: PlanTablero[];
  /** Acciones no rechazadas de cualquier plan, también de los que están en formulación. */
  acciones: AccionTablero[];
}

/** Quién consulta: define qué planes y acciones puede ver, antes de cualquier filtro. */
export type AlcanceTablero =
  | { tipo: 'general' }
  | { tipo: 'auditor'; personaId: number }
  | { tipo: 'auditado'; personaId: number; cargoId: number }
  | { tipo: 'ejecutor'; usuarioId: number };

export interface FiltrosTablero {
  vigencia_id: number;
  fuente_ids: number[];
  tipo_evaluacion_ids: number[];
  dependencia_ids: number[];
  incluir_apoyo: boolean;
  estados_plan: GrupoPlan[];
  estados_accion: EstadoEjecucion[];
  auditor_id?: number;
  vence_desde?: string;
  vence_hasta?: string;
}

/** Parte del tablero que se abre como lista (clic en una gráfica). */
export interface SegmentoAcciones {
  semaforos: Semaforo[];
  grupo?: GrupoAccion;
  dependencia_lider_id?: number;
  plan_id?: string;
  mes?: string;
  rango_calificacion?: RangoCalificacion;
}

export interface Paginacion {
  limit: number;
  offset: number;
}
