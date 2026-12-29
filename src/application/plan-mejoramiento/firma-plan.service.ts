import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { environment } from 'src/config/configuration';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { NuxeoService } from 'src/shared/services/nuxeo.service';
import { OikosService } from 'src/shared/services/oikos.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { PlantillaPlanMejoramientoService } from '../plantilla/services/plantilla-plan-mejoramiento.service';
import { RemisionHallazgoService } from '../hallazgo-remision/remision-hallazgo.service';
import {
  ESTADOS_EDITABLES_PLAN,
  asegurarPlanEditable,
  dependenciasDeHallazgoExterno,
  detalleConflicto,
  llamarCrud,
  mensajeTurnoOcupado,
} from './crud-condicionado';
import {
  dependenciasRequeridas,
  etapaFirma,
  firmantesPendientes,
  mismasDependencias,
  participacionPorDependencia,
} from './firma-plan.utils';
import {
  motivoAccionDespuesDelPlan,
  motivoFechaFinFueraDeRango,
  motivoFechaFinPlanFueraDeRango,
  ultimoDiaEjecucion,
} from './rango-ejecucion.utils';

const {
  PLAN_MEJORAMIENTO_ESTADO: ESTADO,
  PLAN_MEJORAMIENTO_FIRMA: FIRMA,
  DOCUMENTO_PLAN_MEJORAMIENTO: DOCUMENTO,
  ACCION_MEJORA_ESTADO,
  CARGO,
} = environment;

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

/** Estados desde los que se genera el documento: formulación o devuelto por el auditor */
const ESTADOS_FORMULACION = [
  ESTADO.CREANDO_PLAN_MEJORAMIENTO,
  ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
];
const EN_FIRMA = ESTADO.FIRMA_DEPENDENCIAS_PLAN_MEJORAMIENTO;

const CARGO_POR_ROL: Record<string, number> = {
  JEFE_DEPENDENCIA: CARGO.JEFE_DEPENDENCIA_ID,
  ASISTENTE_DEPENDENCIA: CARGO.ASISTENTE_DEPENDENCIA_ID,
};
const ROL_EJECUTOR = 'EJECUTOR_AUDITADO';

/** Firma guardada en documento.metadatos.firmas */
interface FirmaGuardada {
  dependencia_id: number;
  usuario_id: number;
  nombre: string;
  cargo?: string;
  oficina?: string;
  tipo_id?: string;
  identificacion?: string;
  fecha?: string;
}

/**
 * Auditoría interna: confirman las auditadas que lideran acciones, se genera el PDF y firman sus jefes.
 * Auditoría externa (#955): confirman las dependencias asignadas a los hallazgos y, con la última
 * confirmación, el plan pasa directo al auditor (no hay documento firmado).
 */
type TipoPlan = 'interna' | 'externa';

/** Hallazgo de una auditoría externa: trae las dependencias que deben responderlo */
interface HallazgoExterno {
  _id: string;
  dependencia_id: number[];
}

/** Datos del plan que usan todas las operaciones */
interface ContextoPlan {
  plan: any;
  tipo: TipoPlan;
  auditoria: any;
  /** Vacío en los planes de auditorías externas */
  auditoriaId: string;
  auditadas: number[];
  acciones: any[];
  /** Solo en auditorías externas */
  hallazgos: HallazgoExterno[];
  participacion: (ReturnType<typeof participacionPorDependencia>[number] & {
    hallazgos_asignados?: number;
  })[];
  requeridas: number[];
  documento: any | null;
}

/**
 * Confirmación por dependencia y firma electrónica del Plan de Mejoramiento (#979).
 *
 * Un solo documento por plan, sin versiones. El CRUD garantiza la concurrencia con operaciones atómicas
 * (turno, checks, cambios de estado y guardado condicionado de la firma); aquí se validan las reglas del
 * negocio y quién puede hacer cada cosa. El PDF se genera y se sube desde el servidor; la firma la hace el
 * MF con el servicio de firma electrónica, y este servicio solo entrega el turno y guarda el resultado.
 */
@Injectable()
export class FirmaPlanService {
  private readonly logger = new Logger(FirmaPlanService.name);

  constructor(
    private readonly crud: AuditoriaCrudService,
    private readonly terceros: TercerosHelperService,
    private readonly oikos: OikosService,
    private readonly nuxeo: NuxeoService,
    private readonly plantilla: PlantillaPlanMejoramientoService,
    private readonly remision: RemisionHallazgoService,
  ) {}

  // ─── Consulta ────────────────────────────────────────────────────────────────

  /**
   * Estado de la confirmación y la firma: qué dependencias deben confirmar y firmar, quién confirmó y firmó,
   * quién tiene el turno y qué falta para generar el documento. Completa el envío al auditor si quedó
   * pendiente tras la última firma.
   */
  async resumen(planId: string) {
    let ctx = await this.contexto(planId);
    if (await this.completarEnvioPendiente(ctx))
      ctx = await this.contexto(planId);
    await this.retirarDocumentoObsoleto(ctx);

    const turno = await this.turnoVigente(planId);
    const firmas: FirmaGuardada[] = ctx.documento?.metadatos?.firmas ?? [];
    const enFirma = ctx.plan.estado_id === EN_FIRMA;
    const firmantes: number[] = enFirma
      ? (ctx.documento?.metadatos?.dependencias_firmantes ?? [])
      : ctx.requeridas;
    const nombres = await this.nombresDependencias([
      ...ctx.auditadas,
      ...(turno ? [turno.dependencia_id] : []),
    ]);

    return {
      plan_mejoramiento_id: planId,
      tipo: ctx.tipo,
      estado_id: ctx.plan.estado_id,
      fecha_apertura: ctx.plan.fecha_apertura ?? null,
      fecha_fin: ctx.plan.fecha_fin ?? null,
      limite_fecha_fin: ctx.plan.fecha_apertura
        ? ultimoDiaEjecucion(ctx.plan.fecha_apertura)
        : null,
      dependencias: ctx.participacion.map((p) => {
        const confirmacion = (ctx.plan.confirmaciones ?? []).find(
          (c) => c.dependencia_id === p.dependencia_id,
        );
        const firma = firmas.find((f) => f.dependencia_id === p.dependencia_id);
        return {
          ...p,
          nombre:
            nombres.get(p.dependencia_id) ?? `Dependencia ${p.dependencia_id}`,
          requerida: ctx.requeridas.includes(p.dependencia_id),
          firmante: firmantes.includes(p.dependencia_id),
          confirmacion: confirmacion
            ? {
                usuario_id: confirmacion.usuario_id,
                usuario_rol: confirmacion.usuario_rol,
                fecha: confirmacion.fecha,
              }
            : null,
          firma: firma ? { nombre: firma.nombre, fecha: firma.fecha } : null,
        };
      }),
      firmantes,
      documento:
        ctx.documento &&
        (enFirma || this.estadoConDocumentoFirmado(ctx.plan.estado_id))
          ? {
              _id: ctx.documento._id,
              nuxeo_enlace: ctx.documento.nuxeo_enlace,
              fecha_generacion:
                ctx.documento.metadatos?.fecha_generacion ?? null,
              firmas: firmas.length,
            }
          : null,
      turno: turno
        ? {
            ...turno,
            dependencia_nombre:
              nombres.get(turno.dependencia_id) ??
              `Dependencia ${turno.dependencia_id}`,
          }
        : null,
      pendientes_generar: ESTADOS_FORMULACION.includes(ctx.plan.estado_id)
        ? await this.motivosParaGenerar(ctx, true, nombres)
        : [],
    };
  }

