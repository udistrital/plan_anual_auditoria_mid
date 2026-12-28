import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { environment } from 'src/config/configuration';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { ParametrosService } from 'src/shared/services/parametros.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { nombreTercero } from 'src/shared/utils/nombre-completo.util';
import { EjecutorDependenciaService } from '../ejecutor-dependencia/ejecutor-dependencia.service';
import {
  accionesDelSegmento,
  alcanceAuditado,
  alcanceAuditor,
  alcanceEjecutor,
  avancePorDependencia,
  avancePorPlan,
  calcularResumen,
  calcularSeguimiento,
  clasificarDatos,
  estaAprobado,
  filtrar,
  porcentaje,
} from './tablero-plan-mejoramiento.reglas';
import {
  AccionTablero,
  AlcanceTablero,
  ConjuntoTablero,
  DatosCrud,
  FiltrosTablero,
  Paginacion,
  PlanCrud,
  PlanTablero,
  SIN_DEPENDENCIA,
  SegmentoAcciones,
} from './tablero-plan-mejoramiento.tipos';

const {
  AUDITORIA_ESTADO,
  AUDITORIA_EXTERNA,
  ACCION_MEJORA,
  TIPO_PARAMETRO,
  TABLERO_PLAN_MEJORAMIENTO: TABLERO,
} = environment;

interface Opcion {
  id: number;
  nombre: string;
}

interface Fuentes {
  nombres: Map<number, string>;
  /** Fuente que toman los planes que no la tienen guardada, según su origen. */
  interna: number | null;
  externa: number | null;
}

interface Nombres {
  dependencias: Map<number, string>;
  tipos: Map<number, string>;
  fuentes: Map<number, string>;
  auditores: Map<number, string>;
}

/**
 * Tablero de Control del Plan de Mejoramiento (#985). Solo consulta. Orden de cada petición:
 * datos del CRUD → clasificación → alcance del rol → filtros → indicadores o lista.
 */
@Injectable()
export class TableroPlanMejoramientoService {
  private readonly logger = new Logger(TableroPlanMejoramientoService.name);
  private readonly cache = new Map<
    string,
    { expira: number; valor: Promise<any> }
  >();

  constructor(
    private readonly crud: AuditoriaCrudService,
    private readonly parametros: ParametrosService,
    private readonly tercerosHelper: TercerosHelperService,
    private readonly dominios: DominiosService,
    private readonly ejecutorDependencia: EjecutorDependenciaService,
  ) {}

  // ── Consultas ─────────────────────────────────────────────

  async getResumen(alcance: AlcanceTablero, filtros: FiltrosTablero) {
    const visible = await this.conjuntoVisible(alcance, filtros.vigencia_id);
    return {
      ...calcularResumen(filtrar(visible, this.filtrosDe(alcance, filtros))),
      opciones: await this.opciones(visible),
    };
  }

  async getSeguimiento(alcance: AlcanceTablero, filtros: FiltrosTablero) {
    const efectivos = this.filtrosDe(alcance, filtros);
    const { acciones } = filtrar(
      await this.conjuntoVisible(alcance, filtros.vigencia_id),
      efectivos,
    );
    // La dependencia y el ejecutor comparan sus planes; Control Interno, las dependencias
    const porPlan = alcance.tipo === 'auditado' || alcance.tipo === 'ejecutor';
    let avance: { id: number | string; nombre: string }[];
    if (porPlan) {
      const planes = new Map(
        acciones.map((a) => [a.plan_mejoramiento_id, a.plan]),
      );
      avance = avancePorPlan(acciones).map((f) => {
        const plan = planes.get(f.id);
        return {
          ...f,
          nombre: [plan?.codigo, plan?.nombre].filter(Boolean).join(' · '),
        };
      });
    } else {
      const dependencias = await this.nombresDependencias();
      avance = avancePorDependencia(acciones, efectivos).map((f) => ({
        ...f,
        nombre: this.nombreDependencia(f.id, dependencias),
      }));
    }
    return {
      avance_por: porPlan ? 'PLAN' : 'DEPENDENCIA',
      avance,
      ...calcularSeguimiento(acciones, new Date()),
    };
  }

