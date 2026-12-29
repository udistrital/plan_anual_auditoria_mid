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
import { firstValueFrom } from 'rxjs';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { esDiaHabil, fechaBogota } from 'src/shared/utils/dias-habiles.util';
import { environment } from 'src/config/configuration';
import {
  AccionNumeracion,
  NumeroAccion,
  generarNumerosAccion,
} from './numeracion-acciones.utils';
import { ActualizarFechaAperturaDto } from './dto/actualizar-fecha-apertura.dto';
import {
  motivoFechaFinFueraDeRango,
  motivoFechaFinPlanFueraDeRango,
  ultimoDiaEjecucion,
} from './rango-ejecucion.utils';
import { asegurarPlanEditable } from './crud-condicionado';

const {
  TIPO_PARAMETRO,
  PLAN_MEJORAMIENTO_ESTADO,
  PLAN_MEJORAMIENTO_FECHAS,
  CARGO,
  ID_DEPENDENCIA_OCI,
} = environment;

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

/**
 * Estados en los que la Jefa OCI aún puede mover la fecha de inicio. Desde que empieza la firma (#979) ya no:
 * el PDF firmado quedaría con otra fecha. Tampoco en revisión, porque el auditor revisa el plan firmado.
 */
const ESTADOS_INICIO_MODIFICABLE = [
  PLAN_MEJORAMIENTO_ESTADO.SIN_PLAN_MEJORAMIENTO,
  PLAN_MEJORAMIENTO_ESTADO.CREANDO_PLAN_MEJORAMIENTO,
  PLAN_MEJORAMIENTO_ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
];

interface AccionPlan extends AccionNumeracion {
  no_accion?: string | null;
}

export interface ResumenNumeracion {
  plan_mejoramiento_id: string;
  ya_numerado: boolean;
  acciones: NumeroAccion[];
}

@Injectable()
export class PlanMejoramientoService {
  private readonly logger = new Logger(PlanMejoramientoService.name);
  private estados: { Id: number; Nombre: string }[] = [];
  private vigencias: { Id: number; Nombre: string }[] = [];

  constructor(
    private readonly auditoriaCrudService: AuditoriaCrudService,
    private readonly dominiosService: DominiosService,
    private readonly tercerosHelper: TercerosHelperService,
  ) {}

  async getAll(queryParams: any) {
    await this.cargarEstados();
    const data = await this.auditoriaCrudService.traerDataCrud('plan-mejoramiento', null, queryParams);
    this.reemplazarCampos(data);
    return data;
  }

  /**
   * Aprueba el plan: primero numera sus acciones (no_accion queda inmutable desde aquí) y
   * luego registra el estado APROBADO. Si la numeración falla el plan no se aprueba; al
   * reintentar se generan los mismos números porque el orden es determinista.
   */
  async aprobar(planId: string, body: any) {
    const plan = await this.obtenerPlan(planId);
    if (plan.estado_id !== PLAN_MEJORAMIENTO_ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR) {
      throw new BadRequestException('El plan de mejoramiento no está en revisión del auditor');
    }

    const acciones = await this.obtenerAcciones(planId);
    const numeros = await this.calcularNumeracion(plan, acciones);
    await this.guardarNumeros(numeros);

    return this.auditoriaCrudService.post('plan-mejoramiento-estado', {
      ...body,
      plan_mejoramiento_id: planId,
      estado_id: PLAN_MEJORAMIENTO_ESTADO.APROBADO_PLAN_MEJORAMIENTO,
    });
  }