  // ─── Confirmación ────────────────────────────────────────────────────────────

  /**
   * La dependencia marca su check (jefe, asistente o ejecutor asignado). Con el último check se intenta
   * generar el documento; si no se puede, el check queda y la respuesta dice por qué.
   */
  async confirmar(planId: string, body: any) {
    const { dependenciaId, usuarioId, rol } = this.datosUsuario(body);
    const ctx = await this.contexto(planId);
    if (!ctx.requeridas.includes(dependenciaId)) {
      throw new BadRequestException(
        ctx.tipo === 'externa'
          ? 'Solo confirman las dependencias con hallazgos asignados en la auditoría externa'
          : 'Solo confirman las dependencias auditadas que lideran al menos una acción del plan',
      );
    }
    await this.verificarPertenencia(
      planId,
      dependenciaId,
      usuarioId,
      rol,
      FIRMA.ROLES_CONFIRMAN,
    );

    const respuesta: any = await llamarCrud(
      () =>
        this.crud.post(`plan-mejoramiento/confirmaciones/${planId}`, {
          dependencia_id: dependenciaId,
          usuario_id: usuarioId,
          usuario_rol: rol,
          estados_permitidos: ESTADOS_FORMULACION,
        }),
      'registrar la confirmación',
    ).catch((error) => this.traducirConflictoEdicion(error));

    const confirmadas = new Set(
      (respuesta?.Data?.confirmaciones ?? []).map((c) => c.dependencia_id),
    );
    if (!ctx.requeridas.every((d) => confirmadas.has(d))) {
      return {
        confirmado: true,
        documento_generado: false,
        enviado_auditor: false,
      };
    }
    if (ctx.tipo === 'externa') {
      try {
        const enviado = await this.enviarAlAuditor(planId, {
          usuario_id: usuarioId,
          usuario_rol: rol,
          dependencia_id: dependenciaId,
        });
        return { confirmado: true, documento_generado: false, ...enviado };
      } catch (error: any) {
        // El check ya quedó: el envío se puede reintentar desde «Enviar al auditor»
        return {
          confirmado: true,
          documento_generado: false,
          enviado_auditor: false,
          motivo: error?.response?.message ?? error?.message,
        };
      }
    }
    try {
      const generado = await this.generarDocumento(planId, {
        usuario_id: usuarioId,
        usuario_rol: rol,
        dependencia_id: dependenciaId,
      });
      return {
        confirmado: true,
        documento_generado: true,
        enviado_auditor: false,
        ...generado,
      };
    } catch (error: any) {
      // El check ya quedó: la generación se puede reintentar desde «Generar documento»
      return {
        confirmado: true,
        documento_generado: false,
        enviado_auditor: false,
        motivo: error?.response?.message ?? error?.message,
      };
    }
  }

  /** La dependencia quita su propio check mientras el plan esté en formulación */
  async retirarConfirmacion(planId: string, body: any) {
    const { dependenciaId, usuarioId, rol } = this.datosUsuario(body);
    this.validarPlanId(planId);
    await this.verificarPertenencia(
      planId,
      dependenciaId,
      usuarioId,
      rol,
      FIRMA.ROLES_CONFIRMAN,
    );
    await asegurarPlanEditable(this.crud, planId, [dependenciaId]);
    return { confirmado: false };
  }

  /**
   * El MF la llama antes de eliminar una acción o cambiar sus responsables: comprueba que el plan se pueda
   * editar y quita el check de las dependencias que lideran la acción y de las indicadas. En externas quita
   * también el de las asignadas al hallazgo de la acción, que son las que confirman.
   */
  async prepararEdicion(planId: string, body: any) {
    this.validarPlanId(planId);
    const indicadas: number[] = Array.isArray(body?.dependencia_ids)
      ? body.dependencia_ids.map(Number)
      : [];
    if (indicadas.some((d) => !Number.isInteger(d))) {
      throw new BadRequestException(
        'dependencia_ids debe ser una lista de enteros',
      );
    }
    const deLaAccion = body?.accion_mejora_id
      ? await this.dependenciasDeAccion(planId, String(body.accion_mejora_id))
      : [];
    const afectadas = [...new Set([...indicadas, ...deLaAccion])];
    await asegurarPlanEditable(this.crud, planId, afectadas);
    return { confirmaciones_retiradas: afectadas };
  }

  // ─── Fecha fin ───────────────────────────────────────────────────────────────

  /** Fecha fin del plan: cualquier día entre el inicio y 12 meses después, y no antes de ninguna acción */
  async actualizarFechaFin(planId: string, body: any) {
    const ctx = await this.contexto(planId);
    if (!ctx.plan.fecha_apertura) {
      throw new BadRequestException('El plan aún no tiene fecha de inicio');
    }
    const motivo = motivoFechaFinPlanFueraDeRango(
      ctx.plan.fecha_apertura,
      body?.fecha_fin,
    );
    if (motivo) throw new BadRequestException(motivo);

    const posteriores = ctx.acciones.filter((a) =>
      motivoAccionDespuesDelPlan(a.fecha_fin, body.fecha_fin),
    );
    if (posteriores.length) {
      throw new BadRequestException(
        `${posteriores.length} acción(es) terminan después de esa fecha. Ajústelas antes de cambiar la fecha fin del plan.`,
      );
    }

    const respuesta: any = await llamarCrud(
      () =>
        this.crud.put('plan-mejoramiento/campos-formulacion', planId, {
          fecha_fin: new Date(body.fecha_fin).toISOString(),
          estados_permitidos: ESTADOS_EDITABLES_PLAN,
        }),
      'actualizar la fecha fin del plan',
    ).catch((error) => this.traducirConflictoEdicion(error));
    return { fecha_fin: respuesta?.Data?.fecha_fin ?? null };
  }

  // ─── Generación del documento ────────────────────────────────────────────────