  async getAcciones(
    alcance: AlcanceTablero,
    filtros: FiltrosTablero,
    segmento: SegmentoAcciones,
    { limit, offset }: Paginacion,
  ) {
    const efectivos = this.filtrosDe(alcance, filtros);
    const { acciones } = filtrar(
      await this.conjuntoVisible(alcance, filtros.vigencia_id),
      efectivos,
    );
    const lista = accionesDelSegmento(
      acciones,
      segmento,
      efectivos.incluir_apoyo,
    );
    const pagina = lista.slice(offset, offset + limit);
    const nombres = await this.nombresDe(pagina.map((a) => a.plan));
    return {
      total: lista.length,
      items: pagina.map((a) => this.accionDto(a, nombres, alcance)),
    };
  }

  async getPlanes(
    alcance: AlcanceTablero,
    filtros: FiltrosTablero,
    soloFueraDePlazo: boolean,
    { limit, offset }: Paginacion,
  ) {
    const conjunto = filtrar(
      await this.conjuntoVisible(alcance, filtros.vigencia_id),
      this.filtrosDe(alcance, filtros),
    );
    // Primero los plazos más próximos o vencidos; sin plazo, al final
    const lista = conjunto.planes
      .filter((p) => !soloFueraDePlazo || p.fuera_de_plazo)
      .sort(
        (a, b) =>
          (a.plazo ?? '9999').localeCompare(b.plazo ?? '9999') ||
          a.codigo.localeCompare(b.codigo, 'es', { numeric: true }),
      );
    const pagina = lista.slice(offset, offset + limit);
    const nombres = await this.nombresDe(pagina);
    return {
      total: lista.length,
      items: pagina.map((p) =>
        this.planDto(
          p,
          conjunto.acciones.filter((a) => a.plan === p),
          nombres,
        ),
      ),
    };
  }

  /** Detalle de un plan. Responde 403 si el plan está fuera del alcance del rol. */
  async getDetallePlan(alcance: AlcanceTablero, planId: string) {
    const conjunto = await this.clasificar(
      await this.consultarCrud({ plan_id: planId }),
    );
    if (!conjunto.planes.length) {
      throw new NotFoundException('No existe un plan activo con ese id');
    }
    const visible = await this.aplicarAlcance(conjunto, alcance);
    const plan = visible.planes[0];
    if (!plan) {
      throw new ForbiddenException('El plan está fuera de su alcance');
    }

    const acciones = accionesDelSegmento(
      visible.acciones.filter((a) => estaAprobado(a.plan)),
      { semaforos: [] },
      false,
    );
    const [nombres, trazabilidad] = await Promise.all([
      this.nombresDe([plan]),
      this.trazabilidad(planId),
    ]);
    return {
      ...this.planDto(plan, acciones, nombres),
      acciones: acciones.map((a) => this.accionDto(a, nombres, alcance)),
      trazabilidad,
    };
  }

  // ── Datos y alcance ───────────────────────────────────────

  private async conjuntoVisible(
    alcance: AlcanceTablero,
    vigenciaId: number,
  ): Promise<ConjuntoTablero> {
    const datos = await this.enCache(
      `datos:${vigenciaId}`,
      TABLERO.CACHE_DATOS_MS,
      () => this.consultarCrud({ vigencia_id: vigenciaId }),
    );
    return this.aplicarAlcance(await this.clasificar(datos), alcance);
  }

  private async consultarCrud(
    params: Record<string, string | number>,
  ): Promise<DatosCrud> {
    const res = await this.crud.traerDataCrud(
      'resumen-plan-mejoramiento/tablero',
      null,
      {
        ...params,
        estado_auditoria_id: AUDITORIA_ESTADO.APROBADO_INFORME_FINAL_JEFE,
        tipo_soporte_id: ACCION_MEJORA.TIPO_DOCUMENTO_SOPORTE_AVANCE,
      },
    );
    return res.Data;
  }