  /**
   * La Jefa de Control Interno cambia la fecha de inicio (apertura) del plan (#959).
   * Valida todo antes de escribir: rol y vínculo con la dependencia OCI, estado del plan, día hábil y que
   * ninguna fecha límite de ejecución quede fuera de [inicio, inicio + 12 meses]. Después actualiza el plan y
   * la fecha de inicio de sus acciones; si falla una escritura devuelve lo ya cambiado a su valor anterior.
   */
  async actualizarFechaApertura(planId: string, body: ActualizarFechaAperturaDto) {
    if (!OBJECT_ID.test(planId ?? '')) {
      throw new BadRequestException('El id del plan de mejoramiento no es válido');
    }
    const fechaApertura = new Date(body?.fecha_apertura);
    if (!body?.fecha_apertura || Number.isNaN(fechaApertura.getTime())) {
      throw new BadRequestException('fecha_apertura debe ser una fecha válida');
    }
    const usuarioId = Number(body?.usuario_id);
    if (!Number.isInteger(usuarioId) || usuarioId <= 0) {
      throw new BadRequestException('usuario_id debe ser un entero positivo');
    }
    await this.verificarJefeControlInterno(usuarioId, body?.usuario_rol);

    const plan = await this.obtenerPlan(planId);
    if (!ESTADOS_INICIO_MODIFICABLE.includes(plan.estado_id)) {
      throw new ConflictException(
        'La fecha de inicio solo se puede modificar mientras el plan está en formulación o devuelto',
      );
    }
    if (!esDiaHabil(fechaApertura)) {
      throw new BadRequestException(
        `La fecha de inicio (${fechaBogota(fechaApertura)}) debe ser un día hábil`,
      );
    }

    const acciones = await this.obtenerFechasAcciones(planId);
    const fueraDeRango = acciones
      .map((a) => ({ id: a._id, motivo: motivoFechaFinFueraDeRango(fechaApertura, a.fecha_fin) }))
      .filter((a) => a.motivo);
    if (fueraDeRango.length) {
      const ids = fueraDeRango.map((a) => a.id).join(', ');
      throw new BadRequestException(
        `Con ese inicio la fecha límite de ${fueraDeRango.length} acción(es) queda fuera del rango permitido ` +
          `(hasta ${ultimoDiaEjecucion(fechaApertura)}). Ajústela antes de guardar: ${ids}`,
      );
    }

    // #979: la fecha fin del plan debe seguir entre el nuevo inicio y 12 meses después
    const motivoFinPlan = plan.fecha_fin
      ? motivoFechaFinPlanFueraDeRango(fechaApertura, plan.fecha_fin)
      : null;
    if (motivoFinPlan) {
      throw new BadRequestException(
        `Con ese inicio la fecha fin del plan queda fuera del rango permitido: ${motivoFinPlan}. Ajústela antes de guardar.`,
      );
    }
    // #979: no se cambia mientras alguien genera el documento (en firma ya lo impide el estado)
    await asegurarPlanEditable(this.auditoriaCrudService, planId, []);

    const aperturaAnterior = plan.fecha_apertura;
    let respuesta: any;
    try {
      respuesta = await this.auditoriaCrudService.put('plan-mejoramiento', planId, {
        fecha_apertura: fechaApertura.toISOString(),
      });
    } catch (error) {
      this.logger.error(`No se pudo actualizar la fecha de inicio del plan ${planId}: ${error?.message}`);
      throw new HttpException(
        'No se pudo actualizar la fecha de inicio del plan en el servicio CRUD',
        HttpStatus.BAD_GATEWAY,
      );
    }

    const actualizadas: { id: string; anterior: any }[] = [];
    try {
      for (const accion of acciones) {
        await this.auditoriaCrudService.put('accion-mejora', accion._id, {
          fecha_inicio: fechaApertura.toISOString(),
        });
        actualizadas.push({ id: accion._id, anterior: accion.fecha_inicio });
      }
    } catch (error) {
      this.logger.error(`Falló la sincronización de las acciones del plan ${planId}: ${error?.message}`);
      await this.revertirFechaApertura(planId, aperturaAnterior, actualizadas);
      throw new HttpException(
        'No se pudo actualizar la fecha de inicio de las acciones; el plan quedó con su fecha anterior',
        HttpStatus.BAD_GATEWAY,
      );
    }

    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: 'Fecha de inicio actualizada',
      Data: respuesta?.Data ?? { ...plan, fecha_apertura: fechaApertura.toISOString() },
    };
  }

  /** Solo el rol configurado, y que además sea el jefe de la dependencia de Control Interno. */
  private async verificarJefeControlInterno(usuarioId: number, rol: string): Promise<void> {
    if (rol !== PLAN_MEJORAMIENTO_FECHAS.ROL_MODIFICA_INICIO) {
      throw new ForbiddenException('Solo la Jefatura de Control Interno puede modificar la fecha de inicio');
    }
    const dependencias = await this.tercerosHelper.getDependenciasByPersona(
      usuarioId,
      CARGO.JEFE_DEPENDENCIA_ID,
    );
    if (!(dependencias ?? []).map(Number).includes(Number(ID_DEPENDENCIA_OCI))) {
      throw new ForbiddenException('El usuario no es jefe de la dependencia de Control Interno');
    }
  }

  private async obtenerFechasAcciones(planId: string): Promise<any[]> {
    const res = await this.auditoriaCrudService.traerDataCrud('accion-mejora', null, {
      query: `plan_mejoramiento_id:${planId},activo:true`,
      fields: '_id,fecha_inicio,fecha_fin',
      limit: 0,
    });
    return (res?.Data ?? []).map((a: any) => ({ ...a, _id: String(a._id) }));
  }

  // Compensación: se intenta devolver todo; un fallo al revertir se registra y se sigue con lo demás
  private async revertirFechaApertura(
    planId: string,
    aperturaAnterior: any,
    acciones: { id: string; anterior: any }[],
  ): Promise<void> {
    const pasos: [string, string, any][] = [
      ['plan-mejoramiento', planId, { fecha_apertura: aperturaAnterior }],
      ...acciones.map((a): [string, string, any] => ['accion-mejora', a.id, { fecha_inicio: a.anterior }]),
    ];
    for (const [recurso, id, datos] of pasos) {
      try {
        await this.auditoriaCrudService.put(recurso, id, datos);
      } catch (error) {
        this.logger.error(`No se pudo revertir ${recurso}/${id}: ${error?.message}`);
      }
    }
  }

  /**
   * Alcance del auditado en un plan (#987): sus dependencias, las auditadas y si alguna
   * de las suyas es auditada. Si no lo es, el MF entra en «modo remitido» (solo los
   * hallazgos remitidos a sus dependencias).
   */
  async getAlcanceAuditado(planId: string, personaId: any, cargoId: any) {
    if (typeof planId !== 'string' || !OBJECT_ID.test(planId)) {
      throw new BadRequestException(
        'plan_mejoramiento_id debe ser un id válido',
      );
    }
    const persona = Number(personaId);
    const cargo = Number(cargoId);
    if (
      !Number.isInteger(persona) ||
      persona <= 0 ||
      !Number.isInteger(cargo) ||
      cargo <= 0
    ) {
      throw new BadRequestException(
        'persona_id y cargo_id deben ser enteros positivos',
      );
    }

    const [respuestaPlan, dependenciasPersona] = await Promise.all([
      this.auditoriaCrudService.traerDataCrud('plan-mejoramiento', null, {
        query: `_id:${planId},activo:true`,
        fields: '_id,auditoria_id',
        limit: 1,
      }),
      this.tercerosHelper.getDependenciasByPersona(persona, cargo),
    ]);
    const plan = Array.isArray(respuestaPlan?.Data)
      ? respuestaPlan.Data[0]
      : null;
    if (!plan) {
      throw new NotFoundException(
        `No se encontró plan de mejoramiento con id ${planId}`,
      );
    }

    const auditoriaId =
      typeof plan.auditoria_id === 'object' && plan.auditoria_id
        ? String(plan.auditoria_id._id)
        : String(plan.auditoria_id);
    const respuestaAuditoria = await this.auditoriaCrudService.traerDataCrud(
      'auditoria',
      null,
      { query: `_id:${auditoriaId},activo:true`, populate: 'true', limit: 1 },
    );
    const auditoria = Array.isArray(respuestaAuditoria?.Data)
      ? respuestaAuditoria.Data[0]
      : null;
    const dependenciasAuditoria = this.enteros(
      auditoria?.auditoria_padre_id?.dependencia_id,
    );
    const dependenciaIds = this.enteros(dependenciasPersona);
    const auditadas = new Set(dependenciasAuditoria);

    return {
      Success: true,
      Status: HttpStatus.OK,
      Message: 'Peticion Exitosa',
      Data: {
        dependencia_ids: dependenciaIds,
        dependencias_auditoria: dependenciasAuditoria,
        es_dependencia_auditoria: dependenciaIds.some((d) => auditadas.has(d)),
      },
    };
  }

  private enteros(valor: any): number[] {
    const lista = Array.isArray(valor) ? valor : valor != null ? [valor] : [];
    return lista.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  }

  /**
   * Numera las acciones de un plan aprobado (o finalizado) antes de existir la numeración.
   * Si el plan ya está numerado no escribe nada; si lo está parcialmente se rechaza, así
   * nunca se reescribe un número ya asignado.
   */
  async numerarPlanAprobado(planId: string): Promise<ResumenNumeracion> {
    const plan = await this.obtenerPlan(planId);
    const estadosNumerables = [
      PLAN_MEJORAMIENTO_ESTADO.APROBADO_PLAN_MEJORAMIENTO,
      PLAN_MEJORAMIENTO_ESTADO.FIN_PLAN_MEJORAMIENTO,
    ];
    if (!estadosNumerables.includes(plan.estado_id)) {
      throw new BadRequestException('El plan de mejoramiento no está aprobado');
    }

    const acciones = await this.obtenerAcciones(planId);
    if (!acciones.length) {
      throw new BadRequestException('El plan de mejoramiento no tiene acciones');
    }

    const conNumero = acciones.filter((a) => a.no_accion?.trim()).length;
    if (conNumero === acciones.length) {
      return {
        plan_mejoramiento_id: planId,
        ya_numerado: true,
        acciones: acciones.map((a) => ({ accionId: a._id, no_accion: a.no_accion! })),
      };
    }
    if (conNumero > 0) {
      throw new BadRequestException(
        'El plan tiene una numeración parcial de acciones, requiere revisión manual',
      );
    }

    const numeros = await this.calcularNumeracion(plan, acciones);
    await this.guardarNumeros(numeros);
    return { plan_mejoramiento_id: planId, ya_numerado: false, acciones: numeros };
  }

  private async obtenerPlan(planId: string): Promise<any> {
    const res = await this.auditoriaCrudService.traerDataCrud('plan-mejoramiento', planId);
    if (!res?.Data) {
      throw new NotFoundException(`No se encontró el plan de mejoramiento ${planId}`);
    }
    return res.Data;
  }

  private async obtenerAcciones(planId: string): Promise<AccionPlan[]> {
    const res = await this.auditoriaCrudService.traerDataCrud('accion-mejora', null, {
      query: `plan_mejoramiento_id:${planId},activo:true`,
      fields: '_id,hallazgo_id,no_accion',
      limit: 0,
    });
    return (res?.Data ?? []).map((a: any) => ({
      _id: String(a._id),
      hallazgo_id: String(typeof a.hallazgo_id === 'object' ? a.hallazgo_id?._id : a.hallazgo_id),
      no_accion: a.no_accion,
    }));
  }

  // Vigencia, No. auditoría y hallazgos del informe (mismo origen que la tabla del plan en el MF)
  private async calcularNumeracion(plan: any, acciones: AccionPlan[]): Promise<NumeroAccion[]> {
    const auditoriaId = String(
      typeof plan.auditoria_id === 'object' ? plan.auditoria_id?._id : plan.auditoria_id,
    );
    const auditoria = (await this.auditoriaCrudService.traerDataCrud('auditoria', auditoriaId))?.Data;
    if (!auditoria) {
      throw new BadRequestException(`No se encontró la auditoría ${auditoriaId}`);
    }

    const vigencia = await this.obtenerVigencia(auditoria.vigencia_id);
    if (!vigencia) {
      throw new BadRequestException(`No se encontró la vigencia ${auditoria.vigencia_id}`);
    }

    const informe = (
      await this.auditoriaCrudService.traerDataCrud('informe', null, {
        query: `auditoria_id:${auditoriaId},activo:true`,
      })
    )?.Data?.[0];
    if (!informe) {
      throw new BadRequestException(`No se encontró el informe de la auditoría ${auditoriaId}`);
    }

    const hallazgos =
      (
        await this.auditoriaCrudService.traerDataCrud('hallazgo', null, {
          query: `informe_id:${informe._id},activo:true`,
          fields: '_id,no_hallazgo',
          limit: 0,
        })
      )?.Data ?? [];

    try {
      return generarNumerosAccion(
        vigencia,
        auditoria.consecutivo_no_auditoria,
        hallazgos.map((h: any) => ({ _id: String(h._id), no_hallazgo: h.no_hallazgo })),
        acciones,
      );
    } catch (error) {
      throw new BadRequestException(error.message);
    }
  }

  // Secuencial para no saturar el CRUD; un fallo detiene el proceso antes de cambiar el estado
  private async guardarNumeros(numeros: NumeroAccion[]): Promise<void> {
    for (const { accionId, no_accion } of numeros) {
      await this.auditoriaCrudService.put('accion-mejora', accionId, { no_accion });
    }
  }

  private async obtenerVigencia(vigenciaId: number): Promise<string | null> {
    if (!this.vigencias.length) {
      const dominio = await firstValueFrom(
        this.dominiosService.getParametros(TIPO_PARAMETRO.VIGENCIA),
      );
      this.vigencias = dominio.parametros as { Id: number; Nombre: string }[];
    }
    return this.vigencias.find((v) => v.Id === vigenciaId)?.Nombre ?? null;
  }

  private async cargarEstados(): Promise<void> {
    if (this.estados.length) return;
    const dominio = await firstValueFrom(
      this.dominiosService.getParametros(TIPO_PARAMETRO.AUDITORIA_ESTADO),
    );
    this.estados = dominio.parametros as { Id: number; Nombre: string }[];
  }

  private reemplazarCampos(data: any): void {
    const procesar = (elemento: any) => {
      if (elemento?.estado_id !== undefined) {
        this.reemplazar(this.estados, elemento, 'estado_id');
      }
    };
    if (Array.isArray(data?.Data)) {
      data.Data.forEach(procesar);
    } else if (typeof data?.Data === 'object' && data.Data !== null) {
      procesar(data.Data);
    }
  }

  private reemplazar(array: { Id: number; Nombre: string }[], elemento: any, campo: string): void {
    const value = elemento[campo];
    const nuevoCampo = campo.replace('_id', '_nombre');
    const encontrado = array.find((p) => p.Id === value);
    elemento[nuevoCampo] = encontrado ? encontrado.Nombre : null;
  }
}
