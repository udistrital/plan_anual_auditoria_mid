import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { environment } from 'src/config/configuration';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { nombreTercero } from 'src/shared/utils/nombre-completo.util';
import {
  clasificarAccion,
  type AlcanceConsulta,
  type DatosClasificacion,
  type FilaGestionAccion,
} from './gestion-acciones.service';

const { ACCION_MEJORA } = environment;

/** Datos de la auditoría externa que se proyectan a la fila. */
interface AuditoriaExterna {
  codigo_entidad: string;
  nombre_auditoria: string;
  dependencia_id: number[];
}

/** Auditor del plan: id (para "asignado") y nombre (para la tabla). */
interface AuditorPlan {
  id: number;
  nombre: string;
}

/** Responsables de una acción, separados por rol, con el set de dependencias para el filtro del auditado. */
interface ResponsablesAccion {
  lider: string[];
  apoyo: string[];
  dependenciaIds: Set<number>;
}

/**
 * Gestión de acciones de mejora para planes de AUDITORÍA EXTERNA (#955). Las externas no están en la
 * colección `auditoria` ni sus hallazgos en `hallazgo`: viven en `auditoria-externa` /
 * `auditoria-externa-hallazgo`, y el plan se enlaza por `auditoria_externa_id` (no `auditoria_id`).
 * Este servicio arma las mismas `FilaGestionAccion` que el flujo interno para que el llamador
 * (GestionAccionesService / MF) no distinga la fuente; de paginar, filtrar por texto/grupo y contar
 * se encarga el llamador. El `auditoria_id` de la fila es el `auditoria_externa_id`.
 */
@Injectable()
export class GestionExternaService {
  constructor(
    private readonly crud: AuditoriaCrudService,
    private readonly tercerosHelper: TercerosHelperService,
    private readonly dominiosService: DominiosService,
  ) {}