  private async clasificar(datos: DatosCrud): Promise<ConjuntoTablero> {
    const fuentes = await this.fuentes();
    const fuenteDe = (p: PlanCrud) =>
      p.fuente ?? (p.origen === 'EXTERNA' ? fuentes.externa : fuentes.interna);
    return clasificarDatos(datos, fuenteDe, new Date());
  }

  private async aplicarAlcance(
    conjunto: ConjuntoTablero,
    alcance: AlcanceTablero,
  ): Promise<ConjuntoTablero> {
    switch (alcance.tipo) {
      case 'general':
        return conjunto;
      case 'auditor':
        return alcanceAuditor(conjunto, alcance.personaId);
      case 'auditado':
        return alcanceAuditado(
          conjunto,
          await this.tercerosHelper.getDependenciasByPersona(
            alcance.personaId,
            alcance.cargoId,
          ),
        );
      case 'ejecutor':
        return alcanceEjecutor(
          conjunto,
          await this.ejecutorDependencia.getPlanIdsDeEjecutor(
            alcance.usuarioId,
          ),
        );
    }
  }

  /** Quita los filtros que el rol tiene fijos: su alcance ya los aplicó. */
  private filtrosDe(
    alcance: AlcanceTablero,
    filtros: FiltrosTablero,
  ): FiltrosTablero {
    if (alcance.tipo === 'auditor')
      return { ...filtros, auditor_id: undefined };
    if (alcance.tipo === 'auditado') {
      return { ...filtros, dependencia_ids: [], incluir_apoyo: false };
    }
    return filtros;
  }

  // ── Respuestas ────────────────────────────────────────────

  private opcion(
    id: number | null,
    nombres: Map<number, string>,
  ): Opcion | null {
    return id === null ? null : { id, nombre: nombres.get(id) ?? String(id) };
  }

  private planDto(
    plan: PlanTablero,
    acciones: AccionTablero[],
    nombres: Nombres,
  ) {
    const eficaces = acciones.filter((a) => a.eficaz).length;
    return {
      plan_id: plan._id,
      auditoria_id: plan.auditoria_id,
      origen: plan.origen,
      codigo: plan.codigo,
      nombre: plan.nombre,
      nombre_entidad: plan.nombre_entidad,
      fuente: this.opcion(plan.fuente, nombres.fuentes),
      tipo: this.opcion(plan.tipo_evaluacion_id, nombres.tipos),
      dependencias: plan.dependencia_ids.map((id) => ({
        id,
        nombre: this.nombreDependencia(id, nombres.dependencias),
      })),
      auditores: plan.auditores.map((a) => ({
        id: a.auditor_id,
        nombre: nombres.auditores.get(a.auditor_id) ?? '',
        lider: a.lider,
      })),
      grupo: plan.grupo,
      fecha_apertura: plan.fecha_apertura,
      fecha_estado: plan.fecha_estado,
      plazo: plan.plazo,
      fuera_de_plazo: plan.fuera_de_plazo,
      total_acciones: acciones.length,
      acciones_eficaces: eficaces,
      avance_pct: porcentaje(eficaces, acciones.length),
      acciones_vencidas: acciones.filter((a) => a.semaforo === 'VENCIDA')
        .length,
    };
  }

