import { BadRequestException, ConflictException } from '@nestjs/common';
import { AccionMejoraService } from './accion-mejora.service';

const PLAN = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ACCION = 'cccccccccccccccccccccccc';
const GUARDA = 'plan-mejoramiento/confirmaciones-retiro';

describe('AccionMejoraService - fecha fin y checks del plan (#979)', () => {
  let servicio: AccionMejoraService;
  let crud: { traerDataCrud: jest.Mock; post: jest.Mock; put: jest.Mock };
  let plan: any;

  beforeEach(() => {
    plan = {
      _id: PLAN,
      fecha_apertura: '2026-12-01T05:00:00.000Z',
      fecha_fin: '2027-06-30T05:00:00.000Z',
    };
    crud = {
      traerDataCrud: jest.fn(async (endpoint: string) => {
        if (endpoint === 'plan-mejoramiento') return { Data: plan };
        if (endpoint === 'accion-mejora')
          return { Data: { _id: ACCION, plan_mejoramiento_id: PLAN } };
        if (endpoint === 'responsable-accion') {
          return {
            Data: [
              { dependencia_id: 10, dependencia_lider: true },
              { dependencia_id: 20, dependencia_lider: false },
            ],
          };
        }
        return { Data: [] };
      }),
      post: jest.fn().mockResolvedValue({ Data: { _id: ACCION } }),
      put: jest.fn().mockResolvedValue({ Data: {} }),
    };
    servicio = new AccionMejoraService(crud as any, {} as any);
  });

  const crear = (fechaFin: string) =>
    servicio.crear({
      plan_mejoramiento_id: PLAN,
      hallazgo_id: 'h1',
      fecha_fin: fechaFin,
    } as any);

  it('no crea una acción que termina después de la fecha fin del plan', async () => {
    await expect(crear('2027-07-01T05:00:00.000Z')).rejects.toThrow(
      /posterior a la fecha fin del plan/,
    );
    expect(crud.post).not.toHaveBeenCalled();
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('crea solo después de comprobar que el plan se puede editar', async () => {
    await crear('2027-06-30T05:00:00.000Z');
    expect(crud.put).toHaveBeenCalledWith(GUARDA, PLAN, {
      dependencia_ids: [],
      estados_permitidos: expect.any(Array),
    });
    expect(crud.put.mock.invocationCallOrder[0]).toBeLessThan(
      crud.post.mock.invocationCallOrder[0],
    );
  });

  it('no crea si el plan está en firma o alguien tiene el turno', async () => {
    crud.put.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { Message: 'x', Data: { motivo: 'estado' } },
      },
    });
    await expect(crear('2027-06-30T05:00:00.000Z')).rejects.toThrow(
      ConflictException,
    );
    expect(crud.post).not.toHaveBeenCalled();
  });

  it('al editar quita el check de las dependencias que lideran la acción, no el de las de apoyo', async () => {
    await servicio.actualizar(ACCION, { meta: '100%' } as any);
    expect(crud.put.mock.calls[0]).toEqual([
      GUARDA,
      PLAN,
      { dependencia_ids: [10], estados_permitidos: expect.any(Array) },
    ]);
    expect(crud.put.mock.calls[1]).toEqual([
      'accion-mejora',
      ACCION,
      { meta: '100%' },
    ]);
  });

  it('externas: crear o editar quita el check de las dependencias del hallazgo (#955)', async () => {
    plan.auditoria_externa_id = 'eeeeeeeeeeeeeeeeeeeeeeee';
    const base = crud.traerDataCrud.getMockImplementation()!;
    crud.traerDataCrud.mockImplementation(
      async (endpoint: string, id: string) => {
        if (endpoint === 'auditoria-externa-hallazgo')
          return { Data: { _id: id, dependencia_id: [30] } };
        if (endpoint === 'accion-mejora')
          return {
            Data: {
              _id: ACCION,
              plan_mejoramiento_id: PLAN,
              hallazgo_id: { _id: 'h1' },
            },
          };
        return base(endpoint, id);
      },
    );
    await crear('2027-06-30T05:00:00.000Z');
    expect(crud.put.mock.calls[0][2].dependencia_ids).toEqual([30]);

    crud.put.mockClear();
    await servicio.actualizar(ACCION, { meta: '100%' } as any);
    expect(crud.put.mock.calls[0][2].dependencia_ids).toEqual([10, 30]);
  });

  it('valida la nueva fecha límite contra la fecha fin del plan al editar', async () => {
    await expect(
      servicio.actualizar(ACCION, {
        fecha_fin: '2027-07-15T05:00:00.000Z',
      } as any),
    ).rejects.toThrow(BadRequestException);
    expect(crud.put).not.toHaveBeenCalled();
  });
});