  /**
   * Devuelve TODAS las filas de las acciones externas de la vigencia y el tipo de evaluación,
   * dentro del alcance de la persona, con el grupo de cada una ya calculado.
   */
  async construirFilas(
    filtros: { vigencia_id: number; tipo_evaluacion_id: number },
    alcance: AlcanceConsulta,
  ): Promise<FilaGestionAccion[]> {
    // El tipo externo puede ser 0 (respaldo mientras no exista el parámetro); el llamador ya validó
    // que la consulta es de externas, así que aquí solo se exige la vigencia.
    if (!filtros.vigencia_id) return [];

    // 1. Auditado: sin dependencias vinculadas no tiene acciones que ver
    let dependenciasAuditado: Set<number> | null = null;
    if (alcance.tipo === 'auditado') {
      const ids = await this.tercerosHelper.getDependenciasByPersona(
        alcance.personaId,
        alcance.cargoId,
      );
      if (!ids?.length) return [];
      dependenciasAuditado = new Set(ids.map(Number));
    }

    // 2. Planes externos de la vigencia (los que tengan auditoria_externa_id)
    const planes = await this.obtenerPlanesExternos(filtros.vigencia_id);
    if (planes.length === 0) return [];

    // planId -> auditoria_externa_id (para resolver la auditoría de cada acción)
    const planMap = new Map<string, string>();
    for (const p of planes) {
      const planId = this.idDeRef(p._id);
      const auditoriaExternaId = this.idDeRef(p.auditoria_externa_id);
      if (planId && auditoriaExternaId) planMap.set(planId, auditoriaExternaId);
    }
    if (planMap.size === 0) return [];

    // 3. Auditorías externas de esos planes (código, nombre, dependencias)
    const auditoriaMap = await this.obtenerAuditoriasExternas([
      ...new Set(planMap.values()),
    ]);

    // 4. Auditores del plan (id + nombre)
    const auditoresPlanMap = await this.obtenerAuditoresPlan([
      ...planMap.keys(),
    ]);
    const esAuditorDelPlan = (planId: string, personaId: number) =>
      (auditoresPlanMap.get(planId) ?? []).some((a) => a.id === personaId);

    // 5. Auditor 'asignadas': solo planes donde la persona es auditor del plan
    //    (las externas no tienen auditores de auditoría, solo del plan).
    let planIds = [...planMap.keys()];
    if (alcance.tipo === 'auditor' && alcance.alcance === 'asignadas') {
      planIds = planIds.filter((planId) =>
        esAuditorDelPlan(planId, alcance.personaId),
      );
      if (planIds.length === 0) return [];
    }

    // 6. Acciones activas de esos planes (con plan/hallazgo populados)
    let acciones = await this.obtenerAcciones(planIds);
    if (acciones.length === 0) return [];
    const planIdsConAccion = new Set(planIds);
    // Quedarse solo con acciones de planes del alcance vigente
    acciones = acciones.filter((a) => {
      const planId = this.idDeRef(a.plan_mejoramiento_id);
      return planId !== null && planIdsConAccion.has(planId);
    });
    if (acciones.length === 0) return [];

    // 7. Responsables por acción; auditado: descartar acciones sin intersección de dependencias
    const responsablesMap = await this.obtenerResponsables(
      acciones.map((a) => String(a._id)),
    );
    if (dependenciasAuditado) {
      const depsAuditado = dependenciasAuditado;
      acciones = acciones.filter((a) =>
        [...(responsablesMap.get(String(a._id))?.dependenciaIds ?? [])].some(
          (id) => depsAuditado.has(id),
        ),
      );
      if (acciones.length === 0) return [];
    }

    const accionIds = acciones.map((a) => String(a._id));

    // 8-10. Soportes, calificaciones y hallazgos externos en paralelo
    const [soportesMap, calificacionesMap, hallazgosMap] = await Promise.all([
      this.obtenerSoportes(accionIds),
      this.obtenerCalificaciones(accionIds),
      this.obtenerHallazgos(acciones),
    ]);

    // 11. Mapear cada acción a FilaGestionAccion
    const hoy = new Date();
    return acciones.map((accion) => {
      const accionId = String(accion._id);
      const planId = this.idDeRef(accion.plan_mejoramiento_id) ?? '';
      const auditoriaExternaId = planMap.get(planId) ?? '';
      const auditoria = auditoriaMap.get(auditoriaExternaId);
      const responsables = responsablesMap.get(accionId);
      const calificacion = calificacionesMap.get(accionId);
      const hallazgo = this.resolverHallazgo(accion, hallazgosMap);

      const datos: DatosClasificacion = {
        en_revision: accion.en_revision === true,
        total_soportes: soportesMap.get(accionId) ?? 0,
        calificacion: calificacion?.calificacion ?? null,
        fecha_fin: accion.fecha_fin ?? null,
      };

      const fila: FilaGestionAccion = {
        accion_id: accionId,
        plan_mejoramiento_id: planId,
        // El auditoria_id de la fila externa es el auditoria_externa_id del plan
        auditoria_id: auditoriaExternaId,
        no_auditoria: auditoria?.codigo_entidad ?? '',
        nombre_auditoria: auditoria?.nombre_auditoria ?? '',
        tipo_evaluacion_nombre: 'Auditoría Externa',
        no_hallazgo: hallazgo.no_hallazgo,
        descripcion_hallazgo: hallazgo.descripcion_hallazgo,
        no_accion: accion.no_accion ?? '',
        tipo_accion_nombre: ACCION_MEJORA.TIPOS[accion.tipo_id] ?? '',
        descripcion_accion: accion.descripcion ?? '',
        dependencia_lider: (responsables?.lider ?? []).join(', '),
        dependencias_apoyo: responsables?.apoyo ?? [],
        auditores_plan: (auditoresPlanMap.get(planId) ?? []).map(
          (a) => a.nombre,
        ),
        fecha_inicio: accion.fecha_inicio ?? null,
        fecha_fin: accion.fecha_fin ?? null,
        en_revision: datos.en_revision,
        total_soportes: datos.total_soportes,
        calificacion: datos.calificacion,
        fecha_calificacion: calificacion?.fecha_calificacion ?? null,
        ...clasificarAccion(datos, hoy),
        auditor_plan_asignado:
          alcance.tipo === 'auditor' &&
          esAuditorDelPlan(planId, alcance.personaId),
      };
      return fila;
    });
  }

  // ── Consultas al CRUD ─────────────────────────────────────

