import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { environment } from 'src/config/configuration';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { nombreTercero } from 'src/shared/utils/nombre-completo.util';
import type {
  FilaFormulacion,
  FilaFormulacionAuditor,
} from './formulacion-planes.service';

const {
  TIPO_PARAMETRO,
  PLAN_MEJORAMIENTO_ESTADO: ESTADO,
  ACCION_MEJORA_ESTADO,
} = environment;

/** Filtros ya parseados que llegan desde FormulacionPlanesService. */
export interface FiltrosExterna {
  vigencia_id: number;
  tipo_evaluacion_id: number;
  estado_ids: number[];
  busqueda?: string;
  limit?: number;
  offset?: number;
  /** 'todas' (ve toda la institución) o 'asignadas' (solo donde es auditor del plan). */
  alcance?: 'asignadas' | 'todas';
}

interface PlanExterno {
  _id: string;
  auditoria_externa_id: string;
  estado_id: number;
}

/**
 * Formulación de planes para auditorías externas (#955). Las externas no están en la colección
 * `auditoria` ni sus hallazgos en `hallazgo`: viven en `auditoria-externa` /
 * `auditoria-externa-hallazgo`, y el plan se enlaza por `auditoria_externa_id`. Este servicio arma
 * las mismas filas (`FilaFormulacion` / `FilaFormulacionAuditor`) que la vista interna, para que el
 * MF no distinga la fuente. El `auditoria_id` de la fila es el `auditoria_externa_id` (la UI navega
 * con ese id a ver-plan / registrar-plan).
 */
@Injectable()
export class FormulacionExternaService {
  constructor(
    private readonly crud: AuditoriaCrudService,
    private readonly tercerosHelper: TercerosHelperService,
    private readonly dominiosService: DominiosService,
  ) {}

  // ── Auditado (por dependencias) ───────────────────────────

  async resumen(
    dependenciaIds: number[],
    filtros: FiltrosExterna,
  ): Promise<any> {
    const filas = await this.filasBase(filtros, dependenciaIds);
    const conteo = this.contarPorGrupo(filas);
    return {
      Success: true,
      Status: 200,
      Message: 'Consulta de resumen exitosa.',
      Data: {
        auditorias_finalizadas: filas.length,
        sin_formular: conteo(ESTADO.SIN_PLAN_MEJORAMIENTO),
        en_formulacion:
          conteo(ESTADO.CREANDO_PLAN_MEJORAMIENTO) +
          conteo(ESTADO.RECHAZADO_PLAN_MEJORAMIENTO),
        en_revision: conteo(ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR),
        aprobados:
          conteo(ESTADO.APROBADO_PLAN_MEJORAMIENTO) +
          conteo(ESTADO.FIN_PLAN_MEJORAMIENTO),
      },
    };
  }

  async lista(
    dependenciaIds: number[],
    filtros: FiltrosExterna,
  ): Promise<any> {
    const filas = await this.filasBase(filtros, dependenciaIds);
    return this.paginarFilas(filas, filtros);
  }

  // ── Auditor OCI ───────────────────────────────────────────

  async resumenAuditor(personaId: number, filtros: FiltrosExterna) {
    const { filas, asignadas } = await this.filasAuditor(personaId, filtros);
    const visibles =
      filtros.alcance === 'todas'
        ? filas
        : filas.filter((f) => asignadas.has(f.auditoria_id));
    const conteo = this.contarPorGrupo(visibles);
    return {
      Success: true,
      Status: 200,
      Message: 'Consulta de resumen exitosa.',
      Data: {
        total_auditorias: visibles.length,
        sin_formular: conteo(ESTADO.SIN_PLAN_MEJORAMIENTO),
        en_formulacion: conteo(ESTADO.CREANDO_PLAN_MEJORAMIENTO),
        en_revision: conteo(ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR),
        con_observaciones: conteo(ESTADO.RECHAZADO_PLAN_MEJORAMIENTO),
        aprobados:
          conteo(ESTADO.APROBADO_PLAN_MEJORAMIENTO) +
          conteo(ESTADO.FIN_PLAN_MEJORAMIENTO),
      },
    };
  }