  /**
   * Genera el PDF con todos los checks y pasa el plan a «En firma de dependencias». Mientras tanto tiene el
   * turno: nadie edita, confirma ni genera. Si algo falla, el plan queda en formulación con sus checks.
   */
  async generarDocumento(planId: string, body: any) {
    const usuarioId = this.entero(body?.usuario_id, 'usuario_id');
    const ctx = await this.contexto(planId);
    if (ctx.tipo === 'externa') {
      throw new BadRequestException(
        'Los planes de auditorías externas no generan documento: se envían al auditor con la última confirmación',
      );
    }
    if (!ESTADOS_FORMULACION.includes(ctx.plan.estado_id)) {
      throw new ConflictException('El plan no está en formulación');
    }
    const motivos = await this.motivosParaGenerar(ctx, false);
    if (motivos.length)
      throw new BadRequestException({
        statusCode: 400,
        message: motivos.join(' '),
        motivos,
      });

    const dependenciaTurno = Number.isInteger(Number(body?.dependencia_id))
      ? Number(body.dependencia_id)
      : ctx.requeridas[0];
    const turno: any = (
      await llamarCrud(
        () =>
          this.crud.post(`plan-mejoramiento/bloqueos/${planId}`, {
            operacion: 'GENERAR',
            dependencia_id: dependenciaTurno,
            usuario_id: usuarioId,
            estados_permitidos: ESTADOS_FORMULACION,
            dependencias_requeridas: ctx.requeridas,
            duracion_segundos: FIRMA.DURACION_TURNO_SEGUNDOS,
          }),
        'reservar el plan para generar el documento',
      ).catch((error) => this.traducirConflictoTurno(error))
    )?.Data;

    try {
      // Con el turno nadie edita: se vuelve a leer para que el PDF y los firmantes salgan del mismo estado
      const vigente = await this.contexto(planId);
      if (!mismasDependencias(vigente.requeridas, ctx.requeridas)) {
        throw new ConflictException(
          'Las dependencias con acciones cambiaron. Vuelva a intentarlo.',
        );
      }
      const pendientes = await this.motivosParaGenerar(vigente, true);
      if (pendientes.length) throw new ConflictException(pendientes.join(' '));

      const pdf = await this.renderizar(vigente.auditoriaId);
      const fechaGeneracion = new Date().toISOString();
      const consecutivo =
        vigente.auditoria?.consecutivo_OCI || vigente.auditoriaId;
      const referencia = await this.nuxeo
        .subirDocumento({
          IdTipoDocumento: DOCUMENTO.ID_TIPO_DOCUMENTO_GESTOR,
          nombre: `Plan_Mejoramiento_${consecutivo}`,
          descripcion: 'Plan de mejoramiento para firma de las dependencias',
          metadatos: {
            auditoria_id: vigente.auditoriaId,
            plan_mejoramiento_id: planId,
          },
          file: pdf,
        })
        .catch((error) => {
          this.logger.error(
            `No se pudo subir el plan ${planId} al gestor documental: ${error?.message}`,
          );
          throw new BadGatewayException(
            'No se pudo guardar el documento en el gestor documental',
          );
        });
      const documento = await this.guardarDocumentoVigente(
        vigente,
        referencia,
        fechaGeneracion,
      );

      await llamarCrud(
        () =>
          this.crud.put('plan-mejoramiento/transiciones', planId, {
            estados_origen: ESTADOS_FORMULACION,
            estado_destino: EN_FIRMA,
            token: turno.token,
            historial: {
              usuario_id: usuarioId,
              usuario_rol: body?.usuario_rol,
              observacion:
                'Documento generado para la firma de las dependencias',
            },
          }),
        'pasar el plan a firma',
      );
      return {
        estado_id: EN_FIRMA,
        documento_id: documento?._id,
        fecha_generacion: fechaGeneracion,
      };
    } catch (error) {
      await this.liberar(planId, turno.token);
      throw error;
    }
  }

  // ─── Envío de planes de auditorías externas ──────────────────────────────────

  /**
   * Auditorías externas (#955): con todas las dependencias confirmadas, el plan pasa al auditor. Toma el
   * turno exigiendo los checks (nadie edita ni confirma mientras tanto), vuelve a validar y cambia el estado
   * con el mismo token. Si algo falla, el plan queda en formulación con sus checks.
   */
  async enviarAlAuditor(planId: string, body: any) {
    const usuarioId = this.entero(body?.usuario_id, 'usuario_id');
    const ctx = await this.contexto(planId);
    if (ctx.tipo !== 'externa') {
      throw new BadRequestException(
        'Los planes de auditorías internas pasan al auditor con la última firma de las dependencias',
      );
    }
    if (!ESTADOS_FORMULACION.includes(ctx.plan.estado_id)) {
      throw new ConflictException('El plan no está en formulación');
    }
    const motivos = await this.motivosParaGenerar(ctx, false);
    if (motivos.length)
      throw new BadRequestException({
        statusCode: 400,
        message: motivos.join(' '),
        motivos,
      });

    const dependenciaTurno = Number.isInteger(Number(body?.dependencia_id))
      ? Number(body.dependencia_id)
      : ctx.requeridas[0];
    const turno: any = (
      await llamarCrud(
        () =>
          this.crud.post(`plan-mejoramiento/bloqueos/${planId}`, {
            operacion: 'ENVIAR',
            dependencia_id: dependenciaTurno,
            usuario_id: usuarioId,
            estados_permitidos: ESTADOS_FORMULACION,
            dependencias_requeridas: ctx.requeridas,
            duracion_segundos: FIRMA.DURACION_TURNO_SEGUNDOS,
          }),
        'reservar el plan para enviarlo al auditor',
      ).catch((error) => this.traducirConflictoTurno(error))
    )?.Data;

    try {
      // Con el turno nadie edita: se valida de nuevo sobre el estado definitivo
      const vigente = await this.contexto(planId);
      if (!mismasDependencias(vigente.requeridas, ctx.requeridas)) {
        throw new ConflictException(
          'Las dependencias con hallazgos cambiaron. Vuelva a intentarlo.',
        );
      }
      const pendientes = await this.motivosParaGenerar(vigente, true);
      if (pendientes.length) throw new ConflictException(pendientes.join(' '));

      await llamarCrud(
        () =>
          this.crud.put('plan-mejoramiento/transiciones', planId, {
            estados_origen: ESTADOS_FORMULACION,
            estado_destino: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
            token: turno.token,
            historial: {
              usuario_id: usuarioId,
              usuario_rol: body?.usuario_rol,
              observacion:
                'Confirmado por todas las dependencias y enviado a revisión del auditor',
            },
          }),
        'enviar el plan al auditor',
      );
      return {
        enviado_auditor: true,
        estado_id: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
      };
    } catch (error) {
      await this.liberar(planId, turno.token);
      throw error;
    }
  }

  // ─── Firma ───────────────────────────────────────────────────────────────────