  /**
   * Planes externos de la vigencia. Se intenta empujar `auditoria_externa_id__ne:null` al CRUD; si
   * no lo soporta, se trae todo y se filtra en memoria por los que tengan auditoria_externa_id.
   */
  private async obtenerPlanesExternos(vigenciaId: number): Promise<any[]> {
    let data: any[] = [];
    try {
      const res = await this.crud.traerDataCrud('plan-mejoramiento', null, {
        query: `vigencia_id:${vigenciaId},activo:true,auditoria_externa_id__ne:null`,
        fields: '_id,auditoria_externa_id,estado_id',
        limit: 0,
      });
      data = res?.Data ?? [];
    } catch {
      // El CRUD no soportó __ne:null: traer la vigencia completa y filtrar en memoria
      const res = await this.crud.traerDataCrud('plan-mejoramiento', null, {
        query: `vigencia_id:${vigenciaId},activo:true`,
        fields: '_id,auditoria_externa_id,estado_id',
        limit: 0,
      });
      data = res?.Data ?? [];
    }
    // Garantizar solo planes externos aunque el CRUD haya ignorado el __ne
    return data.filter((p) => this.idDeRef(p.auditoria_externa_id) !== null);
  }

  /** Auditorías externas por sus ids: mapa auditoriaExternaId -> datos proyectados a la fila. */
  private async obtenerAuditoriasExternas(
    auditoriaExternaIds: string[],
  ): Promise<Map<string, AuditoriaExterna>> {
    const map = new Map<string, AuditoriaExterna>();
    if (!auditoriaExternaIds.length) return map;
    const res = await this.crud.traerDataCrud('auditoria-externa', null, {
      query: `_id__in:${auditoriaExternaIds.join('|')},activo:true`,
      limit: 0,
    });
    for (const a of res?.Data ?? []) {
      const id = this.idDeRef(a._id);
      if (!id) continue;
      map.set(id, {
        codigo_entidad: a.codigo_entidad ?? '',
        nombre_auditoria: a.nombre_auditoria ?? '',
        dependencia_id: a.dependencia_id ?? [],
      });
    }
    return map;
  }

