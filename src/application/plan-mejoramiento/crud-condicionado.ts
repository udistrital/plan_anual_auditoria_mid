import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { environment } from 'src/config/configuration';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';

const { PLAN_MEJORAMIENTO_ESTADO: ESTADO } = environment;

/** Estados en los que se pueden editar las acciones y la fecha fin del plan (#979) */
export const ESTADOS_EDITABLES_PLAN: number[] = [
  ESTADO.SIN_PLAN_MEJORAMIENTO,
  ESTADO.CREANDO_PLAN_MEJORAMIENTO,
  ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
];

/** Detalle de un 409 del CRUD: por qué no se cumplió la condición */
export interface DetalleConflicto {
  motivo?:
    | 'estado'
    | 'turno'
    | 'confirmaciones'
    | 'concurrencia'
    | 'documento_cambio'
    | 'no_vigente'
    | 'ya_firmo'
    | string;
  [clave: string]: any;
}

/**
 * Ejecuta una operación condicionada del CRUD y traduce su respuesta de error: 409 → ConflictException con
 * el detalle (`motivo`), 400 → BadRequest, 404 → NotFound. Cualquier otro fallo es 502.
 */
export async function llamarCrud<T>(
  operacion: () => Promise<T>,
  accion: string,
): Promise<T> {
  try {
    return await operacion();
  } catch (error: any) {
    if (error instanceof HttpException) throw error;
    const status = error?.response?.status;
    const cuerpo = error?.response?.data;
    const mensaje = cuerpo?.Message ?? `No se pudo ${accion}`;
    if (status === HttpStatus.CONFLICT) {
      throw new ConflictException({
        statusCode: 409,
        message: mensaje,
        detalle: cuerpo?.Data ?? {},
      });
    }
    if (status === HttpStatus.BAD_REQUEST)
      throw new BadRequestException(mensaje);
    if (status === HttpStatus.NOT_FOUND) throw new NotFoundException(mensaje);
    throw new HttpException(
      `No se pudo ${accion} en el servicio CRUD`,
      HttpStatus.BAD_GATEWAY,
    );
  }
}

/** Detalle de un ConflictException lanzado por llamarCrud, o undefined */
export function detalleConflicto(error: any): DetalleConflicto | undefined {
  if (!(error instanceof ConflictException)) return undefined;
  const respuesta: any = error.getResponse();
  return respuesta?.detalle ?? {};
}

/** Aviso para quien edita o confirma mientras alguien tiene el turno, según lo que se está haciendo */
export function mensajeTurnoOcupado(detalle?: DetalleConflicto): string {
  const operacion =
    detalle?.turno?.operacion === 'ENVIAR'
      ? 'Se está enviando el plan al auditor'
      : 'Se está generando o firmando el documento del plan';
  return `${operacion}. Intente de nuevo en unos minutos.`;
}

/**
 * Dependencias asignadas a un hallazgo de auditoría externa (#955): son las que confirman sus acciones, las
 * lideren o no. En planes internos devuelve una lista vacía: ahí confirma quien lidera la acción.
 */
export async function dependenciasDeHallazgoExterno(
  crud: AuditoriaCrudService,
  plan: any,
  hallazgo: any,
): Promise<number[]> {
  const hallazgoId = hallazgo?._id ?? hallazgo;
  if (!plan?.auditoria_externa_id || !hallazgoId) return [];
  const res = await crud.traerDataCrud(
    'auditoria-externa-hallazgo',
    String(hallazgoId),
  );
  return [res?.Data?.dependencia_id ?? []]
    .flat()
    .map(Number)
    .filter(Number.isInteger);
}

/**
 * Guarda de toda edición de acciones (#979): en una sola operación comprueba que el plan se pueda editar y
 * que nadie tenga el turno, y quita el check de las dependencias afectadas. Lanza 409 si no se puede editar.
 */
export function asegurarPlanEditable(
  crud: AuditoriaCrudService,
  planId: string,
  dependenciasAfectadas: number[],
) {
  return llamarCrud(
    () =>
      crud.put('plan-mejoramiento/confirmaciones-retiro', planId, {
        dependencia_ids: [...new Set(dependenciasAfectadas.map(Number))],
        estados_permitidos: ESTADOS_EDITABLES_PLAN,
      }),
    'preparar la edición del plan',
  ).catch((error) => {
    const detalle = detalleConflicto(error);
    if (detalle?.motivo === 'estado') {
      throw new ConflictException({
        statusCode: 409,
        message:
          'El plan ya no se puede editar: está en firma, en revisión o aprobado',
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
  });
}
