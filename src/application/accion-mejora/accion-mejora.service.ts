import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { environment } from 'src/config/configuration';
import {
  motivoAccionDespuesDelPlan,
  motivoFechaFinFueraDeRango,
} from '../plan-mejoramiento/rango-ejecucion.utils';
import {
  asegurarPlanEditable,
  dependenciasDeHallazgoExterno,
} from '../plan-mejoramiento/crud-condicionado';
import { AccionMejoraDto } from './dto/accion-mejora.dto';

const { TIPO_PARAMETRO, ACCION_MEJORA_ESTADO } = environment;

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

/** Campos que el formulario de la acción puede editar. Lo demás (estado, activo, numeración…) no se acepta. */
const CAMPOS_EDITABLES = [
  'causa',
  'descripcion',
  'tipo_id',
  'nombre_indicador',
  'formula_indicador',
  'meta',
  'fecha_inicio',
  'fecha_fin',
  'modificado_por_id',
  'modificado_por_rol',
] as const;
/** Campos que además se aceptan al crear. */
const CAMPOS_AL_CREAR = [
  ...CAMPOS_EDITABLES,
  'plan_mejoramiento_id',
  'hallazgo_id',
  'en_revision',
  'creado_por_id',
  'creado_por_rol',
] as const;

@Injectable()
export class AccionMejoraService {
  private readonly logger = new Logger(AccionMejoraService.name);
  private estados: { Id: number; Nombre: string }[] = [];

  constructor(
    private readonly auditoriaCrudService: AuditoriaCrudService,
    private readonly dominiosService: DominiosService,
  ) {}

  async getAll(queryParams: any) {
    await this.cargarEstados();
    const data = await this.auditoriaCrudService.traerDataCrud('accion-mejora', null, queryParams);
    this.reemplazarCampos(data);
    return data;
  }

  /**
   * Crea la acción (#959). La fecha límite de ejecución debe caer entre la apertura del plan y 12 meses
   * después, sin pasar la fecha fin del plan (#979), y la fecha de inicio de la acción es siempre la apertura.
   * Solo con el plan en formulación y sin nadie generando o firmando el documento (#979).
   */
  async crear(body: AccionMejoraDto) {
    const planId = this.idDe(body?.plan_mejoramiento_id);
    if (!planId || !OBJECT_ID.test(planId)) {
      throw new BadRequestException('plan_mejoramiento_id es obligatorio y debe ser un id válido');
    }
    const plan = await this.planConApertura(planId);
    this.validarFechaFin(plan, body?.fecha_fin);
    // Sin responsables todavía: el MF quita el check del líder al registrarlos (plan-mejoramiento/ediciones).
    // En externas confirman las dependencias del hallazgo, así que su check se quita aquí (#955)
    await asegurarPlanEditable(
      this.auditoriaCrudService,
      planId,
      await dependenciasDeHallazgoExterno(
        this.auditoriaCrudService,
        plan,
        body?.hallazgo_id,
      ),
    );
    const apertura = plan.fecha_apertura;

    // El estado inicial y `activo` los fija el MID: el cliente no los decide
    const datos = {
      ...this.seleccionar(body, CAMPOS_AL_CREAR),
      fecha_inicio: apertura,
      estado_id: ACCION_MEJORA_ESTADO.PENDIENTE_REVISION,
      activo: true,
    };
    return this.escribir(() => this.auditoriaCrudService.post('accion-mejora', datos), 'crear');
  }

