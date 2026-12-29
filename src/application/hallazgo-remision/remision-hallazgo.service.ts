import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { environment } from 'src/config/configuration';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { RemitirHallazgoDto } from './dto/remitir-hallazgo.dto';
import { FormulacionRemitidaDto } from './dto/formulacion-remitida.dto';
import { RespuestaRemisionDto } from './dto/respuesta-remision.dto';

const { CARGO, ETIQUETAS_ROL, PLAN_MEJORAMIENTO_ESTADO } = environment;

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const LONGITUD_MAXIMA_OBSERVACION = 1000;

/** Estados del plan en los que las dependencias formulan (y por tanto remiten). */
const ESTADOS_PLAN_EDITABLE: number[] = [
  PLAN_MEJORAMIENTO_ESTADO.CREANDO_PLAN_MEJORAMIENTO,
  PLAN_MEJORAMIENTO_ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
];

/** Roles que remiten, con el cargo de su vinculación en Terceros. El Ejecutor no remite (#987, decisión 10). */
const CARGO_POR_ROL: Record<string, number> = {
  JEFE_DEPENDENCIA: CARGO.JEFE_DEPENDENCIA_ID,
  ASISTENTE_DEPENDENCIA: CARGO.ASISTENTE_DEPENDENCIA_ID,
};

/** Hallazgo con lo que se necesita para validar una remisión. */
export interface ContextoHallazgo {
  hallazgo: any;
  plan: any;
  /** auditoria_padre.dependencia_id */
  dependenciasAuditoria: number[];
  /** dependencia_responsable_id o, si está vacío, las de la auditoría */
  responsables: number[];
  remitido: boolean;
}

export interface Usuario {
  usuarioId: number;
  rol: string;
  cargoId: number;
}

/**
 * Remisión de hallazgos con visibilidad (#987): el hallazgo pasa a la dependencia
 * destino (hallazgo.dependencia_responsable_id) y hallazgo_remision guarda el histórico.
 */
@Injectable()
export class RemisionHallazgoService {
  private readonly logger = new Logger(RemisionHallazgoService.name);

  constructor(
    private readonly auditoriaCrudService: AuditoriaCrudService,
    private readonly tercerosHelper: TercerosHelperService,
  ) {}

  async remitir(dto: RemitirHallazgoDto) {
    const hallazgoId = this.validarObjectId(dto?.hallazgo_id, 'hallazgo_id');
    const destino = this.validarDestino(dto?.dependencia_destino_id);
    const observacion = this.validarObservacion(dto?.observacion);
    const usuario = this.validarUsuario(dto?.usuario_id, dto?.usuario_rol);

    const contexto = await this.contexto(hallazgoId);
    this.validarPlanEditable(contexto.plan);

    const [dependenciasPersona, tieneAcciones, vigente] = await Promise.all([
      this.tercerosHelper.getDependenciasByPersona(
        usuario.usuarioId,
        usuario.cargoId,
      ),
      this.tieneAcciones(hallazgoId, String(contexto.plan._id)),
      contexto.remitido
        ? this.ultimaRemision(hallazgoId)
        : Promise.resolve(null),
    ]);

    const origen = this.dependenciaDeLaPersona(
      dependenciasPersona,
      contexto.responsables,
    );
    if (origen === null) {
      throw new ForbiddenException(
        'Solo una dependencia responsable del hallazgo puede remitirlo',
      );
    }
    if (vigente && this.estaPendiente(vigente)) {
      throw new ConflictException(
        'Acepte o rechace la remisión antes de volver a remitir el hallazgo',
      );
    }
    if (contexto.responsables.includes(destino)) {
      throw new BadRequestException(
        'La dependencia destino ya es responsable del hallazgo',
      );
    }
    if (tieneAcciones) {
      throw new ConflictException(
        'El hallazgo tiene acciones de mejora: elimínelas antes de remitirlo',
      );
    }

    // 1. Histórico de la remisión (fácil de anular con un borrado lógico)
    const remision = await this.registrarRemision({
      hallazgo_id: hallazgoId,
      dependencia_origen_id: origen,
      dependencia_destino_id: [destino],
      usuario_id: usuario.usuarioId,
      usuario_rol: usuario.rol,
      observacion,
      estado: 'pendiente',
      activo: true,
    });

    // 2. El hallazgo pasa a la dependencia destino y empieza en formulación
    let hallazgo: any;
    try {
      const respuesta = await this.auditoriaCrudService.put(
        'hallazgo',
        hallazgoId,
        {
          dependencia_responsable_id: [destino],
          fecha_formulacion_terminada: null,
          formulacion_terminada_por: null,
          formulacion_terminada_por_rol: null,
        },
      );
      hallazgo = respuesta?.Data;
    } catch (error) {
      await this.anularRemision(String(remision._id), hallazgoId);
      this.logger.error(
        `No se actualizó el hallazgo ${hallazgoId} al remitir: ${error?.message}`,
      );
      throw new HttpException(
        'No se remitió el hallazgo: falló la actualización del hallazgo; la remisión se anuló',
        HttpStatus.BAD_GATEWAY,
      );
    }

    return {
      Success: true,
      Status: HttpStatus.CREATED,
      Message: 'Registro Exitoso',
      Data: {
        remision,
        hallazgo: {
          _id: hallazgoId,
          dependencia_responsable_id: hallazgo?.dependencia_responsable_id ?? [
            destino,
          ],
        },
      },
    };
  }