  async listaAuditor(personaId: number, filtros: FiltrosExterna) {
    const { filas, asignadas } = await this.filasAuditor(personaId, filtros);
    const visibles =
      filtros.alcance === 'todas'
        ? filas
        : filas.filter((f) => asignadas.has(f.auditoria_id));
    return this.paginarFilas(visibles, filtros);
  }

  // ── Construcción de filas ─────────────────────────────────

  /**
   * Filas base (vista auditado) de las auditorías externas de la vigencia, opcionalmente
   * restringidas a unas dependencias. Resuelve nombres de vigencia/dependencias, hallazgos,
   * plan activo, auditores del plan y observaciones.
   */
  private async filasBase(
    filtros: FiltrosExterna,
    dependenciaIds: number[] | null,
  ): Promise<FilaFormulacion[]> {
    // El branch esExterna ya validó el id configurado de auditorías externas.
    if (!filtros.vigencia_id) return [];

    const auditorias = await this.auditoriasExternas(
      filtros.vigencia_id,
      dependenciaIds,
    );
    if (!auditorias.length) return [];

    const auditoriaIds = auditorias.map((a) => String(a._id));
    const planPorAuditoria = await this.planesPorAuditoria(auditoriaIds);
    const planIds = [...planPorAuditoria.values()].map((p) => p._id);

    const [vigencias, dependencias, estados, hallazgos, auditoresPorPlan, rechazosPorPlan] =
      await Promise.all([
        this.mapaParametros(TIPO_PARAMETRO.VIGENCIA),
        this.mapaDependencias(),
        this.mapaParametros(TIPO_PARAMETRO.AUDITORIA_ESTADO),
        this.contarHallazgos(auditoriaIds),
        this.auditoresPorPlan(planIds),
        this.contarRechazos(planIds),
      ]);

    const filas = auditorias.map((a) => {
      const auditoriaId = String(a._id);
      const plan = planPorAuditoria.get(auditoriaId);
      const planId = plan ? plan._id : null;
      const estadoId = plan?.estado_id ?? ESTADO.SIN_PLAN_MEJORAMIENTO;
      const deps: number[] = a.dependencia_id ?? [];
      return {
        auditoria_id: auditoriaId,
        no_auditoria: a.codigo_entidad ?? '',
        vigencia_nombre: vigencias.get(a.vigencia_id) ?? String(a.vigencia_id),
        titulo: a.nombre_auditoria ?? '',
        tipo_evaluacion_nombre: 'Auditoría Externa',
        auditores_auditoria: [],
        auditores_plan: planId ? (auditoresPorPlan.get(planId) ?? []) : [],
        dependencia_nombre: deps
          .map((d) => dependencias.get(d) ?? String(d))
          .join(', '),
        plan_mejoramiento_id: planId,
        estado_plan_id: estadoId,
        estado_plan_nombre: estados.get(estadoId) ?? 'Sin Plan de Mejoramiento',
        total_hallazgos: hallazgos.get(auditoriaId) ?? 0,
        total_observaciones: planId ? (rechazosPorPlan.get(planId) ?? 0) : 0,
      } as FilaFormulacion;
    });

    return this.filtrarYOrdenar(filas, filtros);
  }

  /** Filas de la vista auditor (agrega fechas, plazo y avance de dictamen) y set de asignadas. */
  private async filasAuditor(
    personaId: number,
    filtros: FiltrosExterna,
  ): Promise<{ filas: FilaFormulacionAuditor[]; asignadas: Set<string> }> {
    const base = await this.filasBase(filtros, null);
    if (!base.length) return { filas: [], asignadas: new Set() };

    const planIds = base
      .map((f) => f.plan_mejoramiento_id)
      .filter(Boolean) as string[];

    const [accionesPorPlan, planesDelAuditor] = await Promise.all([
      this.contarAcciones(planIds),
      this.planesDelAuditor(personaId, planIds),
    ]);

    const asignadas = new Set<string>();
    const filas = base.map((f) => {
      const planId = f.plan_mejoramiento_id;
      const esAsignada = !!planId && planesDelAuditor.has(planId);
      if (esAsignada) asignadas.add(f.auditoria_id);
      const acciones = planId ? accionesPorPlan.get(planId) : undefined;
      return {
        ...f,
        fecha_inicio: null,
        fecha_fin: null,
        fecha_aprobacion_informe: null,
        fecha_limite: null,
        fecha_estado: null,
        total_acciones: acciones?.total ?? 0,
        acciones_aprobadas: acciones?.aprobadas ?? 0,
        asignada: esAsignada,
      } as FilaFormulacionAuditor;
    });
    return { filas, asignadas };
  }