  /**
   * Entrega el turno de firma al jefe de una dependencia firmante que aún no ha firmado. Devuelve el PDF
   * vigente, la etapa de firma y los firmantes anteriores, que la última etapa necesita.
   */
  async tomarTurnoFirma(planId: string, body: any) {
    const dependenciaId = this.entero(body?.dependencia_id, 'dependencia_id');
    const usuarioId = this.entero(body?.usuario_id, 'usuario_id');
    this.validarPlanId(planId);
    await this.verificarJefe(dependenciaId, usuarioId);

    const plan = await this.leerPlan(planId);
    if (plan.estado_id !== EN_FIRMA)
      throw new ConflictException('El plan no está en firma de dependencias');
    const documento = await this.documentoVigente(
      planId,
      this.idDe(plan.auditoria_id),
    );
    this.validarDocumentoParaFirmar(
      documento,
      dependenciaId,
      body?.fecha_generacion,
    );

    const turno: any = (
      await llamarCrud(
        () =>
          this.crud.post(`plan-mejoramiento/bloqueos/${planId}`, {
            operacion: 'FIRMAR',
            dependencia_id: dependenciaId,
            usuario_id: usuarioId,
            estados_permitidos: [EN_FIRMA],
            duracion_segundos: FIRMA.DURACION_TURNO_SEGUNDOS,
          }),
        'tomar el turno de firma',
      ).catch((error) => this.traducirConflictoTurno(error))
    )?.Data;

    try {
      // Otra firma pudo guardarse entre la lectura y el turno: se firma siempre el último PDF
      const vigente = await this.documentoVigente(
        planId,
        this.idDe(plan.auditoria_id),
      );
      this.validarDocumentoParaFirmar(
        vigente,
        dependenciaId,
        documento.metadatos?.fecha_generacion,
      );
      const firmas: FirmaGuardada[] = vigente.metadatos?.firmas ?? [];
      const firmantes: number[] =
        vigente.metadatos?.dependencias_firmantes ?? [];
      return {
        token: turno.token,
        fecha_expiracion: turno.fecha_expiracion,
        documento: {
          _id: vigente._id,
          nuxeo_enlace: vigente.nuxeo_enlace,
          fecha_generacion: vigente.metadatos?.fecha_generacion,
        },
        etapa_firma: etapaFirma(firmas.length, firmantes.length),
        firmantes_previos: firmas.map((f) => ({
          nombre: f.nombre,
          cargo: f.cargo,
          oficina: f.oficina,
          tipoId: f.tipo_id,
          identificacion: f.identificacion,
        })),
        total_firmantes: firmantes.length,
      };
    } catch (error) {
      await this.liberar(planId, turno.token);
      throw error;
    }
  }

  /**
   * Guarda el PDF firmado si quien firma conserva el turno y el documento no cambió. Con la última firma el
   * plan pasa al auditor; si ese paso falla, la siguiente consulta del resumen lo completa.
   */
  async guardarFirma(planId: string, body: any) {
    this.validarPlanId(planId);
    const dependenciaId = this.entero(body?.dependencia_id, 'dependencia_id');
    const usuarioId = this.entero(body?.usuario_id, 'usuario_id');
    const token = this.texto(body?.token, 'token');
    const firmante = body?.firmante ?? {};
    const nombre = this.texto(firmante.nombre, 'firmante.nombre');

    const titular: any = (
      await llamarCrud(
        () =>
          this.crud.put('plan-mejoramiento/bloqueos-verificacion', planId, {
            token,
          }),
        'verificar el turno de firma',
      )
    )?.Data;
    if (
      !titular?.es_titular ||
      titular.operacion !== 'FIRMAR' ||
      titular.dependencia_id !== dependenciaId
    ) {
      throw new ConflictException({
        statusCode: 409,
        message:
          'El turno de firma venció o ya no le pertenece. Vuelva a firmar el documento actual.',
        detalle: { motivo: 'turno' },
      });
    }

    const plan = await this.leerPlan(planId);
    const documento = await this.documentoVigente(
      planId,
      this.idDe(plan.auditoria_id),
    );
    if (!documento) {
      await this.liberar(planId, token);
      throw new ConflictException(
        'El documento ya no está vigente: el plan fue reabierto o devuelto',
      );
    }

    let actualizado: any;
    try {
      actualizado = (
        await llamarCrud(
          () =>
            this.crud.put('documento/firmas', String(documento._id), {
              nuxeo_enlace_base: this.texto(
                body?.nuxeo_enlace_base,
                'nuxeo_enlace_base',
              ),
              nuxeo_id: this.entero(body?.nuxeo_id, 'nuxeo_id'),
              nuxeo_enlace: this.texto(body?.nuxeo_enlace, 'nuxeo_enlace'),
              firma: {
                dependencia_id: dependenciaId,
                usuario_id: usuarioId,
                nombre,
                cargo: firmante.cargo,
                oficina: firmante.oficina,
                tipo_id: firmante.tipoId,
                identificacion: firmante.identificacion,
              },
            }),
          'guardar la firma',
        )
      )?.Data;
    } catch (error) {
      await this.liberar(planId, token);
      throw this.traducirConflictoFirma(error);
    }

    const firmantes: number[] =
      actualizado?.metadatos?.dependencias_firmantes ?? [];
    const pendientes = firmantesPendientes(
      firmantes,
      actualizado?.metadatos?.firmas ?? [],
    );
    if (pendientes.length) {
      await this.liberar(planId, token);
      return {
        firmado: true,
        firmas_pendientes: pendientes.length,
        enviado_auditor: false,
      };
    }

    const enviado = await llamarCrud(
      () =>
        this.crud.put('plan-mejoramiento/transiciones', planId, {
          estados_origen: [EN_FIRMA],
          estado_destino: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
          token,
          historial: {
            usuario_id: usuarioId,
            usuario_rol: FIRMA.ROL_FIRMA,
            observacion:
              'Firmado por todas las dependencias y enviado a revisión del auditor',
          },
        }),
      'enviar el plan al auditor',
    )
      .then(() => true)
      .catch((error) => {
        this.logger.warn(
          `El plan ${planId} quedó firmado sin pasar al auditor: ${error?.message}`,
        );
        return false;
      });
    if (!enviado) await this.liberar(planId, token);
    return { firmado: true, firmas_pendientes: 0, enviado_auditor: enviado };
  }

  /** Libera el turno de quien canceló o no pudo firmar */
  async liberarTurno(planId: string, body: any) {
    this.validarPlanId(planId);
    const liberado = await this.liberar(
      planId,
      this.texto(body?.token, 'token'),
    );
    return { liberado };
  }

  // ─── Reapertura y devolución ─────────────────────────────────────────────────

  /**
   * El jefe de una dependencia firmante reabre el plan durante las firmas. Solo su dependencia pierde el
   * check; el PDF deja de estar vigente y, cuando vuelva a confirmar, todas firman el documento nuevo.
   */
  async reabrir(planId: string, body: any) {
    const dependenciaId = this.entero(body?.dependencia_id, 'dependencia_id');
    const usuarioId = this.entero(body?.usuario_id, 'usuario_id');
    const observacion = this.observacion(body?.observacion);
    this.validarPlanId(planId);
    await this.verificarJefe(dependenciaId, usuarioId);

    const plan = await this.leerPlan(planId);
    if (plan.estado_id !== EN_FIRMA)
      throw new ConflictException('El plan no está en firma de dependencias');
    const documento = await this.documentoVigente(
      planId,
      this.idDe(plan.auditoria_id),
    );
    if (
      !(documento?.metadatos?.dependencias_firmantes ?? []).includes(
        dependenciaId,
      )
    ) {
      throw new ForbiddenException(
        'Solo reabre el jefe de una dependencia que firma el plan',
      );
    }
    const nombre = (await this.nombresDependencias([dependenciaId])).get(
      dependenciaId,
    );

    await llamarCrud(
      () =>
        this.crud.put('plan-mejoramiento/transiciones', planId, {
          estados_origen: [EN_FIRMA],
          estado_destino: ESTADO.CREANDO_PLAN_MEJORAMIENTO,
          exigir_bloqueo_libre: true,
          retirar_confirmaciones: [dependenciaId],
          historial: {
            usuario_id: usuarioId,
            usuario_rol: FIRMA.ROL_FIRMA,
            observacion: `Plan reabierto por ${nombre ?? `la dependencia ${dependenciaId}`}: ${observacion}`,
          },
        }),
      'reabrir el plan',
    ).catch((error) =>
      this.traducirConflictoTurno(
        error,
        'Hay una firma en curso. Intente de nuevo cuando termine.',
      ),
    );

    await this.retirarDocumento(documento);
    return { estado_id: ESTADO.CREANDO_PLAN_MEJORAMIENTO };
  }

