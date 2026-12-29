import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { GestionAccionesService } from './gestion-acciones.service';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { EjecutorDependenciaService } from '../ejecutor-dependencia/ejecutor-dependencia.service';
import { TipoEvaluacionExternaService } from 'src/shared/services/tipo-evaluacion-externa.service';
import { GestionExternaService } from './gestion-externa.service';
import { environment } from 'src/config/configuration';

const cuerpo = (extra: Record<string, any> = {}) => ({
  habilitar: false,
  usuario_id: 7,
  usuario_rol: 'AUDITOR_EXPERTO',
  ...extra,
});

describe('GestionAccionesService.cambiarCargueAvances (#980)', () => {
  let service: GestionAccionesService;
  let crud: { traerDataCrud: jest.Mock; put: jest.Mock };
  let terceros: { getDependenciasByPersona: jest.Mock };
  // Dos planes aprobados con tipo resoluble (uno en otra vigencia), uno sin tipo y uno sin auditoría
  let accionesPorPlan: Record<string, { _id: string; en_revision: boolean }[]>;
  let consultasAcciones: string[];

  beforeEach(async () => {
    consultasAcciones = [];
    accionesPorPlan = {
      p1: [
        { _id: 'a1', en_revision: true },
        { _id: 'a2', en_revision: false },
      ],
      p2: [
        { _id: 'a3', en_revision: false },
        { _id: 'a4', en_revision: false },
      ],
      p3: [{ _id: 'a5', en_revision: false }], // auditoría sin tipo de evaluación: el listado no la muestra
    };
    crud = {
      traerDataCrud: jest.fn(async (endpoint: string, id: string | null, params: any) => {
        if (endpoint === 'plan-mejoramiento') {
          expect(params.query).not.toContain('vigencia_id'); // todas las vigencias
          expect(params.query).toContain('activo:true');
          return {
            Data: [
              { _id: 'p1', auditoria_id: 'au1', estado_id: 1 },
              { _id: 'p2', auditoria_id: 'au2', estado_id: 1 },
              { _id: 'p3', auditoria_id: 'au3', estado_id: 1 },
              { _id: 'p4', auditoria_id: 'au-no-existe', estado_id: 1 },
            ],
          };
        }
        if (endpoint === 'auditoria') {
          if (id === 'au1' || id === 'au2') return { Data: { tipo_evaluacion_id: 6770 } };
          if (id === 'au3') return { Data: {} }; // sin tipo propio ni padre
          throw new Error('404');
        }
        if (endpoint === 'accion-mejora') {
          consultasAcciones.push(params.query);
          const ids = params.query.split(',')[0].replace('plan_mejoramiento_id__in:', '').split('|');
          return { Data: ids.flatMap((p: string) => accionesPorPlan[p] ?? []) };
        }
        return { Data: [] };
      }),
      put: jest.fn().mockResolvedValue({ Success: true }),
    };
    terceros = {
      getDependenciasByPersona: jest.fn().mockResolvedValue([environment.ID_DEPENDENCIA_OCI]),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GestionAccionesService,
        { provide: AuditoriaCrudService, useValue: crud },
        { provide: TercerosHelperService, useValue: terceros },
        { provide: DominiosService, useValue: {} },
        { provide: EjecutorDependenciaService, useValue: {} },
        // #955: ninguna auditoría de estos datos es externa
        { provide: TipoEvaluacionExternaService, useValue: { getId: jest.fn().mockResolvedValue(9999) } },
        { provide: GestionExternaService, useValue: {} },
      ],
    }).compile();
    service = module.get(GestionAccionesService);
  });

  it('bloquea todas las visibles de todos los planes: solo escribe las que cambian', async () => {
    const res = await service.cambiarCargueAvances(cuerpo({ habilitar: false }));
    // 4 visibles (a1..a4); la de p3 (sin tipo) y las de planes sin auditoría quedan fuera
    expect(res.Data).toEqual({ total: 4, actualizadas: 1 });
    expect(res.Message).toBe('Cargue bloqueado');
    expect(crud.put).toHaveBeenCalledTimes(1);
    expect(crud.put).toHaveBeenCalledWith('accion-mejora', 'a1', { en_revision: false });
    expect(consultasAcciones.join()).not.toContain('p3');
  });

  it('deja en el log quién lo hizo y cuántas acciones cambió', async () => {
    const log = jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);
    await service.cambiarCargueAvances(cuerpo({ habilitar: false }));
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/bloqueado.*usuario 7 \(AUDITOR_EXPERTO\), 1 de 4 acciones/));
  });

  it('habilita todas las visibles, también de otro plan', async () => {
    const res = await service.cambiarCargueAvances(cuerpo({ habilitar: true }));
    expect(res.Data).toEqual({ total: 4, actualizadas: 3 });
    expect(res.Message).toBe('Cargue habilitado');
    const ids = crud.put.mock.calls.map((c) => c[1]).sort();
    expect(ids).toEqual(['a2', 'a3', 'a4']);
    crud.put.mock.calls.forEach((c) => expect(c[2]).toEqual({ en_revision: true }));
  });

  it('es idempotente: repetir el mismo valor no escribe nada', async () => {
    accionesPorPlan.p1 = [{ _id: 'a1', en_revision: false }];
    accionesPorPlan.p2 = [{ _id: 'a3', en_revision: false }];
    const res = await service.cambiarCargueAvances(cuerpo({ habilitar: false }));
    expect(res.Data).toEqual({ total: 2, actualizadas: 0 });
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('sin acciones visibles responde 200 con {0, 0}', async () => {
    accionesPorPlan = {};
    const res = await service.cambiarCargueAvances(cuerpo());
    expect(res.Data).toEqual({ total: 0, actualizadas: 0 });
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('el Jefe de Control Interno se verifica en Terceros', async () => {
    const res = await service.cambiarCargueAvances(
      cuerpo({ usuario_rol: 'JEFE_CONTROL_INTERNO', habilitar: true }),
    );
    expect(terceros.getDependenciasByPersona).toHaveBeenCalledWith(7, environment.CARGO.JEFE_DEPENDENCIA_ID);
    expect(res.Data.actualizadas).toBe(3);
  });

  it('403 si quien dice ser Jefe no es jefe de Control Interno (no escribe)', async () => {
    terceros.getDependenciasByPersona.mockResolvedValue([999999]);
    await expect(
      service.cambiarCargueAvances(cuerpo({ usuario_rol: 'JEFE_CONTROL_INTERNO' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(crud.put).not.toHaveBeenCalled();
  });

  it.each(['AUDITOR', 'JEFE_DEPENDENCIA', undefined, ''])(
    '403 para el rol %p (no escribe ni consulta)',
    async (rol) => {
      await expect(
        service.cambiarCargueAvances(cuerpo({ usuario_rol: rol })),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(crud.put).not.toHaveBeenCalled();
      expect(crud.traerDataCrud).not.toHaveBeenCalled();
    },
  );

  it('400 si habilitar no es booleano o usuario_id no es válido', async () => {
    await expect(
      service.cambiarCargueAvances(cuerpo({ habilitar: 'si' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.cambiarCargueAvances(cuerpo({ usuario_id: 'x' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.cambiarCargueAvances(cuerpo({ usuario_id: -3 })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('si una escritura falla, devuelve las ya cambiadas a su valor anterior y responde 502', async () => {
    crud.put.mockImplementation(async (_e: string, id: string, body: any) => {
      if (id === 'a4' && body.en_revision === true) throw new Error('CRUD caído');
      return { Success: true };
    });
    let error: any;
    try {
      await service.cambiarCargueAvances(cuerpo({ habilitar: true }));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
    // a2 y a3 se habilitaron antes del fallo de a4: se devuelven a false
    const reversiones = crud.put.mock.calls
      .filter((c) => c[2].en_revision === false)
      .map((c) => c[1])
      .sort();
    expect(reversiones).toEqual(['a2', 'a3']);
  });

  it('las escrituras van en lotes de CONCURRENCIA_ESCRITURAS', async () => {
    const tanda = environment.PLAN_MEJORAMIENTO_CARGUE.CONCURRENCIA_ESCRITURAS;
    accionesPorPlan.p1 = Array.from({ length: tanda * 2 + 1 }, (_, i) => ({
      _id: `m${i}`,
      en_revision: false,
    }));
    accionesPorPlan.p2 = [];
    let simultaneas = 0;
    let maxima = 0;
    crud.put.mockImplementation(async () => {
      simultaneas++;
      maxima = Math.max(maxima, simultaneas);
      await new Promise((r) => setTimeout(r, 5));
      simultaneas--;
      return { Success: true };
    });
    const res = await service.cambiarCargueAvances(cuerpo({ habilitar: true }));
    expect(res.Data.actualizadas).toBe(tanda * 2 + 1);
    expect(maxima).toBeLessThanOrEqual(tanda);
  });

  describe('estadoCargueAvances', () => {
    it('cuenta el total y las habilitadas del conjunto visible (mixto)', async () => {
      const res = await service.estadoCargueAvances();
      expect(res.Data).toEqual({ total: 4, habilitadas: 1 }); // a1 habilitada; a5 (sin tipo) no cuenta
      expect(crud.put).not.toHaveBeenCalled();
    });

    it('todas bloqueadas: habilitadas 0', async () => {
      accionesPorPlan.p1 = [{ _id: 'a1', en_revision: false }];
      expect((await service.estadoCargueAvances()).Data).toEqual({ total: 3, habilitadas: 0 });
    });

    it('todas habilitadas: habilitadas = total', async () => {
      accionesPorPlan.p1 = [{ _id: 'a1', en_revision: true }];
      accionesPorPlan.p2 = [{ _id: 'a3', en_revision: true }];
      expect((await service.estadoCargueAvances()).Data).toEqual({ total: 2, habilitadas: 2 });
    });

    it('sin acciones visibles responde {0, 0}', async () => {
      accionesPorPlan = {};
      expect((await service.estadoCargueAvances()).Data).toEqual({ total: 0, habilitadas: 0 });
    });

    it('si el CRUD falla, propaga el error', async () => {
      crud.traerDataCrud.mockRejectedValue(new Error('caído'));
      await expect(service.estadoCargueAvances()).rejects.toBeDefined();
    });
  });
});
