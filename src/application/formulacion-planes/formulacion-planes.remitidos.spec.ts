import { Test } from '@nestjs/testing';
import { of } from 'rxjs';
import { FormulacionPlanesService } from './formulacion-planes.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EjecutorDependenciaService } from '../ejecutor-dependencia/ejecutor-dependencia.service';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { TipoEvaluacionExternaService } from 'src/shared/services/tipo-evaluacion-externa.service';
import { FormulacionExternaService } from './formulacion-externa.service';
import { environment } from 'src/config/configuration';

const ESTADO = environment.PLAN_MEJORAMIENTO_ESTADO;
const DEP_PERSONA = 32;
const query = { vigencia_id: '1', tipo_evaluacion_id: '6770' };

const auditoria = (id: string, numero: number, dependencias: number[]) => ({
  _id: id,
  consecutivo_no_auditoria: numero,
  titulo: `Auditoría ${id}`,
  dependencia_id: dependencias,
  dependencia_nombre: [`Dependencia ${dependencias[0]}`],
  vigencia_nombre: '2025',
  tipo_evaluacion_nombre: 'Auditoría Interna',
  auditores: [],
});

/**
 * La persona (dependencia 32) es auditada en a1. Le remitieron un hallazgo de a1 y
 * dos de a9 (auditoría de la dependencia 70). a8 tiene un remitido, pero no está
 * finalizada: getByIds no la devuelve.
 */
async function crearEscenario(
  opciones: { remitidos?: any[]; propias?: any[] } = {},
) {
  const propias = opciones.propias ?? [auditoria('a1', 1, [DEP_PERSONA])];
  const remitidos = opciones.remitidos ?? [
    { _id: 'h1', auditoria_id: 'a1' },
    { _id: 'h9a', auditoria_id: 'a9' },
    { _id: 'h9b', auditoria_id: 'a9' },
    { _id: 'h8', auditoria_id: 'a8' },
  ];
  const auditoriaService = {
    getByDependenciaIds: jest.fn().mockResolvedValue({ Data: propias }),
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    getByIds: jest.fn(async (ids: string[], _params: any) => ({
      Data: [
        auditoria('a9', 9, [70]),
        auditoria('a1', 1, [DEP_PERSONA]),
      ].filter((a) => ids.includes(a._id)),
    })),
  };
  const crud = {
    traerDataCrud: jest.fn(async (endpoint: string, _id: any, params: any) => {
      const consulta = String(params?.query ?? '');
      if (endpoint === 'resumen-plan-mejoramiento') {
        return {
          Data: {
            total_auditorias: 1,
            por_estado: [
              { estado_id: ESTADO.CREANDO_PLAN_MEJORAMIENTO, cantidad: 1 },
            ],
          },
        };
      }
      if (
        endpoint === 'hallazgo' &&
        consulta.includes('dependencia_responsable_id__in')
      ) {
        return { Data: remitidos };
      }
      if (endpoint === 'plan-mejoramiento') {
        return {
          Data: [
            {
              _id: 'p1',
              auditoria_id: 'a1',
              estado_id: ESTADO.CREANDO_PLAN_MEJORAMIENTO,
            },
            {
              _id: 'p9',
              auditoria_id: 'a9',
              estado_id: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
            },
          ],
        };
      }
      return { Data: [] };
    }),
  };

  const modulo = await Test.createTestingModule({
    providers: [
      FormulacionPlanesService,
      { provide: AuditoriaService, useValue: auditoriaService },
      { provide: AuditoriaCrudService, useValue: crud },
      {
        provide: TercerosHelperService,
        useValue: {
          getDependenciasByPersona: jest.fn().mockResolvedValue([DEP_PERSONA]),
          getTerceroById: jest.fn().mockResolvedValue(null),
        },
      },
      {
        provide: EjecutorDependenciaService,
        useValue: { getPlanIdsDeEjecutor: jest.fn().mockResolvedValue([]) },
      },
      {
        provide: DominiosService,
        useValue: { getParametros: () => of({ parametros: [] }) },
      },
      // #955: ninguna auditoría de estos datos es externa
      { provide: TipoEvaluacionExternaService, useValue: { getId: jest.fn().mockResolvedValue(9999) } },
      { provide: FormulacionExternaService, useValue: {} },
    ],
  }).compile();

  return {
    service: modulo.get(FormulacionPlanesService),
    crud,
    auditoriaService,
  };
}