  private accionDto(
    a: AccionTablero,
    nombres: Nombres,
    alcance: AlcanceTablero,
  ) {
    const dependencias = (lider: boolean) =>
      a.responsables
        .filter((r) => r.lider === lider)
        .map((r) =>
          this.nombreDependencia(r.dependencia_id, nombres.dependencias),
        );
    return {
      accion_id: a._id,
      plan_id: a.plan_mejoramiento_id,
      auditoria_id: a.plan.auditoria_id,
      codigo_plan: a.plan.codigo,
      nombre_plan: a.plan.nombre,
      origen: a.plan.origen,
      fuente: this.opcion(a.plan.fuente, nombres.fuentes),
      no_accion: a.no_accion,
      descripcion: a.descripcion,
      tipo: ACCION_MEJORA.TIPOS[a.tipo_id] ?? '',
      dependencia_lider: dependencias(true).join(', '),
      dependencias_apoyo: dependencias(false),
      fecha_inicio: a.fecha_inicio,
      fecha_fin: a.fecha_fin,
      dias_para_vencer: a.dias_para_vencer,
      estado_ejecucion: a.estado_ejecucion,
      semaforo: a.semaforo,
      grupo: a.grupo,
      calificacion: a.calificacion,
      total_soportes: a.total_soportes,
      /** Solo el auditor asignado al plan revisa evidencias y califica. */
      auditor_plan_asignado:
        alcance.tipo === 'auditor' &&
        a.plan.auditores.some(
          (x) => Number(x.auditor_id) === alcance.personaId,
        ),
    };
  }