  /**
   * Marca (terminada=true) o reabre (false) la formulación de un hallazgo remitido.
   * La hace la dependencia responsable actual. Idempotente: si el estado efectivo ya
   * es el pedido, no escribe. Al marcar devuelve la dependencia de origen para NOT-019.
   */
  async actualizarFormulacion(hallazgoId: any, dto: FormulacionRemitidaDto) {
    const id = this.validarObjectId(hallazgoId, 'hallazgo_id');
    if (typeof dto?.terminada !== 'boolean') {
      throw new BadRequestException('terminada debe ser true o false');
    }
    const terminada = dto.terminada;
    const usuario = this.validarUsuario(dto?.usuario_id, dto?.usuario_rol);

    const contexto = await this.contexto(id);
    if (!contexto.remitido) {
      throw new ConflictException('El hallazgo no está remitido');
    }
    this.validarPlanEditable(contexto.plan);
    const planId = String(contexto.plan._id);

    const [dependenciasPersona, rechazo, tieneAcciones, vigente] =
      await Promise.all([
        this.tercerosHelper.getDependenciasByPersona(
          usuario.usuarioId,
          usuario.cargoId,
        ),
        this.ultimoRechazo(planId),
        terminada ? this.tieneAcciones(id, planId) : Promise.resolve(false),
        terminada ? this.ultimaRemision(id) : Promise.resolve(null),
      ]);

    if (
      this.dependenciaDeLaPersona(
        dependenciasPersona,
        contexto.responsables,
      ) === null
    ) {
      throw new ForbiddenException(
        'Solo la dependencia responsable del hallazgo remitido puede marcar o reabrir su formulación',
      );
    }

    if (terminada && vigente && this.estaPendiente(vigente)) {
      throw new ConflictException(
        'Acepte la remisión antes de marcar la formulación',
      );
    }

    const hallazgo = contexto.hallazgo;
    if (this.terminadaEfectiva(hallazgo, rechazo) === terminada) {
      return this.respuestaFormulacion(id, terminada, hallazgo, false);
    }
    if (terminada && !tieneAcciones) {
      throw new ConflictException(
        'Formule al menos una acción antes de marcar la formulación como terminada',
      );
    }

    const cambios = terminada
      ? {
          fecha_formulacion_terminada: new Date(),
          formulacion_terminada_por: usuario.usuarioId,
          formulacion_terminada_por_rol: usuario.rol,
        }
      : {
          fecha_formulacion_terminada: null,
          formulacion_terminada_por: null,
          formulacion_terminada_por_rol: null,
        };
    try {
      await this.auditoriaCrudService.put('hallazgo', id, cambios);
    } catch (error) {
      this.logger.error(
        `No se actualizó la formulación del hallazgo ${id}: ${error?.message}`,
      );
      throw new HttpException(
        'No se pudo actualizar la formulación del hallazgo en el servicio CRUD',
        HttpStatus.BAD_GATEWAY,
      );
    }

    return this.respuestaFormulacion(
      id,
      terminada,
      { ...hallazgo, ...cambios },
      terminada && !this.esDeLaAuditoria(contexto),
    );
  }

