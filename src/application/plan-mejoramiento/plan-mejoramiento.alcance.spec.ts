import { Test } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { of } from 'rxjs';
import { PlanMejoramientoService } from './plan-mejoramiento.service';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';

const PLAN_ID = '6a25b1bbc5406015a57e5512';
const AUDITORIA_ID = '6a25b0aac5406015a57e5501';

async function crearEscenario(
  opciones: { plan?: any | null; dependenciasPersona?: number[] } = {},
) {
  const plan =
    opciones.plan === undefined
      ? { _id: PLAN_ID, auditoria_id: AUDITORIA_ID }
      : opciones.plan;
  const crud = {
    traerDataCrud: jest.fn(async (endpoint: string) => {
      if (endpoint === 'plan-mejoramiento') return { Data: plan ? [plan] : [] };
      if (endpoint === 'auditoria') {
        return {
          Data: [
            {
              _id: AUDITORIA_ID,
              auditoria_padre_id: { _id: 'padre', dependencia_id: [14, 15] },
            },
          ],
        };
      }
      return { Data: [] };
    }),
  };
  const terceros = {
    getDependenciasByPersona: jest
      .fn()
      .mockResolvedValue(opciones.dependenciasPersona ?? [14]),
  };
  const modulo = await Test.createTestingModule({
    providers: [
      PlanMejoramientoService,
      { provide: AuditoriaCrudService, useValue: crud },
      { provide: TercerosHelperService, useValue: terceros },
      {
        provide: DominiosService,
        useValue: { getParametros: jest.fn(() => of({ parametros: [] })) },
      },
    ],
  }).compile();
  return { service: modulo.get(PlanMejoramientoService), crud, terceros };
}

describe('PlanMejoramientoService.getAlcanceAuditado (#987)', () => {
  it('dependencia auditada: es_dependencia_auditoria = true', async () => {
    const { service, crud, terceros } = await crearEscenario();

    const r = await service.getAlcanceAuditado(PLAN_ID, '93543', '312');

    expect(r.Data).toEqual({
      dependencia_ids: [14],
      dependencias_auditoria: [14, 15],
      es_dependencia_auditoria: true,
    });
    expect(terceros.getDependenciasByPersona).toHaveBeenCalledWith(93543, 312);
    expect(crud.traerDataCrud).toHaveBeenCalledWith(
      'auditoria',
      null,
      expect.objectContaining({
        query: `_id:${AUDITORIA_ID},activo:true`,
        populate: 'true',
      }),
    );
  });

  it('dependencia destino de una remisión: es_dependencia_auditoria = false', async () => {
    const { service } = await crearEscenario({ dependenciasPersona: [22] });

    const r = await service.getAlcanceAuditado(PLAN_ID, 93543, 312);

    expect(r.Data).toMatchObject({
      dependencia_ids: [22],
      es_dependencia_auditoria: false,
    });
  });

  it('el plan no existe (404)', async () => {
    const { service } = await crearEscenario({ plan: null });

    await expect(
      service.getAlcanceAuditado(PLAN_ID, 93543, 312),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['plan inválido', 'abc', 93543, 312],
    ['persona inválida', PLAN_ID, 'x', 312],
    ['cargo inválido', PLAN_ID, 93543, 0],
  ])('%s (400)', async (_caso, plan, persona, cargo) => {
    const { service, crud } = await crearEscenario();

    await expect(
      service.getAlcanceAuditado(plan as string, persona, cargo),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(crud.traerDataCrud).not.toHaveBeenCalled();
  });
});