  /** El auditor devuelve el plan: se quitan todos los checks y el PDF firmado deja de estar vigente */
  async devolver(planId: string, body: any) {
    const usuarioId = this.entero(body?.usuario_id, 'usuario_id');
    const observacion = this.observacion(body?.observacion);
    const plan = await this.leerPlan(planId);

    await llamarCrud(
      () =>
        this.crud.put('plan-mejoramiento/transiciones', planId, {
          estados_origen: [ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR],
          estado_destino: ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
          vaciar_confirmaciones: true,
          liberar_bloqueo: true,
          historial: {
            usuario_id: usuarioId,
            usuario_rol: body?.usuario_rol,
            observacion,
          },
        }),
      'devolver el plan',
    ).catch((error) => {
      if (detalleConflicto(error)?.motivo === 'estado') {
        throw new ConflictException('El plan no está en revisión del auditor');
      }
      throw error;
    });

    // Los planes de auditorías externas no tienen PDF firmado por las dependencias (#955). Además se devuelven
    // por acción (devolverPorAccion); esta ruta es la de las internas
    const auditoriaId = this.idDe(plan.auditoria_id);
    if (auditoriaId) {
      await this.retirarDocumento(
        await this.documentoVigente(planId, auditoriaId),
      );
    }
    return { estado_id: ESTADO.RECHAZADO_PLAN_MEJORAMIENTO };
  }

  /**
   * Auditorías externas (#955): el auditor dictamina acción por acción, así que una acción no conforme
   * devuelve el plan. Solo pierden el check las dependencias asignadas a ese hallazgo y las que lideran la
   * acción; las demás no tienen nada que corregir. Se puede repetir: con el plan ya devuelto por otra acción,
   * solo quita los checks.
   */
  async devolverPorAccion(planId: string, body: any) {
    this.validarPlanId(planId);
    const usuarioId = this.entero(body?.usuario_id, 'usuario_id');
    const observacion = this.observacion(body?.observacion);
    const accionId = this.texto(body?.accion_mejora_id, 'accion_mejora_id');
    const plan = await this.leerPlan(planId);
    if (!this.idDe(plan.auditoria_externa_id)) {
      throw new BadRequestException(
        'Los planes de auditorías internas se devuelven completos, no por acción',
      );
    }
    const accion = await this.leerAccionDelPlan(planId, accionId);
    if (accion.estado_id !== ACCION_MEJORA_ESTADO.RECHAZADA) {
      throw new ConflictException(
        'La acción no está dictaminada como no conforme',
      );
    }
    const dependencias = await this.dependenciasDeAccion(planId, accionId);
    const respuesta = {
      estado_id: ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
      confirmaciones_retiradas: dependencias,
    };

    const devolver = () =>
      llamarCrud(
        () =>
          this.crud.put('plan-mejoramiento/transiciones', planId, {
            estados_origen: [ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR],
            estado_destino: ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
            retirar_confirmaciones: dependencias,
            liberar_bloqueo: true,
            historial: {
              usuario_id: usuarioId,
              usuario_rol: body?.usuario_rol,
              observacion,
            },
          }),
        'devolver el plan',
      );
    try {
      await devolver();
      return respuesta;
    } catch (error) {
      const detalle = detalleConflicto(error);
      if (detalle?.motivo !== 'estado') throw error;
      if (detalle.estado_id !== ESTADO.RECHAZADO_PLAN_MEJORAMIENTO) {
        throw new ConflictException('El plan no está en revisión del auditor');
      }
    }
    // Ya estaba devuelto por otra acción: basta con quitar los checks
    await asegurarPlanEditable(this.crud, planId, dependencias);
    return respuesta;
  }

  // ─── Contexto y reglas ───────────────────────────────────────────────────────

  private async contexto(planId: string): Promise<ContextoPlan> {
    this.validarPlanId(planId);
    const plan = await this.leerPlan(planId);
    const auditoriaId = this.idDe(plan.auditoria_id);
    const externaId = this.idDe(plan.auditoria_externa_id);
    if (!auditoriaId && !externaId) {
      throw new BadRequestException(
        'El plan no está asociado a una auditoría interna ni externa',
      );
    }

    let auditoria: any;
    let auditadas: number[];
    let hallazgos: HallazgoExterno[] = [];
    if (auditoriaId) {
      auditoria = (await this.crud.traerDataCrud('auditoria', auditoriaId))
        ?.Data;
      if (!auditoria)
        throw new NotFoundException(
          `No se encontró la auditoría ${auditoriaId}`,
        );
      const padreId = this.idDe(auditoria.auditoria_padre_id);
      const padre = padreId
        ? (await this.crud.traerDataCrud('auditoria-padre', padreId))?.Data
        : null;
      auditadas = this.enteros(padre?.dependencia_id);
    } else {
      auditoria = (
        await this.crud.traerDataCrud('auditoria-externa', externaId)
      )?.Data;
      if (!auditoria)
        throw new NotFoundException(
          `No se encontró la auditoría externa ${externaId}`,
        );
      hallazgos = (
        await this.consultar(
          'auditoria-externa-hallazgo',
          `auditoria_externa_id:${externaId},activo:true`,
          '_id,dependencia_id',
        )
      ).map((h) => ({
        _id: String(h._id),
        dependencia_id: this.enteros(h.dependencia_id),
      }));
      // Las de la auditoría y las de sus hallazgos (el registro las toma de los hallazgos)
      auditadas = [
        ...new Set([
          ...this.enteros(auditoria.dependencia_id),
          ...hallazgos.flatMap((h) => h.dependencia_id),
        ]),
      ];
    }

    const acciones = await this.consultar(
      'accion-mejora',
      `plan_mejoramiento_id:${planId},activo:true`,
      '_id,fecha_fin,hallazgo_id,estado_id',
    );
    const responsables = acciones.length
      ? await this.consultar(
          'responsable-accion',
          `accion_mejora_id__in:${acciones.map((a) => a._id).join('|')},activo:true`,
          'accion_mejora_id,dependencia_id,dependencia_lider',
        )
      : [];
    const tipo: TipoPlan = auditoriaId ? 'interna' : 'externa';
    const participacion: ContextoPlan['participacion'] =
      participacionPorDependencia(auditadas, responsables).map((p) =>
        tipo === 'externa'
          ? {
              ...p,
              hallazgos_asignados: hallazgos.filter((h) =>
                h.dependencia_id.includes(p.dependencia_id),
              ).length,
            }
          : p,
      );

    return {
      plan,
      tipo,
      auditoria,
      auditoriaId,
      auditadas,
      acciones,
      hallazgos,
      participacion,
      // Externas: responde cada dependencia asignada a algún hallazgo (lo sabe el registro de la auditoría)
      requeridas:
        tipo === 'externa'
          ? participacion
              .filter((p) => (p.hallazgos_asignados ?? 0) > 0)
              .map((p) => p.dependencia_id)
          : dependenciasRequeridas(participacion),
      documento: auditoriaId
        ? await this.documentoVigente(planId, auditoriaId)
        : null,
    };
  }