  /**
   * La dependencia destino acepta o rechaza la última remisión del hallazgo (#987, decisiones 22–24).
   * Aceptar solo cambia el estado de la remisión. Rechazar exige motivo y devuelve el hallazgo a
   * quien lo remitió: a la auditoría (responsables vacíos) si el origen es una de sus dependencias,
   * o al origen si no (cadena A → D → E rechazada por E vuelve a D).
   */
  async responder(hallazgoId: any, dto: RespuestaRemisionDto) {
    const id = this.validarObjectId(hallazgoId, 'hallazgo_id');
    if (typeof dto?.aceptada !== 'boolean') {
      throw new BadRequestException('aceptada debe ser true o false');
    }
    const aceptada = dto.aceptada;
    const observacion = aceptada
      ? this.validarObservacionOpcional(dto?.observacion)
      : this.validarObservacion(dto?.observacion, 'El motivo del rechazo');
    const usuario = this.validarUsuario(dto?.usuario_id, dto?.usuario_rol);

    const contexto = await this.contexto(id);
    if (!contexto.remitido) {
      throw new ConflictException('El hallazgo no está remitido');
    }
    this.validarPlanEditable(contexto.plan);

    const [dependenciasPersona, remision] = await Promise.all([
      this.tercerosHelper.getDependenciasByPersona(
        usuario.usuarioId,
        usuario.cargoId,
      ),
      this.ultimaRemision(id),
    ]);
    if (!remision || !this.estaPendiente(remision)) {
      throw new ConflictException(
        'La remisión de este hallazgo ya fue respondida',
      );
    }
    if (
      this.dependenciaDeLaPersona(
        dependenciasPersona,
        contexto.responsables,
      ) === null
    ) {
      throw new ForbiddenException(
        'Solo la dependencia a la que se remitió el hallazgo puede aceptar o rechazar la remisión',
      );
    }

    const remisionId = String(remision._id);
    const origen = Number(remision.dependencia_origen_id);

    // 1. Respuesta en la remisión (fácil de revertir a «pendiente»)
    try {
      await this.auditoriaCrudService.put('hallazgo-remision', remisionId, {
        estado: aceptada ? 'aceptada' : 'rechazada',
        respuesta_observacion: observacion,
        respondida_por: usuario.usuarioId,
        respondida_por_rol: usuario.rol,
        fecha_respuesta: new Date(),
      });
    } catch (error) {
      this.logger.error(
        `No se registró la respuesta de la remisión ${remisionId}: ${error?.message}`,
      );
      throw new HttpException(
        'No se pudo registrar la respuesta de la remisión en el servicio CRUD',
        HttpStatus.BAD_GATEWAY,
      );
    }

    // 2. Al rechazar, el hallazgo vuelve a quien lo remitió
    let responsables = contexto.responsables;
    if (!aceptada) {
      responsables = contexto.dependenciasAuditoria.includes(origen)
        ? []
        : [origen];
      try {
        await this.auditoriaCrudService.put('hallazgo', id, {
          dependencia_responsable_id: responsables,
          fecha_formulacion_terminada: null,
          formulacion_terminada_por: null,
          formulacion_terminada_por_rol: null,
        });
      } catch (error) {
        await this.reabrirRemision(remisionId, id);
        this.logger.error(
          `No se devolvió el hallazgo ${id} al rechazar la remisión: ${error?.message}`,
        );
        throw new HttpException(
          'No se rechazó la remisión: falló la actualización del hallazgo; la remisión sigue pendiente',
          HttpStatus.BAD_GATEWAY,
        );
      }
    }

    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: 'Actualizacion Exitosa',
      Data: {
        hallazgo_id: id,
        remision_id: remisionId,
        estado: aceptada ? 'aceptada' : 'rechazada',
        dependencia_responsable_id: responsables,
        dependencia_origen_id: origen,
        // NOT-020 a la dependencia que remitió, solo al rechazar (#987, decisión 24)
        notificar: !aceptada,
      },
    };
  }

  /** Última remisión activa del hallazgo (la vigente), o null. */
  async ultimaRemision(hallazgoId: string): Promise<any | null> {
    const respuesta = await this.auditoriaCrudService.traerDataCrud(
      'hallazgo-remision',
      null,
      {
        query: `hallazgo_id:${hallazgoId},activo:true`,
        sortby: 'fecha_creacion',
        order: 'desc',
        limit: 1,
      },
    );
    return Array.isArray(respuesta?.Data) ? (respuesta.Data[0] ?? null) : null;
  }

  /** Sin estado o «pendiente»: la dependencia destino aún no responde (#987, decisión 26). */
  estaPendiente(remision: any): boolean {
    return !remision?.estado || remision.estado === 'pendiente';
  }

  /**
   * Estado de formulación de los hallazgos remitidos de un plan. «Terminada» solo si
   * se marcó después del último rechazo del plan (decisión 14 de #987).
   */
  async getFormulacion(planId: any) {
    const id = this.validarObjectId(planId, 'plan_mejoramiento_id');

    const [respuestaPlan, rechazo] = await Promise.all([
      this.auditoriaCrudService.traerDataCrud('plan-mejoramiento', null, {
        query: `_id:${id},activo:true`,
        limit: 1,
      }),
      this.ultimoRechazo(id),
    ]);
    const plan = Array.isArray(respuestaPlan?.Data)
      ? respuestaPlan.Data[0]
      : null;
    if (!plan) {
      throw new NotFoundException(
        `No se encontró plan de mejoramiento con id ${id}`,
      );
    }

    // Los planes de auditorías externas no tienen auditoría interna: sus hallazgos no se remiten
    const auditoriaId = this.idDeRef(plan.auditoria_id);
    if (!auditoriaId) {
      return this.respuestaLista([]);
    }

    // Los hallazgos rechazados en el preinforme no llegan al plan
    const respuestaHallazgos = await this.auditoriaCrudService.traerDataCrud(
      'hallazgo',
      null,
      {
        query: `auditoria_id:${auditoriaId},activo:true,rechazado__not:true`,
        fields:
          '_id,no_hallazgo,dependencia_responsable_id,fecha_formulacion_terminada,formulacion_terminada_por',
        limit: 0,
      },
    );
    const remitidos = (respuestaHallazgos?.Data ?? []).filter(
      (h: any) => this.numeros(h.dependencia_responsable_id).length > 0,
    );
    if (remitidos.length === 0) {
      return this.respuestaLista([]);
    }

    const ids = remitidos.map((h: any) => String(h._id)).join('|');
    const [respuestaAcciones, respuestaRemisiones] = await Promise.all([
      this.auditoriaCrudService.traerDataCrud('accion-mejora', null, {
        query: `plan_mejoramiento_id:${id},hallazgo_id__in:${ids},activo:true`,
        fields: 'hallazgo_id',
        limit: 0,
      }),
      this.auditoriaCrudService.traerDataCrud('hallazgo-remision', null, {
        query: `hallazgo_id__in:${ids},activo:true`,
        fields: 'hallazgo_id,dependencia_origen_id,estado,fecha_creacion',
        sortby: 'fecha_creacion',
        order: 'desc',
        limit: 0,
      }),
    ]);

    const acciones = new Map<string, number>();
    for (const accion of respuestaAcciones?.Data ?? []) {
      const hallazgoId = this.idDeRef(accion.hallazgo_id);
      acciones.set(hallazgoId, (acciones.get(hallazgoId) ?? 0) + 1);
    }
    // Ordenadas de la más reciente a la más antigua: la primera por hallazgo es la vigente
    const vigentes = new Map<string, { origen: number; estado: string }>();
    for (const remision of respuestaRemisiones?.Data ?? []) {
      const hallazgoId = this.idDeRef(remision.hallazgo_id);
      if (!vigentes.has(hallazgoId)) {
        vigentes.set(hallazgoId, {
          origen: Number(remision.dependencia_origen_id),
          estado: this.estaPendiente(remision) ? 'pendiente' : remision.estado,
        });
      }
    }

    return this.respuestaLista(
      remitidos.map((h: any) => {
        const hallazgoId = String(h._id);
        const vigente = vigentes.get(hallazgoId);
        // Una remisión sin responder nunca cuenta como formulación terminada (decisión 26)
        const terminada =
          vigente?.estado !== 'pendiente' && this.terminadaEfectiva(h, rechazo);
        return {
          hallazgo_id: hallazgoId,
          no_hallazgo: h.no_hallazgo ?? null,
          dependencia_responsable_id: this.numeros(
            h.dependencia_responsable_id,
          ),
          dependencia_origen_id: vigente?.origen ?? null,
          estado_remision: vigente?.estado ?? null,
          acciones: acciones.get(hallazgoId) ?? 0,
          formulacion_terminada: terminada,
          fecha_formulacion_terminada: terminada
            ? h.fecha_formulacion_terminada
            : null,
          formulacion_terminada_por: terminada
            ? (h.formulacion_terminada_por ?? null)
            : null,
        };
      }),
    );
  }

  /** Fecha del último estado RECHAZADO del plan (la pone el CRUD al crearlo), o null. */
  async ultimoRechazo(planId: string): Promise<Date | null> {
    const respuesta = await this.auditoriaCrudService.traerDataCrud(
      'plan-mejoramiento-estado',
      null,
      {
        query: `plan_mejoramiento_id:${planId},estado_id:${PLAN_MEJORAMIENTO_ESTADO.RECHAZADO_PLAN_MEJORAMIENTO},activo:true`,
        fields: 'fecha_ejecucion_estado',
        sortby: 'fecha_ejecucion_estado',
        order: 'desc',
        limit: 1,
      },
    );
    const fecha = Array.isArray(respuesta?.Data)
      ? respuesta.Data[0]?.fecha_ejecucion_estado
      : null;
    return fecha ? new Date(fecha) : null;
  }

  /** Marcada y, si el plan se rechazó, marcada después del último rechazo. */
  terminadaEfectiva(hallazgo: any, rechazo: Date | null): boolean {
    const fecha = hallazgo?.fecha_formulacion_terminada;
    if (!fecha) return false;
    return rechazo === null || new Date(fecha).getTime() > rechazo.getTime();
  }

  /**
   * El hallazgo volvió a una dependencia de la auditoría (p. ej. A → D → A): quien termina
   * es la misma que envía el plan, así que no hay a quién avisar con NOT-019.
   */
  private esDeLaAuditoria(contexto: ContextoHallazgo): boolean {
    const auditoria = new Set(contexto.dependenciasAuditoria);
    return contexto.responsables.some((d) => auditoria.has(d));
  }

  private respuestaFormulacion(
    hallazgoId: string,
    terminada: boolean,
    hallazgo: any,
    notificar: boolean,
  ) {
    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: 'Actualizacion Exitosa',
      Data: {
        hallazgo_id: hallazgoId,
        formulacion_terminada: terminada,
        fecha_formulacion_terminada: terminada
          ? hallazgo.fecha_formulacion_terminada
          : null,
        formulacion_terminada_por: terminada
          ? (hallazgo.formulacion_terminada_por ?? null)
          : null,
        // NOT-019 a las dependencias de la auditoría, que son las que envían el plan (#987, decisión 16)
        notificar,
      },
    };
  }

  private respuestaLista(data: any[]) {
    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: 'Peticion Exitosa',
      Data: data,
    };
  }

  /**
   * Hallazgo, plan de su auditoría y dependencias responsables, leídos en paralelo
   * cuando no dependen entre sí.
   */
  async contexto(hallazgoId: string): Promise<ContextoHallazgo> {
    const respuestaHallazgo = await this.auditoriaCrudService.traerDataCrud(
      'hallazgo',
      null,
      { query: `_id:${hallazgoId},activo:true`, limit: 1 },
    );
    const hallazgo = Array.isArray(respuestaHallazgo?.Data)
      ? respuestaHallazgo.Data[0]
      : null;
    if (!hallazgo) {
      throw new NotFoundException(
        `No se encontró el hallazgo con id ${hallazgoId}`,
      );
    }

    const auditoriaId = this.idDeRef(hallazgo.auditoria_id);
    const [respuestaAuditoria, respuestaPlan] = await Promise.all([
      this.auditoriaCrudService.traerDataCrud('auditoria', null, {
        query: `_id:${auditoriaId},activo:true`,
        populate: 'true',
        limit: 1,
      }),
      this.auditoriaCrudService.traerDataCrud('plan-mejoramiento', null, {
        query: `auditoria_id:${auditoriaId},activo:true`,
        limit: 1,
      }),
    ]);

    const auditoria = Array.isArray(respuestaAuditoria?.Data)
      ? respuestaAuditoria.Data[0]
      : null;
    const plan = Array.isArray(respuestaPlan?.Data)
      ? respuestaPlan.Data[0]
      : null;
    if (!plan) {
      throw new ConflictException(
        'La auditoría del hallazgo no tiene un plan de mejoramiento activo',
      );
    }

    const dependenciasAuditoria = this.numeros(
      auditoria?.auditoria_padre_id?.dependencia_id,
    );
    const propias = this.numeros(hallazgo.dependencia_responsable_id);
    return {
      hallazgo,
      plan,
      dependenciasAuditoria,
      responsables: propias.length ? propias : dependenciasAuditoria,
      remitido: propias.length > 0,
    };
  }

  /** Rol de dependencia con su cargo; el Ejecutor y Control Interno no remiten. */
  validarUsuario(usuarioId: any, rol: any): Usuario {
    const id = Number(usuarioId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestException('usuario_id debe ser un entero positivo');
    }
    // Propiedad propia y no `in`: `in` acepta claves heredadas como "toString"
    if (
      typeof rol !== 'string' ||
      !Object.prototype.hasOwnProperty.call(ETIQUETAS_ROL, rol)
    ) {
      throw new BadRequestException('usuario_rol no es un rol válido');
    }
    const cargoId = Object.prototype.hasOwnProperty.call(CARGO_POR_ROL, rol)
      ? CARGO_POR_ROL[rol]
      : undefined;
    if (!cargoId) {
      throw new ForbiddenException(
        'Solo el jefe o el asistente de una dependencia responsable puede hacer esta operación',
      );
    }
    return { usuarioId: id, rol, cargoId };
  }

  validarPlanEditable(plan: any) {
    if (!ESTADOS_PLAN_EDITABLE.includes(Number(plan?.estado_id))) {
      throw new ConflictException(
        'El plan de mejoramiento no está en formulación (Creando o Rechazado)',
      );
    }
  }

  /** Primera dependencia de la persona que es responsable del hallazgo, o null. */
  dependenciaDeLaPersona(
    dependenciasPersona: number[],
    responsables: number[],
  ): number | null {
    const propias = new Set(this.numeros(dependenciasPersona));
    return responsables.find((d) => propias.has(d)) ?? null;
  }

  async tieneAcciones(hallazgoId: string, planId: string): Promise<boolean> {
    const respuesta = await this.auditoriaCrudService.traerDataCrud(
      'accion-mejora',
      null,
      {
        query: `hallazgo_id:${hallazgoId},plan_mejoramiento_id:${planId},activo:true`,
        fields: '_id',
        limit: 1,
      },
    );
    return Array.isArray(respuesta?.Data) && respuesta.Data.length > 0;
  }

  validarObjectId(valor: any, campo: string): string {
    if (typeof valor !== 'string' || !OBJECT_ID.test(valor)) {
      throw new BadRequestException(
        `${campo} es obligatorio y debe ser un id válido`,
      );
    }
    return valor;
  }

  private validarDestino(valor: any): number {
    const lista = Array.isArray(valor) ? valor : [];
    if (lista.length !== 1) {
      throw new BadRequestException(
        'dependencia_destino_id debe tener exactamente una dependencia',
      );
    }
    const destino = Number(lista[0]);
    if (!Number.isInteger(destino) || destino <= 0) {
      throw new BadRequestException(
        'dependencia_destino_id debe ser un id de dependencia válido',
      );
    }
    return destino;
  }

  private validarObservacion(valor: any, nombre = 'La observación'): string {
    const observacion = typeof valor === 'string' ? valor.trim() : '';
    if (!observacion) {
      throw new BadRequestException(`${nombre} es obligatoria`);
    }
    if (observacion.length > LONGITUD_MAXIMA_OBSERVACION) {
      throw new BadRequestException(
        `${nombre} no puede superar ${LONGITUD_MAXIMA_OBSERVACION} caracteres`,
      );
    }
    return observacion;
  }

  private validarObservacionOpcional(valor: any): string | null {
    if (valor == null || (typeof valor === 'string' && !valor.trim())) {
      return null;
    }
    return this.validarObservacion(valor);
  }

  private async registrarRemision(cuerpo: Record<string, any>) {
    let remision: any;
    try {
      const respuesta = await this.auditoriaCrudService.post(
        'hallazgo-remision',
        cuerpo,
      );
      remision = respuesta?.Data;
    } catch (error) {
      this.logger.error(
        `No se registró la remisión del hallazgo ${cuerpo.hallazgo_id}: ${error?.message}`,
      );
      throw new HttpException(
        'No se pudo registrar la remisión en el servicio CRUD',
        HttpStatus.BAD_GATEWAY,
      );
    }
    if (!remision?._id) {
      throw new HttpException(
        'El servicio CRUD no devolvió la remisión creada',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return remision;
  }

  /** Compensación: borrado lógico de la remisión si el hallazgo no se pudo actualizar. */
  private async anularRemision(remisionId: string, hallazgoId: string) {
    try {
      await this.auditoriaCrudService.delete('hallazgo-remision', remisionId);
    } catch (error) {
      // Queda una remisión activa sin hallazgo actualizado: se registra para corregirla a mano
      this.logger.error(
        `No se pudo anular la remisión ${remisionId} del hallazgo ${hallazgoId}: ${error?.message}`,
      );
    }
  }

  /** Compensación: la remisión vuelve a pendiente si el hallazgo no se pudo devolver al rechazar. */
  private async reabrirRemision(remisionId: string, hallazgoId: string) {
    try {
      await this.auditoriaCrudService.put('hallazgo-remision', remisionId, {
        estado: 'pendiente',
        respuesta_observacion: null,
        respondida_por: null,
        respondida_por_rol: null,
        fecha_respuesta: null,
      });
    } catch (error) {
      // Queda rechazada sin devolver el hallazgo: se registra para corregirla a mano
      this.logger.error(
        `No se pudo volver a pendiente la remisión ${remisionId} del hallazgo ${hallazgoId}: ${error?.message}`,
      );
    }
  }

  private numeros(valor: any): number[] {
    const lista = Array.isArray(valor) ? valor : valor != null ? [valor] : [];
    return lista.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  }

  /** Normaliza una referencia (ObjectId poblado o string) a su _id. */
  private idDeRef(ref: any): string | null {
    if (!ref) return null;
    if (typeof ref === 'object') return ref._id ? String(ref._id) : null;
    return String(ref);
  }
}