  /**
   * Edita la acción (#959). Si el cuerpo trae `fecha_fin` se valida contra el plan de la acción y la fecha de
   * inicio se ajusta a la apertura del plan; sin `fecha_fin` se reenvía tal cual (p. ej. cambios de estado).
   */
  async actualizar(accionId: string, body: AccionMejoraDto) {
    if (!OBJECT_ID.test(accionId ?? '')) {
      throw new BadRequestException('El id de la acción de mejora no es válido');
    }
    const accion = (await this.auditoriaCrudService.traerDataCrud('accion-mejora', accionId))?.Data;
    if (!accion) {
      throw new NotFoundException(`No se encontró la acción de mejora con id ${accionId}`);
    }

    let datos: any = this.seleccionar(body, CAMPOS_EDITABLES);
    if (Object.keys(datos).length === 0) {
      throw new BadRequestException('No hay campos editables en la petición');
    }
    const planId = this.idDe(accion.plan_mejoramiento_id);
    const plan = await this.leerPlan(planId);
    if (body?.fecha_fin !== undefined) {
      this.exigirApertura(plan);
      this.validarFechaFin(plan, body.fecha_fin);
      datos = { ...datos, fecha_inicio: plan.fecha_apertura };
    }
    // #979: editar la acción quita el check de las dependencias que la lideran y, en externas, el de las
    // asignadas a su hallazgo, que son las que confirman (#955)
    await asegurarPlanEditable(this.auditoriaCrudService, planId, [
      ...(await this.lideresDeAccion(accionId)),
      ...(await dependenciasDeHallazgoExterno(
        this.auditoriaCrudService,
        plan,
        accion.hallazgo_id,
      )),
    ]);

    return this.escribir(() => this.auditoriaCrudService.put('accion-mejora', accionId, datos), 'actualizar');
  }

  private seleccionar(body: any, campos: readonly string[]): Record<string, any> {
    const resultado: Record<string, any> = {};
    for (const campo of campos) {
      if (body?.[campo] !== undefined) resultado[campo] = body[campo];
    }
    return resultado;
  }

  private idDe(valor: any): string | undefined {
    const id = typeof valor === 'object' && valor !== null ? valor._id : valor;
    return id == null ? undefined : String(id);
  }

  private async lideresDeAccion(accionId: string): Promise<number[]> {
    const res = await this.auditoriaCrudService.traerDataCrud(
      'responsable-accion',
      null,
      {
        query: `accion_mejora_id:${accionId},activo:true`,
        fields: 'dependencia_id,dependencia_lider',
        limit: 0,
      },
    );
    return (res?.Data ?? [])
      .filter((r: any) => r.dependencia_lider)
      .map((r: any) => Number(r.dependencia_id));
  }

  private async planConApertura(planId: string | undefined): Promise<any> {
    const plan = await this.leerPlan(planId);
    this.exigirApertura(plan);
    return plan;
  }

  private async leerPlan(planId: string | undefined): Promise<any> {
    const plan = planId
      ? (await this.auditoriaCrudService.traerDataCrud('plan-mejoramiento', planId))?.Data
      : null;
    if (!plan) {
      throw new NotFoundException(`No se encontró el plan de mejoramiento ${planId}`);
    }
    return plan;
  }

  private exigirApertura(plan: any): void {
    if (!plan.fecha_apertura) {
      throw new BadRequestException('El plan de mejoramiento aún no tiene fecha de inicio');
    }
  }

  private validarFechaFin(plan: any, fechaFin: string | undefined): void {
    const motivo =
      motivoFechaFinFueraDeRango(plan.fecha_apertura, fechaFin) ??
      motivoAccionDespuesDelPlan(fechaFin, plan.fecha_fin);
    if (motivo) throw new BadRequestException(motivo);
  }

  private async escribir(operacion: () => Promise<any>, verbo: string) {
    try {
      return await operacion();
    } catch (error) {
      this.logger.error(`No se pudo ${verbo} la acción de mejora: ${error?.message}`);
      throw new HttpException(
        `No se pudo ${verbo} la acción de mejora en el servicio CRUD`,
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  private async cargarEstados(): Promise<void> {
    if (this.estados.length) return;
    const dominio = await firstValueFrom(
      this.dominiosService.getParametros(TIPO_PARAMETRO.ACCION_ESTADOS),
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
