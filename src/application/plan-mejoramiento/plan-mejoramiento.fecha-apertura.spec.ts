import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { of } from 'rxjs';
import { PlanMejoramientoService } from './plan-mejoramiento.service';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { environment } from 'src/config/configuration';

const ESTADO = environment.PLAN_MEJORAMIENTO_ESTADO;
const ID_PLAN = 'aaaaaaaaaaaaaaaaaaaaaaaa';
// martes 01/12/2026 00:00 en Bogotá
const NUEVO_INICIO = '2026-12-01T05:00:00.000Z';

/** Guarda del #979: comprueba que nadie esté generando el documento antes de escribir */
const GUARDA = 'plan-mejoramiento/confirmaciones-retiro';

const cuerpo = (extra: Record<string, any> = {}) => ({
  fecha_apertura: NUEVO_INICIO,
  usuario_id: 77,
  usuario_rol: 'JEFE_CONTROL_INTERNO',
  ...extra,
});

describe('PlanMejoramientoService.actualizarFechaApertura (#959)', () => {
  let service: PlanMejoramientoService;
  let crud: { traerDataCrud: jest.Mock; put: jest.Mock; post: jest.Mock };
  let terceros: { getDependenciasByPersona: jest.Mock };
  let plan: any;
  let acciones: any[];

  beforeEach(async () => {
    plan = {
      _id: ID_PLAN,
      estado_id: ESTADO.CREANDO_PLAN_MEJORAMIENTO,
      fecha_apertura: '2026-11-25T05:00:00.000Z',
    };
    acciones = [
      {
        _id: 'a1',
        fecha_inicio: '2026-11-25T05:00:00.000Z',
        fecha_fin: '2027-05-24T05:00:00.000Z',
      },
      {
        _id: 'a2',
        fecha_inicio: '2026-11-25T05:00:00.000Z',
        fecha_fin: '2027-06-01T05:00:00.000Z',
      },
    ];
    crud = {
      traerDataCrud: jest.fn(async (endpoint: string, id: string | null) => {
        if (endpoint === 'plan-mejoramiento')
          return { Data: id === ID_PLAN ? plan : null };
        if (endpoint === 'accion-mejora') return { Data: acciones };
        return { Data: [] };
      }),
      put: jest.fn(async (_recurso: string, _id: string, datos: any) => ({
        Success: true,
        Data: { ...plan, ...datos },
      })),
      post: jest.fn(),
    };
    terceros = {
      getDependenciasByPersona: jest
        .fn()
        .mockResolvedValue([environment.ID_DEPENDENCIA_OCI]),
    };

    const module: TestingModule = await Test.createTestingModule({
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
    service = module.get(PlanMejoramientoService);
  });

  describe('permisos', () => {
    it.each([
      'AUDITOR',
      'AUDITOR_EXPERTO',
      'JEFE_DEPENDENCIA',
      'ADMIN_SISIFO',
      undefined,
    ])('rechaza el rol %s sin consultar ni escribir nada', async (rol) => {
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo({ usuario_rol: rol })),
      ).rejects.toThrow(ForbiddenException);
      expect(crud.put).not.toHaveBeenCalled();
      expect(crud.traerDataCrud).not.toHaveBeenCalled();
    });

    it('rechaza a quien dice ser JEFE_CONTROL_INTERNO pero no es jefe de la dependencia OCI', async () => {
      terceros.getDependenciasByPersona.mockResolvedValue([5, 9]);
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).rejects.toThrow(ForbiddenException);
      expect(crud.put).not.toHaveBeenCalled();
    });

    it('consulta el cargo de jefe de dependencia del usuario', async () => {
      await service.actualizarFechaApertura(ID_PLAN, cuerpo());
      expect(terceros.getDependenciasByPersona).toHaveBeenCalledWith(
        77,
        environment.CARGO.JEFE_DEPENDENCIA_ID,
      );
    });
  });

  describe('validación de la petición', () => {
    it('rechaza un id de plan que no es ObjectId', async () => {
      await expect(
        service.actualizarFechaApertura('abc', cuerpo()),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza una fecha ausente o inválida', async () => {
      await expect(
        service.actualizarFechaApertura(
          ID_PLAN,
          cuerpo({ fecha_apertura: undefined }),
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.actualizarFechaApertura(
          ID_PLAN,
          cuerpo({ fecha_apertura: 'pronto' }),
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza un usuario_id inválido', async () => {
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo({ usuario_id: 'x' })),
      ).rejects.toThrow(BadRequestException);
    });

    it('rechaza un plan inexistente', async () => {
      await expect(
        service.actualizarFechaApertura('bbbbbbbbbbbbbbbbbbbbbbbb', cuerpo()),
      ).rejects.toThrow(NotFoundException);
    });

    it('rechaza un día no hábil (sábado y festivo)', async () => {
      // sábado 05/12/2026 y viernes 25/12/2026 (Navidad)
      for (const fecha of [
        '2026-12-05T05:00:00.000Z',
        '2026-12-25T05:00:00.000Z',
      ]) {
        await expect(
          service.actualizarFechaApertura(
            ID_PLAN,
            cuerpo({ fecha_apertura: fecha }),
          ),
        ).rejects.toThrow(/día hábil/);
      }
      expect(crud.put).not.toHaveBeenCalled();
    });
  });

  describe('estado del plan', () => {
    it.each([
      ['sin plan', ESTADO.SIN_PLAN_MEJORAMIENTO],
      ['creando', ESTADO.CREANDO_PLAN_MEJORAMIENTO],
      ['rechazado', ESTADO.RECHAZADO_PLAN_MEJORAMIENTO],
    ])('permite el cambio con el plan %s', async (_nombre, estado) => {
      plan.estado_id = estado;
      const respuesta = await service.actualizarFechaApertura(
        ID_PLAN,
        cuerpo(),
      );
      expect(respuesta.Status).toBe(HttpStatus.OK);
    });

    it.each([
      // #979: desde que empieza la firma el PDF quedaría con otra fecha
      ['en firma de dependencias', ESTADO.FIRMA_DEPENDENCIAS_PLAN_MEJORAMIENTO],
      ['en revisión', ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR],
      ['aprobado', ESTADO.APROBADO_PLAN_MEJORAMIENTO],
      ['finalizado', ESTADO.FIN_PLAN_MEJORAMIENTO],
    ])('responde 409 con el plan %s', async (_nombre, estado) => {
      plan.estado_id = estado;
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).rejects.toThrow(ConflictException);
      expect(crud.put).not.toHaveBeenCalled();
    });
  });

  describe('rango de la fecha límite de las acciones', () => {
    it('acepta la frontera: una acción que termina justo a los 12 meses del nuevo inicio', async () => {
      acciones[0].fecha_fin = '2027-12-01T05:00:00.000Z';
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).resolves.toBeDefined();
    });

    it('rechaza sin escribir si alguna acción pasaría de los 12 meses, y la nombra', async () => {
      acciones[1].fecha_fin = '2027-12-02T05:00:00.000Z';
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).rejects.toThrow(/a2/);
      expect(crud.put).not.toHaveBeenCalled();
    });

    it('rechaza sin escribir si una acción terminaría antes del nuevo inicio', async () => {
      // el inicio se adelanta más allá de la fecha límite de la acción
      acciones[0].fecha_fin = '2026-11-30T05:00:00.000Z';
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).rejects.toThrow(/a1/);
      expect(crud.put).not.toHaveBeenCalled();
    });
  });

  describe('fecha fin y turno del plan (#979)', () => {
    it('rechaza sin escribir si la fecha fin del plan pasaría de 12 meses desde el nuevo inicio', async () => {
      plan.fecha_fin = '2027-11-30T05:00:00.000Z';
      // nuevo inicio 01/12/2026: el tope es 01/12/2027, pero el inicio anterior (25/11) lo admitía
      await expect(
        service.actualizarFechaApertura(
          ID_PLAN,
          cuerpo({ fecha_apertura: '2026-11-30T05:00:00.000Z' }),
        ),
      ).resolves.toMatchObject({ Status: HttpStatus.OK });

      crud.put.mockClear();
      plan.fecha_fin = '2026-11-30T05:00:00.000Z';
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).rejects.toThrow(/fecha fin del plan/);
      expect(crud.put).not.toHaveBeenCalled();
    });

    it('comprueba el turno antes de escribir y no escribe si alguien genera el documento', async () => {
      crud.put.mockRejectedValueOnce({
        response: {
          status: 409,
          data: {
            Message: 'Otra dependencia tiene el turno',
            Data: { motivo: 'turno' },
          },
        },
      });
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).rejects.toThrow(ConflictException);
      expect(crud.put.mock.calls).toEqual([
        [
          GUARDA,
          ID_PLAN,
          { dependencia_ids: [], estados_permitidos: expect.any(Array) },
        ],
      ]);
    });
  });

  describe('escrituras', () => {
    /** Escrituras del cambio, sin la guarda del turno */
    const escrituras = () =>
      crud.put.mock.calls.filter((llamada) => llamada[0] !== GUARDA);

    it('actualiza el plan y la fecha de inicio de cada acción, en ese orden', async () => {
      const respuesta = await service.actualizarFechaApertura(
        ID_PLAN,
        cuerpo(),
      );

      expect(crud.put.mock.calls[0][0]).toBe(GUARDA);
      expect(escrituras()).toEqual([
        ['plan-mejoramiento', ID_PLAN, { fecha_apertura: NUEVO_INICIO }],
        ['accion-mejora', 'a1', { fecha_inicio: NUEVO_INICIO }],
        ['accion-mejora', 'a2', { fecha_inicio: NUEVO_INICIO }],
      ]);
      expect(respuesta).toMatchObject({ Success: true, Status: HttpStatus.OK });
    });

    it('repetir la misma petición no cambia el resultado', async () => {
      await service.actualizarFechaApertura(ID_PLAN, cuerpo());
      await service.actualizarFechaApertura(ID_PLAN, cuerpo());
      expect(escrituras()).toHaveLength(6);
    });

    it('si falla el plan no toca las acciones', async () => {
      crud.put
        .mockResolvedValueOnce({ Success: true }) // guarda
        .mockRejectedValueOnce(new Error('CRUD caído'));
      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_GATEWAY,
      });
      expect(escrituras()).toHaveLength(1);
    });

    it('si falla una acción revierte el plan y las acciones ya cambiadas', async () => {
      crud.put
        .mockResolvedValueOnce({ Success: true }) // guarda
        .mockResolvedValueOnce({ Success: true }) // plan
        .mockResolvedValueOnce({ Success: true }) // a1
        .mockRejectedValueOnce(new Error('CRUD caído')); // a2

      await expect(
        service.actualizarFechaApertura(ID_PLAN, cuerpo()),
      ).rejects.toBeInstanceOf(HttpException);

      expect(escrituras().slice(3)).toEqual([
        [
          'plan-mejoramiento',
          ID_PLAN,
          { fecha_apertura: '2026-11-25T05:00:00.000Z' },
        ],
        ['accion-mejora', 'a1', { fecha_inicio: '2026-11-25T05:00:00.000Z' }],
      ]);
    });
  });
});
