import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { of } from 'rxjs';
import { AccionMejoraService } from './accion-mejora.service';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { environment } from 'src/config/configuration';

const ID_PLAN = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ID_ACCION = 'bbbbbbbbbbbbbbbbbbbbbbbb';
// martes 01/12/2026 00:00 en Bogotá
const APERTURA = '2026-12-01T05:00:00.000Z';

const accionNueva = (extra: Record<string, any> = {}) => ({
  plan_mejoramiento_id: ID_PLAN,
  hallazgo_id: 'cccccccccccccccccccccccc',
  descripcion: 'Actualizar el procedimiento',
  fecha_inicio: '2020-01-01T05:00:00.000Z',
  fecha_fin: '2027-05-31T05:00:00.000Z',
  ...extra,
});

describe('AccionMejoraService: fecha límite de ejecución (#959)', () => {
  let service: AccionMejoraService;
  let crud: { traerDataCrud: jest.Mock; post: jest.Mock; put: jest.Mock };
  let plan: any;
  let accion: any;

  beforeEach(async () => {
    plan = { _id: ID_PLAN, fecha_apertura: APERTURA };
    accion = { _id: ID_ACCION, plan_mejoramiento_id: ID_PLAN };
    crud = {
      traerDataCrud: jest.fn(async (endpoint: string, id: string | null) => {
        if (endpoint === 'plan-mejoramiento')
          return { Data: id === ID_PLAN ? plan : null };
        if (endpoint === 'accion-mejora')
          return { Data: id === ID_ACCION ? accion : null };
        return { Data: [] };
      }),
      post: jest.fn(async (_e: string, datos: any) => ({
        Success: true,
        Status: 201,
        Data: { _id: 'nueva', ...datos },
      })),
      put: jest.fn(async (_e: string, id: string, datos: any) => ({
        Success: true,
        Status: 200,
        Data: { _id: id, ...datos },
      })),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccionMejoraService,
        { provide: AuditoriaCrudService, useValue: crud },
        {
          provide: DominiosService,
          useValue: { getParametros: jest.fn(() => of({ parametros: [] })) },
        },
      ],
    }).compile();
    service = module.get(AccionMejoraService);
  });

  describe('crear', () => {
    it('crea la acción y fija la fecha de inicio con la apertura del plan, ignorando la enviada', async () => {
      const respuesta = await service.crear(accionNueva());

      expect(crud.post).toHaveBeenCalledWith(
        'accion-mejora',
        expect.objectContaining({ fecha_inicio: APERTURA }),
      );
      expect(respuesta.Data.fecha_inicio).toBe(APERTURA);
    });

    it('acepta la frontera: la fecha límite exactamente 12 meses después del inicio', async () => {
      await expect(
        service.crear(accionNueva({ fecha_fin: '2027-12-01T05:00:00.000Z' })),
      ).resolves.toBeDefined();
    });

    it('acepta la fecha límite igual al día de inicio', async () => {
      await expect(
        service.crear(accionNueva({ fecha_fin: APERTURA })),
      ).resolves.toBeDefined();
    });

    it('rechaza un día después de los 12 meses, sin escribir', async () => {
      await expect(
        service.crear(accionNueva({ fecha_fin: '2027-12-02T05:00:00.000Z' })),
      ).rejects.toThrow(/12 meses/);
      expect(crud.post).not.toHaveBeenCalled();
    });

    it('rechaza una fecha límite anterior al inicio del plan', async () => {
      await expect(
        service.crear(accionNueva({ fecha_fin: '2026-11-30T05:00:00.000Z' })),
      ).rejects.toThrow(/anterior al inicio/);
      expect(crud.post).not.toHaveBeenCalled();
    });

    it('exige la fecha límite', async () => {
      await expect(
        service.crear(accionNueva({ fecha_fin: undefined })),
      ).rejects.toThrow(/obligatoria/);
    });

    it('exige un plan_mejoramiento_id válido', async () => {
      await expect(
        service.crear(accionNueva({ plan_mejoramiento_id: undefined })),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.crear(accionNueva({ plan_mejoramiento_id: 'xyz' })),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza un plan inexistente', async () => {
      await expect(
        service.crear(
          accionNueva({ plan_mejoramiento_id: 'dddddddddddddddddddddddd' }),
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('rechaza un plan que aún no tiene fecha de inicio', async () => {
      plan.fecha_apertura = undefined;
      await expect(service.crear(accionNueva())).rejects.toThrow(
        /aún no tiene fecha de inicio/,
      );
      expect(crud.post).not.toHaveBeenCalled();
    });

    it('responde 502 si el CRUD falla', async () => {
      crud.post.mockRejectedValueOnce(new Error('CRUD caído'));
      await expect(service.crear(accionNueva())).rejects.toMatchObject({
        status: 502,
      });
    });
  });

  describe('actualizar', () => {
    it('rechaza un id que no es ObjectId', async () => {
      await expect(service.actualizar('abc', accionNueva())).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rechaza una acción inexistente', async () => {
      await expect(
        service.actualizar('eeeeeeeeeeeeeeeeeeeeeeee', accionNueva()),
      ).rejects.toThrow(NotFoundException);
    });

    it('valida la fecha límite contra el plan de la acción y fija el inicio', async () => {
      await service.actualizar(ID_ACCION, {
        fecha_fin: '2027-12-01T05:00:00.000Z',
        descripcion: 'ajuste',
      });
      expect(crud.put).toHaveBeenCalledWith('accion-mejora', ID_ACCION, {
        fecha_fin: '2027-12-01T05:00:00.000Z',
        descripcion: 'ajuste',
        fecha_inicio: APERTURA,
      });
    });

    it('rechaza la fecha límite fuera de rango sin escribir', async () => {
      await expect(
        service.actualizar(ID_ACCION, {
          fecha_fin: '2027-12-02T05:00:00.000Z',
        }),
      ).rejects.toThrow(/12 meses/);
      expect(crud.put).not.toHaveBeenCalled();
    });

    it('entiende el plan de la acción aunque el CRUD lo devuelva poblado', async () => {
      accion.plan_mejoramiento_id = { _id: ID_PLAN };
      await expect(
        service.actualizar(ID_ACCION, {
          fecha_fin: '2027-05-31T05:00:00.000Z',
        }),
      ).resolves.toBeDefined();
    });

    it('sin fecha_fin reenvía los campos editables y no exige la fecha de inicio del plan', async () => {
      // El plan se lee para saber si es externo (#955), pero su fecha de inicio no condiciona la edición
      plan.fecha_apertura = undefined;
      await service.actualizar(ID_ACCION, { causa: 'Nueva causa' });
      expect(crud.put).toHaveBeenCalledWith('accion-mejora', ID_ACCION, {
        causa: 'Nueva causa',
      });
    });

    it('responde 502 si el CRUD falla', async () => {
      crud.put.mockRejectedValueOnce(new Error('CRUD caído'));
      await expect(
        service.actualizar(ID_ACCION, { causa: 'Nueva causa' }),
      ).rejects.toMatchObject({ status: 502 });
    });

    it('descarta lo que el formulario no edita (estado, activo, numeración, cargue)', async () => {
      await service.actualizar(ID_ACCION, {
        causa: 'Nueva causa',
        estado_id: 1,
        activo: false,
        en_revision: true,
        no_accion: '2026-1-1-1',
        creado_por_id: 9,
      } as any);
      expect(crud.put).toHaveBeenCalledWith('accion-mejora', ID_ACCION, {
        causa: 'Nueva causa',
      });
    });

    it('rechaza una petición sin campos editables', async () => {
      await expect(
        service.actualizar(ID_ACCION, { activo: false, estado_id: 1 } as any),
      ).rejects.toThrow(/campos editables/);
      expect(crud.put).not.toHaveBeenCalled();
    });
  });

  describe('crear: campos que decide el MID', () => {
    it('fija el estado inicial y activo, sin aceptar los del cliente', async () => {
      await service.crear(
        accionNueva({
          estado_id: 999,
          activo: false,
          no_accion: '2026-1-1-1',
        }),
      );
      const enviado = crud.post.mock.calls[0][1];
      expect(enviado).not.toHaveProperty('no_accion');
      expect(enviado.activo).toBe(true);
      expect(enviado.estado_id).toBe(
        environment.ACCION_MEJORA_ESTADO.PENDIENTE_REVISION,
      );
    });

    it('conserva lo que sí llena el formulario', async () => {
      await service.crear(
        accionNueva({
          en_revision: true,
          creado_por_id: 7,
          creado_por_rol: 'AUDITOR',
        }),
      );
      expect(crud.post.mock.calls[0][1]).toMatchObject({
        plan_mejoramiento_id: ID_PLAN,
        hallazgo_id: 'cccccccccccccccccccccccc',
        descripcion: 'Actualizar el procedimiento',
        en_revision: true,
        creado_por_id: 7,
        creado_por_rol: 'AUDITOR',
      });
    });
  });
});