  /** Lo que impide generar el documento; con `incluirChecks` también las dependencias sin confirmar */
  private async motivosParaGenerar(
    ctx: ContextoPlan,
    incluirChecks: boolean,
    nombres?: Map<number, string>,
  ): Promise<string[]> {
    const motivos: string[] = [];
    const { plan } = ctx;
    if (!plan.fecha_apertura) motivos.push('El plan no tiene fecha de inicio.');
    if (!plan.fecha_fin) {
      motivos.push('Defina la fecha fin del plan.');
    } else if (plan.fecha_apertura) {
      const motivo = motivoFechaFinPlanFueraDeRango(
        plan.fecha_apertura,
        plan.fecha_fin,
      );
      if (motivo) motivos.push(`${motivo}.`);
    }
    const fueraDeRango = ctx.acciones.filter(
      (a) =>
        (plan.fecha_apertura &&
          motivoFechaFinFueraDeRango(plan.fecha_apertura, a.fecha_fin)) ||
        motivoAccionDespuesDelPlan(a.fecha_fin, plan.fecha_fin),
    );
    if (fueraDeRango.length) {
      motivos.push(
        `${fueraDeRango.length} acción(es) tienen la fecha límite fuera del rango del plan.`,
      );
    }
    if (!ctx.requeridas.length)
      motivos.push(
        ctx.tipo === 'externa'
          ? 'La auditoría externa no tiene hallazgos asignados a dependencias.'
          : 'Ninguna dependencia auditada lidera acciones del plan.',
      );
    if (ctx.tipo === 'externa') motivos.push(...this.motivosExterna(ctx));

    const auditores = await this.consultar(
      'plan-mejoramiento-auditor',
      `plan_mejoramiento_id:${plan._id},activo:true`,
      '_id',
    );
    if (!auditores.length) motivos.push('Asigne al menos un auditor al plan.');

    const remitidos = await this.motivoRemitidos(plan._id);
    if (remitidos) motivos.push(remitidos);

    if (incluirChecks) {
      const confirmadas = new Set(
        (plan.confirmaciones ?? []).map((c) => c.dependencia_id),
      );
      const faltantes = ctx.requeridas.filter((d) => !confirmadas.has(d));
      if (faltantes.length) {
        const mapa = nombres ?? (await this.nombresDependencias(faltantes));
        motivos.push(
          `Faltan por confirmar: ${faltantes.map((d) => mapa.get(d) ?? `Dependencia ${d}`).join(', ')}.`,
        );
      }
    }
    return motivos;
  }

  /**
   * #987: mientras un hallazgo remitido no tenga la formulación terminada (o su remisión siga sin responder) el plan
   * no se genera ni se envía al auditor. Usa el mismo estado que muestra el MF (`GET hallazgo-remision/formulacion`).
   */
  private async motivoRemitidos(planId: string): Promise<string | null> {
    const respuesta: any = await this.remision.getFormulacion(String(planId));
    const pendientes = (respuesta?.Data ?? []).filter(
      (r: any) => !r.formulacion_terminada,
    );
    if (!pendientes.length) return null;
    const lista = pendientes
      .slice(0, 10)
      .map((r: any) => r.no_hallazgo ?? r.hallazgo_id)
      .join(', ');
    const resto = pendientes.length > 10 ? ` y ${pendientes.length - 10} más` : '';
    return `Hay ${pendientes.length} hallazgo(s) remitido(s) sin formulación terminada (${lista}${resto}).`;
  }

  /**
   * Reglas de envío de las auditorías externas (antes se validaban solo en el MF): todos los hallazgos con
   * al menos una acción, y todas las acciones pendientes de dictamen o conformes.
   */
  private motivosExterna(ctx: ContextoPlan): string[] {
    const motivos: string[] = [];
    const conAcciones = new Set(
      ctx.acciones.map((a) => this.idDe(a.hallazgo_id)),
    );
    const sinAcciones = ctx.hallazgos.filter((h) => !conAcciones.has(h._id));
    if (sinAcciones.length) {
      motivos.push(`${sinAcciones.length} hallazgo(s) no tienen acciones.`);
    }
    const permitidos = [
      ACCION_MEJORA_ESTADO.PENDIENTE_REVISION,
      ACCION_MEJORA_ESTADO.APROBADA,
    ];
    const noConformes = ctx.acciones.filter(
      (a) =>
        !permitidos.includes(
          a.estado_id ?? ACCION_MEJORA_ESTADO.PENDIENTE_REVISION,
        ),
    );
    if (noConformes.length) {
      motivos.push(
        `${noConformes.length} acción(es) no conformes: corríjalas antes de enviar.`,
      );
    }
    return motivos;
  }

  private validarDocumentoParaFirmar(
    documento: any,
    dependenciaId: number,
    fechaGeneracion?: string,
  ) {
    if (!documento)
      throw new ConflictException('No hay documento vigente para firmar');
    const metadatos = documento.metadatos ?? {};
    if (!(metadatos.dependencias_firmantes ?? []).includes(dependenciaId)) {
      throw new ForbiddenException(
        'La dependencia no está entre las que firman este plan',
      );
    }
    if (
      (metadatos.firmas ?? []).some((f) => f?.dependencia_id === dependenciaId)
    ) {
      throw new ConflictException({
        statusCode: 409,
        message: 'La dependencia ya firmó el plan',
        detalle: { motivo: 'ya_firmo' },
      });
    }
    if (fechaGeneracion && fechaGeneracion !== metadatos.fecha_generacion) {
      throw new ConflictException({
        statusCode: 409,
        message: 'El plan cambió. Revise el documento actual antes de firmar.',
        detalle: { motivo: 'documento_cambio' },
      });
    }
  }

  /**
   * Si la última firma se guardó pero el plan no pasó al auditor, lo completa. Exige el turno libre para no
   * adelantarse a quien está guardando. Devuelve true si cambió el estado.
   */
  private async completarEnvioPendiente(ctx: ContextoPlan): Promise<boolean> {
    if (ctx.plan.estado_id !== EN_FIRMA || !ctx.documento) return false;
    const metadatos = ctx.documento.metadatos ?? {};
    const firmantes: number[] = metadatos.dependencias_firmantes ?? [];
    const firmas: FirmaGuardada[] = metadatos.firmas ?? [];
    if (!firmantes.length || firmantesPendientes(firmantes, firmas).length)
      return false;
    const ultima = firmas[firmas.length - 1];
    return llamarCrud(
      () =>
        this.crud.put('plan-mejoramiento/transiciones', String(ctx.plan._id), {
          estados_origen: [EN_FIRMA],
          estado_destino: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
          exigir_bloqueo_libre: true,
          historial: {
            usuario_id: ultima?.usuario_id ?? 0,
            usuario_rol: FIRMA.ROL_FIRMA,
            observacion:
              'Firmado por todas las dependencias y enviado a revisión del auditor',
          },
        }),
      'enviar el plan al auditor',
    )
      .then(() => true)
      .catch(() => false);
  }