  /** Auditores del plan (id + nombre) por planId. */
  private async obtenerAuditoresPlan(
    planIds: string[],
  ): Promise<Map<string, AuditorPlan[]>> {
    const map = new Map<string, AuditorPlan[]>();
    if (!planIds.length) return map;
    const res = await this.crud.traerDataCrud(
      'plan-mejoramiento-auditor',
      null,
      {
        query: `plan_mejoramiento_id__in:${planIds.join('|')},activo:true`,
        limit: 0,
      },
    );
    const auditores: any[] = res?.Data ?? [];
    if (!auditores.length) return map;

    // Resolver nombres de auditor_id únicos (una sola vez por id)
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
      map.set(planId, [
        ...(map.get(planId) ?? []),
        { id: a.auditor_id, nombre },
      ]);
    }
    return map;
  }

  /** Acciones activas de los planes, con plan y hallazgo populados. */
  private async obtenerAcciones(planIds: string[]): Promise<any[]> {
    if (!planIds.length) return [];
    const res = await this.crud.traerDataCrud('accion-mejora', null, {
      query: `plan_mejoramiento_id__in:${planIds.join('|')},activo:true`,
      populate: 'true',
      limit: 0,
    });
    return res?.Data ?? [];
  }

  /** Responsables por acción: líder, apoyo y set de dependencias (para el filtro del auditado). */
  private async obtenerResponsables(
    accionIds: string[],
  ): Promise<Map<string, ResponsablesAccion>> {
    const map = new Map<string, ResponsablesAccion>();
    if (!accionIds.length) return map;
    const res = await this.crud.traerDataCrud('responsable-accion', null, {
      query: `accion_mejora_id__in:${accionIds.join('|')},activo:true`,
      limit: 0,
    });
    const responsables: any[] = res?.Data ?? [];
    if (!responsables.length) return map;

    const nombrePorDependencia = await this.mapaDependencias();

    for (const r of responsables) {
      const accionId = this.idDeRef(r.accion_mejora_id);
      if (!accionId) continue;
      const entrada = map.get(accionId) ?? {
        lider: [],
        apoyo: [],
        dependenciaIds: new Set<number>(),
      };
      entrada.dependenciaIds.add(Number(r.dependencia_id));
      const nombre = nombrePorDependencia.get(r.dependencia_id);
      if (nombre) {
        (r.dependencia_lider === true ? entrada.lider : entrada.apoyo).push(
          nombre,
        );
      }
      map.set(accionId, entrada);
    }
    return map;
  }

  /** Cantidad de soportes de avance activos por acción. */
  private async obtenerSoportes(
    accionIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (!accionIds.length) return map;
    const res = await this.crud.traerDataCrud('documento', null, {
      query: `referencia_id__in:${accionIds.join('|')},tipo_id:${ACCION_MEJORA.TIPO_DOCUMENTO_SOPORTE_AVANCE},activo:true`,
      fields: 'referencia_id',
      limit: 0,
    });
    for (const d of res?.Data ?? []) {
      const accionId = this.idDeRef(d.referencia_id);
      if (accionId) map.set(accionId, (map.get(accionId) ?? 0) + 1);
    }
    return map;
  }

  /** Calificación actual de cada acción (la más reciente si hubiera varias). */
  private async obtenerCalificaciones(
    accionIds: string[],
  ): Promise<
    Map<string, { calificacion: number; fecha_calificacion: string }>
  > {
    const map = new Map<
      string,
      { calificacion: number; fecha_calificacion: string }
    >();
    if (!accionIds.length) return map;
    const res = await this.crud.traerDataCrud('calificacion-accion', null, {
      query: `accion_mejora_id__in:${accionIds.join('|')},actual:true`,
      fields: 'accion_mejora_id,calificacion,fecha_calificacion',
      limit: 0,
    });
    for (const c of res?.Data ?? []) {
      const accionId = this.idDeRef(c.accion_mejora_id);
      if (!accionId || c.calificacion == null) continue;
      const anterior = map.get(accionId);
      if (
        !anterior ||
        new Date(c.fecha_calificacion) > new Date(anterior.fecha_calificacion)
      ) {
        map.set(accionId, {
          calificacion: Number(c.calificacion),
          fecha_calificacion: c.fecha_calificacion,
        });
      }
    }
    return map;
  }

  /**
   * Hallazgos externos por id. Solo consulta los `hallazgo_id` que NO vinieron populados en la
   * acción; los populados se leen directo del objeto en `resolverHallazgo`.
   */
  private async obtenerHallazgos(
    acciones: any[],
  ): Promise<Map<string, { numeral: string; descripcion: string }>> {
    const map = new Map<string, { numeral: string; descripcion: string }>();
    const idsSinPopular = [
      ...new Set(
        acciones
          .filter((a) => this.refPopulada(a.hallazgo_id) === null)
          .map((a) => this.idDeRef(a.hallazgo_id))
          .filter((id): id is string => id !== null),
      ),
    ];
    if (!idsSinPopular.length) return map;

    const res = await this.crud.traerDataCrud(
      'auditoria-externa-hallazgo',
      null,
      {
        query: `_id__in:${idsSinPopular.join('|')},activo:true`,
        fields: '_id,numeral,descripcion',
        limit: 0,
      },
    );
    for (const h of res?.Data ?? []) {
      const id = this.idDeRef(h._id);
      if (id) {
        map.set(id, {
          numeral: h.numeral ?? '',
          descripcion: h.descripcion ?? '',
        });
      }
    }
    return map;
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

  /**
   * Resuelve el número y la descripción del hallazgo externo de una acción, sea que el hallazgo
   * haya venido populado (objeto) o como id resuelto en el mapa del paso de hallazgos.
   */
  private resolverHallazgo(
    accion: any,
    hallazgosMap: Map<string, { numeral: string; descripcion: string }>,
  ): { no_hallazgo: string; descripcion_hallazgo: string } {
    const populado = this.refPopulada(accion.hallazgo_id);
    if (populado) {
      return {
        no_hallazgo: populado.numeral ?? '',
        descripcion_hallazgo: populado.descripcion ?? '',
      };
    }
    const id = this.idDeRef(accion.hallazgo_id);
    const hallazgo = id ? hallazgosMap.get(id) : undefined;
    return {
      no_hallazgo: hallazgo?.numeral ?? '',
      descripcion_hallazgo: hallazgo?.descripcion ?? '',
    };
  }

  /** Extrae el _id de una referencia que puede venir como string u objeto populado. */
  private idDeRef(ref: any): string | null {
    if (!ref) return null;
    if (typeof ref === 'object') return ref._id ? String(ref._id) : null;
    return String(ref);
  }

  /** Devuelve el objeto populado si la referencia vino como objeto, si no null. */
  private refPopulada(ref: any): any | null {
    return ref && typeof ref === 'object' ? ref : null;
  }
}
