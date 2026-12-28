import { Test } from '@nestjs/testing';
import { environment } from '../../src/config/configuration';
import { RemisionHallazgoService } from '../../src/application/hallazgo-remision/remision-hallazgo.service';
import { AuditoriaCrudService } from '../../src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from '../../src/shared/services/terceros-helper.service';

export const HALLAZGO_ID = '6a25babec5406015a57e555d';
export const AUDITORIA_ID = '6a25b0aac5406015a57e5501';
export const AUDITORIA_PADRE_ID = '6a25a00ac5406015a57e54f0';
export const PLAN_ID = '6a25b1bbc5406015a57e5512';
export const REMISION_ID = '6a25c0ccc5406015a57e5600';
/** Dependencias de la auditoría padre. */
export const DEP_AUDITADA = 14;
export const DEP_AUDITADA_2 = 15;
/** Dependencia ajena a la auditoría, destino típico de una remisión. */
export const DEP_DESTINO = 22;

const { PLAN_MEJORAMIENTO_ESTADO } = environment;

export function respuestaCrud(data: any, count?: number) {
  return {
    Success: true,
    Status: 200,
    Message: 'Peticion Exitosa',
    Data: data,
    ...(count !== undefined && { MetaData: { Count: count } }),
  };
}

export function crearHallazgo(cambios: Record<string, any> = {}) {
  return {
    _id: HALLAZGO_ID,
    auditoria_id: AUDITORIA_ID,
    titulo: 'Contratos sin acta de liquidación',
    dependencia_responsable_id: [],
    fecha_formulacion_terminada: null,
    formulacion_terminada_por: null,
    formulacion_terminada_por_rol: null,
    activo: true,
    ...cambios,
  };
}

/** Remisión vigente del hallazgo (pendiente por defecto). */
export function crearRemision(cambios: Record<string, any> = {}) {
  return {
    _id: REMISION_ID,
    hallazgo_id: HALLAZGO_ID,
    dependencia_origen_id: DEP_AUDITADA,
    dependencia_destino_id: [DEP_DESTINO],
    estado: 'pendiente',
    activo: true,
    ...cambios,
  };
}

export function crearPlan(cambios: Record<string, any> = {}) {
  return {
    _id: PLAN_ID,
    auditoria_id: AUDITORIA_ID,
    estado_id: PLAN_MEJORAMIENTO_ESTADO.CREANDO_PLAN_MEJORAMIENTO,
    activo: true,
    ...cambios,
  };
}

export function crearAuditoria(dependencias = [DEP_AUDITADA, DEP_AUDITADA_2]) {
  return {
    _id: AUDITORIA_ID,
    activo: true,
    auditoria_padre_id: {
      _id: AUDITORIA_PADRE_ID,
      dependencia_id: dependencias,
    },
  };
}

export interface OpcionesEscenario {
  /** null: el hallazgo no existe */
  hallazgo?: any | null;
  /** null: la auditoría no tiene plan activo */
  plan?: any | null;
  auditoria?: any;
  /** Acciones de mejora del hallazgo en el plan */
  acciones?: any[];
  /** Dependencias de la persona en Terceros para su cargo */
  dependenciasPersona?: number[];
  /** El POST de hallazgo-remision falla */
  postFalla?: boolean;
  /** El PUT del hallazgo falla */
  putFalla?: boolean;
  /** Solo el PUT de `hallazgo` falla (el de `hallazgo-remision` responde) */
  putHallazgoFalla?: boolean;
  /** La compensación (DELETE lógico) también falla */
  deleteFalla?: boolean;
  /** Fecha del último estado RECHAZADO del plan (null o ausente: nunca se rechazó) */
  rechazo?: string | null;
  /** Remisiones activas, de la más reciente a la más antigua (por defecto, una aceptada) */
  remisiones?: any[];
  /** Hallazgos de la auditoría del plan (consulta por auditoria_id del GET de formulación) */
  hallazgosPlan?: any[];
}

/** Arma el service con el CRUD y Terceros simulados según el escenario. */
export async function crearEscenario(opciones: OpcionesEscenario = {}) {
  const hallazgo =
    opciones.hallazgo === undefined ? crearHallazgo() : opciones.hallazgo;
  const plan = opciones.plan === undefined ? crearPlan() : opciones.plan;
  const auditoria = opciones.auditoria ?? crearAuditoria();

  const crud = {
    traerDataCrud: jest.fn(async (endpoint: string, _id: any, params: any) => {
      if (endpoint === 'hallazgo') {
        if (String(params?.query ?? '').startsWith('auditoria_id:'))
          return respuestaCrud(opciones.hallazgosPlan ?? []);
        return respuestaCrud(hallazgo ? [hallazgo] : []);
      }
      if (endpoint === 'plan-mejoramiento-estado')
        return respuestaCrud(
          opciones.rechazo
            ? [{ fecha_ejecucion_estado: opciones.rechazo }]
            : [],
        );
      if (endpoint === 'hallazgo-remision')
        return respuestaCrud(
          opciones.remisiones ?? [
            {
              hallazgo_id: HALLAZGO_ID,
              dependencia_origen_id: DEP_AUDITADA,
              estado: 'aceptada',
            },
          ],
        );
      if (endpoint === 'auditoria') return respuestaCrud([auditoria]);
      if (endpoint === 'plan-mejoramiento')
        return respuestaCrud(plan ? [plan] : []);
      if (endpoint === 'accion-mejora')
        return respuestaCrud(opciones.acciones ?? []);
      throw new Error(`endpoint no simulado: ${endpoint}`);
    }),
    post: jest.fn(async (_endpoint: string, data: any) => {
      if (opciones.postFalla) throw new Error('CRUD caído');
      return respuestaCrud({ _id: REMISION_ID, ...data });
    }),
    put: jest.fn(async (endpoint: string, id: string, data: any) => {
      if (opciones.putFalla) throw new Error('CRUD caído');
      if (opciones.putHallazgoFalla && endpoint === 'hallazgo')
        throw new Error('CRUD caído');
      return respuestaCrud({ ...hallazgo, _id: id, ...data });
    }),
    delete: jest.fn(async (_endpoint: string, id: string) => {
      if (opciones.deleteFalla) throw new Error('CRUD caído');
      return respuestaCrud({ _id: id, activo: false });
    }),
  };
  const terceros = {
    getDependenciasByPersona: jest.fn(
      async () => opciones.dependenciasPersona ?? [DEP_AUDITADA],
    ),
  };

  const modulo = await Test.createTestingModule({
    providers: [
      RemisionHallazgoService,
      { provide: AuditoriaCrudService, useValue: crud },
      { provide: TercerosHelperService, useValue: terceros },
    ],
  }).compile();

  return { service: modulo.get(RemisionHallazgoService), crud, terceros };
}