  /**
   * Un documento vigente con el plan de nuevo en formulación es de antes de una reapertura o devolución cuyo
   * retiro falló: se retira. Nunca con el turno tomado, porque durante la generación el PDF nuevo se guarda
   * un momento antes de que el plan pase a firma.
   */
  private async retirarDocumentoObsoleto(ctx: ContextoPlan) {
    if (!ctx.documento || !ESTADOS_FORMULACION.includes(ctx.plan.estado_id))
      return;
    if (await this.turnoVigente(String(ctx.plan._id))) return;
    await this.retirarDocumento(ctx.documento);
    ctx.documento = null;
  }

  /** Estados en los que el plan conserva el PDF firmado por todas las dependencias */
  private estadoConDocumentoFirmado(estadoId: number): boolean {
    return [
      ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
      ESTADO.APROBADO_PLAN_MEJORAMIENTO,
      ESTADO.FIN_PLAN_MEJORAMIENTO,
    ].includes(estadoId);
  }

  // ─── Documento ───────────────────────────────────────────────────────────────

  /** El documento del plan: uno solo por plan, identificado en sus metadatos */
  private async documentoVigente(
    planId: string,
    auditoriaId: string,
  ): Promise<any | null> {
    const documentos = await this.consultar(
      'documento',
      `referencia_id:${auditoriaId},tipo_id:${DOCUMENTO.TIPO_ID},activo:true,metadatos.plan_mejoramiento_id:${planId}`,
    );
    return documentos[0] ?? null;
  }

  /**
   * Reemplaza el PDF en el mismo registro (sin versiones) y retira otros PDF activos del plan en la auditoría,
   * como los que se guardaban antes desde la vista previa, para que Sísifo solo muestre el vigente.
   */
  private async guardarDocumentoVigente(
    ctx: ContextoPlan,
    referencia: { Id: number; Enlace: string },
    fechaGeneracion: string,
  ) {
    const planId = String(ctx.plan._id);
    const existentes = await this.consultar(
      'documento',
      `referencia_id:${ctx.auditoriaId},tipo_id:${DOCUMENTO.TIPO_ID}`,
    );
    const propio = existentes.find(
      (d) => this.idDe(d.metadatos?.plan_mejoramiento_id) === planId,
    );
    const datos = {
      referencia_id: ctx.auditoriaId,
      referencia_tipo: FIRMA.REFERENCIA_TIPO_DOCUMENTO,
      nuxeo_id: referencia.Id,
      nuxeo_enlace: referencia.Enlace,
      tipo_id: DOCUMENTO.TIPO_ID,
      activo: true,
      metadatos: {
        plan_mejoramiento_id: planId,
        auditoria_id: ctx.auditoriaId,
        fecha_generacion: fechaGeneracion,
        dependencias_firmantes: ctx.requeridas,
        firmas: [],
        firmado: false,
      },
    };
    const guardado: any = await llamarCrud(
      () =>
        propio
          ? this.crud.put('documento', String(propio._id), datos)
          : this.crud.post('documento', datos),
      'guardar el documento del plan',
    );
    for (const otro of existentes.filter(
      (d) => d.activo && d._id !== propio?._id,
    )) {
      await this.retirarDocumento(otro);
    }
    return guardado?.Data;
  }

  private async retirarDocumento(documento: any) {
    if (!documento?._id) return;
    try {
      await this.crud.put('documento', String(documento._id), {
        activo: false,
      });
    } catch (error: any) {
      // El resumen lo vuelve a intentar mientras el plan esté en formulación
      this.logger.error(
        `No se pudo retirar el documento ${documento._id}: ${error?.message}`,
      );
    }
  }

  private async renderizar(auditoriaId: string): Promise<string> {
    const respuesta: any = await this.plantilla
      .get(auditoriaId)
      .catch((error) => {
        this.logger.error(
          `No se pudo generar el PDF del plan de la auditoría ${auditoriaId}: ${error?.message}`,
        );
        throw new BadGatewayException(
          'No se pudo generar el documento del plan',
        );
      });
    const pdf = respuesta?.Data;
    if (typeof pdf !== 'string' || !pdf)
      throw new BadGatewayException('No se pudo generar el documento del plan');
    return pdf;
  }

  // ─── Usuarios y pertenencia ──────────────────────────────────────────────────

  /** Jefe o asistente vinculado a la dependencia, o ejecutor asignado al plan por esa dependencia */
  private async verificarPertenencia(
    planId: string,
    dependenciaId: number,
    usuarioId: number,
    rol: string,
    rolesPermitidos: string[],
  ) {
    if (!rolesPermitidos.includes(rol)) {
      throw new ForbiddenException(
        'Su rol no puede confirmar las acciones de la dependencia',
      );
    }
    const pertenece =
      rol === ROL_EJECUTOR
        ? await this.ejecutorAsignado(planId, dependenciaId, usuarioId)
        : (
            await this.terceros.getDependenciasByPersona(
              usuarioId,
              CARGO_POR_ROL[rol],
            )
          )
            .map(Number)
            .includes(dependenciaId);
    if (!pertenece) {
      throw new ForbiddenException(
        'El usuario no pertenece a la dependencia que confirma',
      );
    }
  }

  private async verificarJefe(dependenciaId: number, usuarioId: number) {
    const dependencias = await this.terceros.getDependenciasByPersona(
      usuarioId,
      CARGO.JEFE_DEPENDENCIA_ID,
    );
    if (!(dependencias ?? []).map(Number).includes(dependenciaId)) {
      throw new ForbiddenException(
        'Solo el jefe de la dependencia puede firmar o reabrir el plan',
      );
    }
  }

  private async ejecutorAsignado(
    planId: string,
    dependenciaId: number,
    usuarioId: number,
  ): Promise<boolean> {
    const asignaciones = await this.consultar(
      'ejecutor-dependencia',
      `usuario_id:${usuarioId},dependencia_id:${dependenciaId},actual:true,activo:true`,
      '_id',
    );
    if (!asignaciones.length) return false;
    const puente = await this.consultar(
      'ejecutor-plan',
      `ejecutor_dependencia_id__in:${asignaciones.map((a) => a._id).join('|')},plan_mejoramiento_id:${planId},actual:true,activo:true`,
      '_id',
    );
    return puente.length > 0;
  }

  /** Dependencias que pierden el check si cambia la acción: sus líderes y, en externas, las del hallazgo */
  private async dependenciasDeAccion(
    planId: string,
    accionId: string,
  ): Promise<number[]> {
    const lideres = await this.lideresDeAccion(accionId);
    const plan = await this.leerPlan(planId);
    if (!this.idDe(plan.auditoria_externa_id)) return lideres;
    const accion = await this.leerAccionDelPlan(planId, accionId);
    const delHallazgo = await dependenciasDeHallazgoExterno(
      this.crud,
      plan,
      accion.hallazgo_id,
    );
    return [...new Set([...delHallazgo, ...lideres])];
  }