  // ── Consultas al CRUD ─────────────────────────────────────

  private async auditoriasExternas(
    vigenciaId: number,
    dependenciaIds: number[] | null,
  ): Promise<any[]> {
    if (dependenciaIds && !dependenciaIds.length) return [];
    const res = await this.crud.traerDataCrud('auditoria-externa', null, {
      query: `vigencia_id:${vigenciaId},activo:true`,
      limit: 0,
    });
    const auditorias: any[] = res?.Data ?? [];
    if (!dependenciaIds) return auditorias;

    const dependencias = new Set(dependenciaIds);
    return auditorias.filter((auditoria) =>
      (auditoria.dependencia_id ?? []).some((dependenciaId: number) =>
        dependencias.has(Number(dependenciaId)),
      ),
    );
  }

  private async planesPorAuditoria(
    auditoriaIds: string[],
  ): Promise<Map<string, PlanExterno>> {
    const map = new Map<string, PlanExterno>();
    if (!auditoriaIds.length) return map;
    const res = await this.crud.traerDataCrud('plan-mejoramiento', null, {
      query: `auditoria_externa_id__in:${auditoriaIds.join('|')},activo:true`,
      fields: '_id,auditoria_externa_id,estado_id',
      limit: 0,
    });
    for (const plan of res?.Data ?? []) {
      const auditoriaId = this.idDeRef(plan.auditoria_externa_id);
      if (auditoriaId && !map.has(auditoriaId)) {
        map.set(auditoriaId, {
          _id: String(plan._id),
          auditoria_externa_id: auditoriaId,
          estado_id: plan.estado_id,
        });
      }
    }
    return map;
  }

  private async contarHallazgos(
    auditoriaIds: string[],
  ): Promise<Map<string, number>> {
    return this.contarPorReferencia(
      'auditoria-externa-hallazgo',
      'auditoria_externa_id',
      auditoriaIds,
    );
  }

  private async contarRechazos(
    planIds: string[],
  ): Promise<Map<string, number>> {
    return this.contarPorReferencia(
      'plan-mejoramiento-estado',
      'plan_mejoramiento_id',
      planIds,
      `estado_id:${ESTADO.RECHAZADO_PLAN_MEJORAMIENTO}`,
    );
  }