describe('FormulacionPlanesService: hallazgos remitidos al auditado (#987)', () => {
  it('la lista suma las auditorías que la persona ve solo por remitidos', async () => {
    const { service } = await crearEscenario();

    const { Data, MetaData } = await service.getAll(10, 312, query);

    expect(MetaData.Count).toBe(2);
    expect(
      Data.map((f) => [
        f.auditoria_id,
        f.solo_remitidos,
        f.hallazgos_remitidos,
      ]),
    ).toEqual([
      ['a1', false, 1],
      ['a9', true, 2],
    ]);
    expect(Data[1]).toMatchObject({
      plan_mejoramiento_id: 'p9',
      estado_plan_id: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
    });
  });

  it('con solo_remitidos=true lista y cuenta solo las auditorías vistas por remitidos', async () => {
    const { service } = await crearEscenario();

    const { Data, MetaData } = await service.getAll(10, 312, {
      ...query,
      solo_remitidos: 'true',
    });

    expect(MetaData.Count).toBe(1);
    expect(Data.map((f) => [f.auditoria_id, f.solo_remitidos])).toEqual([
      ['a9', true],
    ]);
  });

  it('consulta los remitidos sin rechazados y solo pide las auditorías no listadas', async () => {
    const { service, crud, auditoriaService } = await crearEscenario();

    await service.getAll(10, 312, query);

    expect(crud.traerDataCrud).toHaveBeenCalledWith('hallazgo', null, {
      query: `dependencia_responsable_id__in:${DEP_PERSONA},activo:true,rechazado__not:true`,
      fields: '_id,auditoria_id',
      limit: 0,
    });
    expect(auditoriaService.getByIds).toHaveBeenCalledTimes(1);
    expect(auditoriaService.getByIds.mock.calls[0][0]).toEqual(['a9', 'a8']);
    expect(auditoriaService.getByIds.mock.calls[0][1].query).toContain(
      `estado_id:${environment.AUDITORIA_ESTADO.APROBADO_INFORME_FINAL_JEFE}`,
    );
  });

  it('pide las auditorías en lotes de 50', async () => {
    const remitidos = Array.from({ length: 120 }, (_, i) => ({
      _id: `h${i}`,
      auditoria_id: `x${i}`,
    }));
    const { service, auditoriaService } = await crearEscenario({ remitidos });

    await service.getAll(10, 312, query);

    expect(
      auditoriaService.getByIds.mock.calls.map(([ids]) => ids.length),
    ).toEqual([50, 50, 20]);
  });

  it('una auditoría de la dependencia de la persona no cuenta como solo remitida', async () => {
    // a1 no llegó en la lista por dependencia (p. ej. otra vigencia en el padre),
    // pero su dependencia es la de la persona
    const { service } = await crearEscenario({ propias: [] });

    const { Data } = await service.getAll(10, 312, query);

    expect(Data.map((f) => f.auditoria_id)).toEqual(['a9']);
  });

  it('el resumen suma a los conteos del CRUD las solo remitidas por el estado de su plan', async () => {
    const { service } = await crearEscenario();

    const { Data } = await service.getResumen(10, 312, query);

    expect(Data).toEqual({
      auditorias_finalizadas: 2,
      sin_formular: 0,
      en_formulacion: 1,
      en_revision: 1,
      aprobados: 0,
      solo_remitidos: 1,
    });
  });

  it('sin remitidos la lista no cambia y no pide auditorías por id', async () => {
    const { service, auditoriaService } = await crearEscenario({
      remitidos: [],
    });

    const { Data } = await service.getAll(10, 312, query);

    expect(Data).toEqual([
      expect.objectContaining({
        auditoria_id: 'a1',
        solo_remitidos: false,
        hallazgos_remitidos: 0,
      }),
    ]);
    expect(auditoriaService.getByIds).not.toHaveBeenCalled();
  });
});