  private async leerAccionDelPlan(planId: string, accionId: string) {
    if (!OBJECT_ID.test(accionId))
      throw new BadRequestException('accion_mejora_id no es válido');
    const accion = (await this.crud.traerDataCrud('accion-mejora', accionId))
      ?.Data;
    if (!accion || this.idDe(accion.plan_mejoramiento_id) !== planId) {
      throw new NotFoundException('La acción no pertenece al plan');
    }
    return accion;
  }

  private async lideresDeAccion(accionId: string): Promise<number[]> {
    if (!OBJECT_ID.test(accionId))
      throw new BadRequestException('accion_mejora_id no es válido');
    const responsables = await this.consultar(
      'responsable-accion',
      `accion_mejora_id:${accionId},activo:true`,
      'dependencia_id,dependencia_lider',
    );
    return responsables
      .filter((r) => r.dependencia_lider)
      .map((r) => Number(r.dependencia_id));
  }

  // ─── Turno ───────────────────────────────────────────────────────────────────

  private async turnoVigente(planId: string): Promise<any | null> {
    return (
      (
        await this.crud.traerDataCrud(
          `plan-mejoramiento/bloqueos/${planId}`,
          null,
        )
      )?.Data ?? null
    );
  }

  private async liberar(planId: string, token: string): Promise<boolean> {
    try {
      const respuesta: any = await this.crud.put(
        'plan-mejoramiento/bloqueos-liberacion',
        planId,
        { token },
      );
      return !!respuesta?.Data?.liberado;
    } catch (error: any) {
      // Si no se libera, vence solo en minutos
      this.logger.warn(
        `No se pudo liberar el turno del plan ${planId}: ${error?.message}`,
      );
      return false;
    }
  }

  // ─── Traducción de conflictos ────────────────────────────────────────────────

  /** Turno ocupado → «Está firmando la Dependencia A» */
  private async traducirConflictoTurno(
    error: any,
    mensajeTurno?: string,
  ): Promise<never> {
    const detalle = detalleConflicto(error);
    if (detalle?.motivo === 'turno' && detalle.turno) {
      const nombre = (
        await this.nombresDependencias([detalle.turno.dependencia_id])
      ).get(detalle.turno.dependencia_id);
      const quien = nombre ?? `la dependencia ${detalle.turno.dependencia_id}`;
      const acciones: Record<string, string> = {
        GENERAR: 'Se está generando el documento',
        ENVIAR: 'Se está enviando el plan al auditor',
      };
      const accion =
        acciones[detalle.turno.operacion] ?? `Está firmando ${quien}`;
      throw new ConflictException({
        statusCode: 409,
        message: mensajeTurno ?? `${accion}. Intente de nuevo en unos minutos.`,
        detalle,
      });
    }
    if (detalle?.motivo === 'confirmaciones') {
      const nombres = await this.nombresDependencias(detalle.faltantes ?? []);
      throw new ConflictException({
        statusCode: 409,
        message: `Faltan por confirmar: ${(detalle.faltantes ?? []).map((d) => nombres.get(d) ?? `Dependencia ${d}`).join(', ')}`,
        detalle,
      });
    }
    if (detalle?.motivo === 'estado') {
      throw new ConflictException({
        statusCode: 409,
        message: 'El plan cambió de estado. Actualice la página.',
        detalle,
      });
    }
    throw error;
  }

  private traducirConflictoEdicion(error: any): never {
    const detalle = detalleConflicto(error);
    if (detalle?.motivo === 'estado') {
      throw new ConflictException({
        statusCode: 409,
        message: 'El plan ya no está en formulación',
        detalle,
      });
    }
    if (detalle?.motivo === 'turno') {
      throw new ConflictException({
        statusCode: 409,
        message: mensajeTurnoOcupado(detalle),
        detalle,
      });
    }
    throw error;
  }

  private traducirConflictoFirma(error: any) {
    const motivo = detalleConflicto(error)?.motivo;
    const mensajes: Record<string, string> = {
      documento_cambio:
        'Otra dependencia firmó mientras usted firmaba. Vuelva a firmar el documento actual.',
      no_vigente:
        'El documento ya no está vigente: el plan fue reabierto o devuelto.',
      ya_firmo: 'La dependencia ya firmó el plan.',
    };
    return motivo && mensajes[motivo]
      ? new ConflictException({
          statusCode: 409,
          message: mensajes[motivo],
          detalle: { motivo },
        })
      : error;
  }

  // ─── Utilidades ──────────────────────────────────────────────────────────────

  private async leerPlan(planId: string) {
    const plan = (await this.crud.traerDataCrud('plan-mejoramiento', planId))
      ?.Data;
    if (!plan)
      throw new NotFoundException(
        `No se encontró el plan de mejoramiento ${planId}`,
      );
    return plan;
  }

  private async consultar(
    endpoint: string,
    query: string,
    fields?: string,
  ): Promise<any[]> {
    const respuesta = await this.crud.traerDataCrud(endpoint, null, {
      query,
      limit: 0,
      ...(fields && { fields }),
    });
    return Array.isArray(respuesta?.Data) ? respuesta.Data : [];
  }

  private async nombresDependencias(
    ids: number[],
  ): Promise<Map<number, string>> {
    const unicos = [...new Set(ids.map(Number).filter(Number.isInteger))];
    const nombres = await Promise.all(
      unicos.map((id) =>
        this.oikos
          .traerData('dependencia', id, null)
          .then((d) => d?.Nombre ?? null)
          .catch(() => null),
      ),
    );
    return new Map(
      unicos.map((id, i) => [id, nombres[i]]).filter(([, n]) => n) as [
        number,
        string,
      ][],
    );
  }

  private datosUsuario(body: any) {
    return {
      dependenciaId: this.entero(body?.dependencia_id, 'dependencia_id'),
      usuarioId: this.entero(body?.usuario_id, 'usuario_id'),
      rol: this.texto(body?.usuario_rol, 'usuario_rol'),
    };
  }

  private validarPlanId(planId: string) {
    if (!OBJECT_ID.test(planId ?? ''))
      throw new BadRequestException(
        'El id del plan de mejoramiento no es válido',
      );
  }

  private enteros(valores: any): number[] {
    return [valores ?? []].flat().map(Number).filter(Number.isInteger);
  }

  private idDe(valor: any): string {
    return valor == null ? '' : String(valor?._id ?? valor);
  }

  private entero(valor: any, campo: string): number {
    const numero = Number(valor);
    if (
      valor === null ||
      valor === undefined ||
      valor === '' ||
      !Number.isInteger(numero) ||
      numero <= 0
    ) {
      throw new BadRequestException(`${campo} debe ser un entero positivo`);
    }
    return numero;
  }

  private texto(valor: any, campo: string): string {
    if (typeof valor !== 'string' || !valor.trim())
      throw new BadRequestException(`${campo} es obligatorio`);
    return valor;
  }

  private observacion(valor: any): string {
    const texto = typeof valor === 'string' ? valor.trim() : '';
    if (!texto) throw new BadRequestException('La observación es obligatoria');
    if (texto.length > FIRMA.LONGITUD_MAXIMA_OBSERVACION) {
      throw new BadRequestException(
        `La observación supera ${FIRMA.LONGITUD_MAXIMA_OBSERVACION} caracteres`,
      );
    }
    return texto;
  }
}