  /** Valores que tienen datos dentro del alcance: son los que se ofrecen en los filtros. */
  private async opciones({ planes, acciones }: ConjuntoTablero) {
    const nombres = await this.nombresDe(planes);
    const listar = (
      ids: (number | null)[],
      nombre: (id: number) => string,
    ): Opcion[] =>
      [...new Set(ids.filter((id): id is number => id !== null))]
        .map((id) => ({ id, nombre: nombre(id) }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return {
      fuentes: listar(
        planes.map((p) => p.fuente),
        (id) => nombres.fuentes.get(id) ?? String(id),
      ),
      tipos: listar(
        planes.map((p) => p.tipo_evaluacion_id),
        (id) => nombres.tipos.get(id) ?? String(id),
      ),
      dependencias: listar(
        [
          ...planes.flatMap((p) => p.dependencia_ids),
          ...acciones.flatMap((a) =>
            a.responsables.map((r) => r.dependencia_id),
          ),
        ],
        (id) => this.nombreDependencia(id, nombres.dependencias),
      ),
      auditores: listar(
        planes.flatMap((p) => p.auditores.map((a) => a.auditor_id)),
        (id) => nombres.auditores.get(id) ?? '',
      ),
    };
  }

  /** Cambios de estado del plan, del más reciente al más antiguo. */
  private async trazabilidad(planId: string) {
    const [res, estados] = await Promise.all([
      this.crud.traerDataCrud('plan-mejoramiento-estado', null, {
        query: `plan_mejoramiento_id:${planId},activo:true`,
        limit: 0,
      }),
      this.nombresParametros(TIPO_PARAMETRO.AUDITORIA_ESTADO),
    ]);
    const registros: any[] = [...(res?.Data ?? [])].sort(
      (a, b) =>
        new Date(b.fecha_ejecucion_estado ?? 0).getTime() -
        new Date(a.fecha_ejecucion_estado ?? 0).getTime(),
    );
    const usuarios = await this.nombresTerceros(
      registros.map((r) => r.usuario_id),
    );
    return registros.map((r) => ({
      estado_id: r.estado_id ?? null,
      estado: estados.get(r.estado_id) ?? String(r.estado_id ?? ''),
      usuario: usuarios.get(r.usuario_id) ?? '',
      rol:
        environment.ETIQUETAS_ROL[
          r.usuario_rol as keyof typeof environment.ETIQUETAS_ROL
        ] ??
        r.usuario_rol ??
        '',
      observacion: r.observacion ?? '',
      fecha: r.fecha_ejecucion_estado ?? null,
    }));
  }

  // ── Nombres ───────────────────────────────────────────────

  private nombreDependencia(id: number, nombres: Map<number, string>): string {
    if (id === SIN_DEPENDENCIA) return 'Sin dependencia líder';
    return nombres.get(id) ?? `Dependencia ${id}`;
  }

  private async nombresDe(planes: PlanTablero[]): Promise<Nombres> {
    const [dependencias, tipos, fuentes, auditores] = await Promise.all([
      this.nombresDependencias(),
      this.nombresParametros(TIPO_PARAMETRO.TIPO_EVALUACION),
      this.fuentes(),
      this.nombresTerceros(
        planes.flatMap((p) => p.auditores.map((a) => a.auditor_id)),
      ),
    ]);
    return { dependencias, tipos, fuentes: fuentes.nombres, auditores };
  }

  /** Si Oikos falla se muestran los ids: las cifras del tablero no dependen de los nombres. */
  private nombresDependencias(): Promise<Map<number, string>> {
    return this.nombresOpcionales('dependencias', async () => {
      const { parametros } = await firstValueFrom(
        this.dominios.getDependencias(),
      );
      return new Map(parametros.map((d: any) => [d.Id, d.Nombre]));
    });
  }

  private nombresParametros(tipo: number): Promise<Map<number, string>> {
    return this.nombresOpcionales(`parametros:${tipo}`, async () => {
      const { parametros } = await firstValueFrom(
        this.dominios.getParametros(tipo),
      );
      return new Map(parametros.map((p: any) => [p.Id, p.Nombre]));
    });
  }

  private async nombresOpcionales(
    clave: string,
    consulta: () => Promise<Map<number, string>>,
  ): Promise<Map<number, string>> {
    try {
      return await this.enCache(clave, TABLERO.CACHE_NOMBRES_MS, consulta);
    } catch (error: any) {
      this.logger.warn(`No se pudieron consultar ${clave}: ${error?.message}`);
      return new Map();
    }
  }

  private async nombresTerceros(ids: number[]): Promise<Map<number, string>> {
    const unicos = [...new Set(ids.filter(Boolean))];
    const nombres = await Promise.all(
      unicos.map(async (id): Promise<[number, string]> => {
        try {
          const tercero = await this.enCache(
            `tercero:${id}`,
            TABLERO.CACHE_NOMBRES_MS,
            () => this.tercerosHelper.getTerceroById(String(id)),
          );
          return [id, nombreTercero(tercero) || `Usuario ${id}`];
        } catch {
          return [id, `Usuario ${id}`];
        }
      }),
    );
    return new Map(nombres);
  }

  /**
   * Fuentes del plan. Aquí un fallo sí se propaga: sin ellas, los planes sin fuente guardada
   * quedarían por fuera del filtro y las cifras serían incorrectas.
   */
  private fuentes(): Promise<Fuentes> {
    const { TIPO_PARAMETRO: tipo, CODIGO_ABREVIACION } =
      AUDITORIA_EXTERNA.FUENTE_PLAN;
    return this.enCache('fuentes', TABLERO.CACHE_NOMBRES_MS, async () => {
      const res = await this.parametros.get('parametro', null, {
        query: `TipoParametroId:${tipo},Activo:true`,
        fields: 'Id,Nombre,CodigoAbreviacion',
        limit: 0,
      });
      const lista: any[] = (res?.Data ?? []).filter((f: any) => f?.Id);
      const externa = lista.find(
        (f) => f.CodigoAbreviacion === CODIGO_ABREVIACION,
      );
      const interna = lista.find((f) =>
        /auditor[ií]a\s+interna/i.test(f.Nombre),
      );
      return {
        nombres: new Map<number, string>(lista.map((f) => [f.Id, f.Nombre])),
        interna: interna?.Id ?? null,
        externa: externa?.Id ?? null,
      };
    });
  }

  /** Guarda la promesa para que las consultas simultáneas compartan una sola petición. */
  private enCache<T>(
    clave: string,
    duracion: number,
    consulta: () => Promise<T>,
  ): Promise<T> {
    const ahora = Date.now();
    for (const [k, v] of this.cache)
      if (v.expira <= ahora) this.cache.delete(k);
    const guardado = this.cache.get(clave);
    if (guardado) return guardado.valor;

    const entrada = { expira: ahora + duracion, valor: consulta() };
    this.cache.set(clave, entrada);
    // Un fallo no se guarda: la siguiente petición vuelve a intentarlo
    entrada.valor.catch(() => {
      if (this.cache.get(clave) === entrada) this.cache.delete(clave);
    });
    return entrada.valor;
  }
}