  private async auditoresPorPlan(
    planIds: string[],
  ): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (!planIds.length) return map;
    const res = await this.crud.traerDataCrud(
      'plan-mejoramiento-auditor',
      null,
      {
        query: `plan_mejoramiento_id__in:${planIds.join('|')},activo:true`,
        fields: 'plan_mejoramiento_id,auditor_id',
        limit: 0,
      },
    );
    const auditores: any[] = res?.Data ?? [];
    const nombrePorAuditor = new Map<number, string>();
    await Promise.all(
      [...new Set(auditores.map((a) => a.auditor_id).filter(Boolean))].map(
        async (auditorId) => {
          const tercero = await this.tercerosHelper.getTerceroById(
            String(auditorId),
          );
          nombrePorAuditor.set(
            auditorId,
            nombreTercero(tercero) || `Auditor ${auditorId}`,
          );
        },
      ),
    );
    for (const a of auditores) {
      const planId = this.idDeRef(a.plan_mejoramiento_id);
      const nombre = nombrePorAuditor.get(a.auditor_id);
      if (!planId || !nombre) continue;
      map.set(planId, [...(map.get(planId) ?? []), nombre]);
    }
    return map;
  }

  private async contarAcciones(
    planIds: string[],
  ): Promise<Map<string, { total: number; aprobadas: number }>> {
    const map = new Map<string, { total: number; aprobadas: number }>();
    if (!planIds.length) return map;
    const res = await this.crud.traerDataCrud('accion-mejora', null, {
      query: `plan_mejoramiento_id__in:${planIds.join('|')},activo:true`,
      fields: 'plan_mejoramiento_id,estado_id',
      limit: 0,
    });
    for (const accion of res?.Data ?? []) {
      const planId = this.idDeRef(accion.plan_mejoramiento_id);
      if (!planId) continue;
      const conteo = map.get(planId) ?? { total: 0, aprobadas: 0 };
      conteo.total++;
      if (accion.estado_id === ACCION_MEJORA_ESTADO.APROBADA) conteo.aprobadas++;
      map.set(planId, conteo);
    }
    return map;
  }

  private async planesDelAuditor(
    personaId: number,
    planIds: string[],
  ): Promise<Set<string>> {
    if (!planIds.length) return new Set();
    const res = await this.crud.traerDataCrud(
      'plan-mejoramiento-auditor',
      null,
      {
        query: `plan_mejoramiento_id__in:${planIds.join('|')},auditor_id:${personaId},activo:true`,
        fields: 'plan_mejoramiento_id',
        limit: 0,
      },
    );
    return new Set(
      (res?.Data ?? [])
        .map((a: any) => this.idDeRef(a.plan_mejoramiento_id))
        .filter(Boolean),
    );
  }

  private async contarPorReferencia(
    endpoint: string,
    campo: string,
    ids: string[],
    condicionExtra?: string,
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (!ids.length) return map;
    const res = await this.crud.traerDataCrud(endpoint, null, {
      query: [`${campo}__in:${ids.join('|')}`, 'activo:true', condicionExtra]
        .filter(Boolean)
        .join(','),
      fields: campo,
      limit: 0,
    });
    for (const registro of res?.Data ?? []) {
      const id = this.idDeRef(registro[campo]);
      if (id) map.set(id, (map.get(id) ?? 0) + 1);
    }
    return map;
  }

  private async mapaParametros(
    tipoParametroId: number,
  ): Promise<Map<number, string>> {
    const dominio = await firstValueFrom(
      this.dominiosService.getParametros(tipoParametroId),
    );
    return new Map<number, string>(
      (dominio.parametros as any[]).map((p) => [p.Id, p.Nombre]),
    );
  }

  private async mapaDependencias(): Promise<Map<number, string>> {
    const dominio = await firstValueFrom(
      this.dominiosService.getDependencias(),
    );
    return new Map<number, string>(
      (dominio.parametros as any[]).map((p) => [p.Id, p.Nombre]),
    );
  }

  // ── Utilidades ────────────────────────────────────────────

  /** Aplica filtro de estado y búsqueda, y ordena por código de entidad. */
  private filtrarYOrdenar<T extends FilaFormulacion>(
    filas: T[],
    f: FiltrosExterna,
  ): T[] {
    const busqueda = f.busqueda?.toLowerCase();
    return filas
      .filter(
        (fila) =>
          (!f.estado_ids.length || f.estado_ids.includes(fila.estado_plan_id)) &&
          (!busqueda ||
            `${fila.dependencia_nombre} ${fila.titulo}`
              .toLowerCase()
              .includes(busqueda)),
      )
      .sort((a, b) =>
        a.no_auditoria.localeCompare(b.no_auditoria, 'es', { numeric: true }),
      );
  }

  private paginarFilas<T>(filas: T[], f: FiltrosExterna) {
    const total = filas.length;
    const pagina =
      f.limit && f.limit > 0
        ? filas.slice(f.offset ?? 0, (f.offset ?? 0) + f.limit)
        : filas;
    return {
      Success: true,
      Status: 200,
      Message: 'Consulta de auditorías exitosa.',
      Data: pagina,
      MetaData: { Count: total },
    };
  }

  /** Devuelve una función que cuenta cuántas filas están en un estado del plan. */
  private contarPorGrupo(
    filas: FilaFormulacion[],
  ): (estadoId: number) => number {
    return (estadoId) =>
      filas.filter((f) => f.estado_plan_id === estadoId).length;
  }

  private idDeRef(ref: any): string | null {
    if (!ref) return null;
    if (typeof ref === 'object') return ref._id ? String(ref._id) : null;
    return String(ref);
  }
}
