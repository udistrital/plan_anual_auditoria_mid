import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { of } from 'rxjs';
import request from 'supertest';
import { environment } from 'src/config/configuration';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { ParametrosService } from 'src/shared/services/parametros.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { EjecutorDependenciaService } from '../ejecutor-dependencia/ejecutor-dependencia.service';
import { TableroPlanMejoramientoController } from './tablero-plan-mejoramiento.controller';
import { TableroPlanMejoramientoService } from './tablero-plan-mejoramiento.service';

const P1 = 'a'.repeat(24);
const P2 = 'b'.repeat(24);
const BASE = '/tablero-plan-mejoramiento';

const plan = (id: string, extra: object = {}) => ({
  _id: id,
  origen: 'INTERNA',
  auditoria_id: `aud-${id}`,
  estado_auditoria_id: environment.AUDITORIA_ESTADO.APROBADO_INFORME_FINAL_JEFE,
  estado_id: environment.PLAN_MEJORAMIENTO_ESTADO.APROBADO_PLAN_MEJORAMIENTO,
  fuente: null,
  tipo_evaluacion_id: 6770,
  codigo: '7',
  nombre: 'Contratos',
  dependencia_ids: [10],
  auditores: [{ auditor_id: 5, lider: true }],
  auditores_auditoria: [],
  ...extra,
});
const accion = (id: string, planId: string, dependencia: number) => ({
  _id: id,
  plan_mejoramiento_id: planId,
  no_accion: id,
  descripcion: 'x',
  tipo_id: 2,
  fecha_inicio: null,
  fecha_fin: '2020-01-01T00:00:00Z',
  estado_id: 7161,
  en_revision: false,
  responsables: [{ dependencia_id: dependencia, lider: true }],
  total_soportes: 0,
  calificacion: null,
});

const planes = [
  plan(P1),
  plan(P2, { origen: 'EXTERNA', auditores: [{ auditor_id: 6, lider: true }] }),
];
const acciones = [accion('1', P1, 10), accion('2', P2, 20)];

describe('TableroPlanMejoramientoController (#985)', () => {
  let app: INestApplication;
  let crud: { traerDataCrud: jest.Mock };
  let parametros: { get: jest.Mock };

  beforeEach(async () => {
    crud = {
      traerDataCrud: jest.fn(async (endpoint: string, _id: null, q: any) => {
        if (endpoint === 'plan-mejoramiento-estado') {
          return {
            Data: [
              {
                estado_id: 1,
                usuario_id: 5,
                usuario_rol: 'AUDITOR',
                fecha_ejecucion_estado: '2026-01-01',
              },
              {
                estado_id: 2,
                usuario_id: 5,
                usuario_rol: 'AUDITOR',
                fecha_ejecucion_estado: '2026-02-01',
              },
            ],
          };
        }
        const de = (id: string) => !q.plan_id || q.plan_id === id;
        return {
          Data: {
            planes: planes.filter((p) => de(p._id)),
            acciones: acciones.filter((a) => de(a.plan_mejoramiento_id)),
          },
        };
      }),
    };
    parametros = {
      get: jest.fn().mockResolvedValue({
        Data: [
          {
            Id: 100,
            Nombre: 'Auditoría Interna',
            CodigoAbreviacion: 'F_AUD_INT',
          },
          {
            Id: 200,
            Nombre: 'Auditoría Externa',
            CodigoAbreviacion: 'F_AUD_EXT',
          },
        ],
      }),
    };
    const modulo = await Test.createTestingModule({
      controllers: [TableroPlanMejoramientoController],
      providers: [
        TableroPlanMejoramientoService,
        { provide: AuditoriaCrudService, useValue: crud },
        { provide: ParametrosService, useValue: parametros },
        {
          provide: TercerosHelperService,
          useValue: {
            getTerceroById: async (id: string) => ({
              NombreCompleto: `Persona ${id}`,
            }),
            getDependenciasByPersona: async (persona: number) =>
              persona === 1 ? [10] : [],
          },
        },
        {
          provide: DominiosService,
          useValue: {
            getDependencias: () =>
              of({ parametros: [{ Id: 10, Nombre: 'Compras' }] }),
            getParametros: () =>
              of({ parametros: [{ Id: 6770, Nombre: 'Interna' }] }),
          },
        },
        {
          provide: EjecutorDependenciaService,
          useValue: { getPlanIdsDeEjecutor: async () => [P2] },
        },
      ],
    }).compile();
    app = modulo.createNestApplication();
    await app.init();
  });
  afterEach(() => app.close());

  const get = (ruta: string) => request(app.getHttpServer()).get(BASE + ruta);

  it.each([
    ['general', '/general/acciones', ['1', '2']],
    ['auditor', '/auditor/acciones/5', ['1']],
    ['dependencia', '/auditado/acciones/1/312', ['1']],
    ['persona sin dependencias', '/auditado/acciones/9/312', []],
    ['ejecutor', '/ejecutor/acciones/8', ['2']],
  ])('alcance %s', async (_n, ruta, esperado) => {
    const { body } = await get(`${ruta}?vigencia-id=1`).expect(200);
    expect(body.Data.items.map((a: any) => a.accion_id)).toEqual(esperado);
    expect(body.Data.total).toBe(esperado.length);
  });

  it('el rol auditor y el auditado no amplían su alcance con filtros', async () => {
    const auditor = await get('/auditor/acciones/5?vigencia-id=1&auditor-id=6');
    expect(auditor.body.Data.items.map((a: any) => a.accion_id)).toEqual(['1']);
    const dependencia = await get(
      '/auditado/acciones/1/312?vigencia-id=1&dependencia-id=20',
    );
    expect(dependencia.body.Data.items.map((a: any) => a.accion_id)).toEqual([
      '1',
    ]);
  });

  it('un plan sin fuente toma la de su origen', async () => {
    const { body } = await get(
      '/general/planes?vigencia-id=1&fuente-id=200',
    ).expect(200);
    expect(body.Data.items).toHaveLength(1);
    expect(body.Data.items[0]).toMatchObject({
      plan_id: P2,
      fuente: { id: 200, nombre: 'Auditoría Externa' },
      acciones_vencidas: 1,
    });
  });

  it('resumen y seguimiento comparten una sola consulta al CRUD', async () => {
    const [resumen, seguimiento] = await Promise.all([
      get('/general/resumen?vigencia-id=1').expect(200),
      get('/general/seguimiento?vigencia-id=1').expect(200),
    ]);
    expect(resumen.body.Data.acciones.total).toBe(2);
    expect(resumen.body.Data.opciones.dependencias).toEqual([
      { id: 10, nombre: 'Compras' },
      { id: 20, nombre: 'Dependencia 20' },
    ]);
    expect(seguimiento.body.Data).toMatchObject({ avance_por: 'DEPENDENCIA' });
    expect(crud.traerDataCrud).toHaveBeenCalledTimes(1);
  });

  it('la dependencia y el ejecutor ven el avance por plan', async () => {
    const { body } = await get('/ejecutor/seguimiento/8?vigencia-id=1').expect(
      200,
    );
    expect(body.Data.avance_por).toBe('PLAN');
    expect(body.Data.avance[0]).toMatchObject({
      id: P2,
      nombre: '7 · Contratos',
    });
  });

  it('un fallo del CRUD responde error y no queda en caché', async () => {
    crud.traerDataCrud.mockRejectedValueOnce(new Error('caído'));
    await get('/general/resumen?vigencia-id=1').expect(500);
    await get('/general/resumen?vigencia-id=1').expect(200);
  });

  describe('detalle del plan', () => {
    it('trae acciones y trazabilidad, de la más reciente a la más antigua', async () => {
      const { body } = await get(`/auditor/detalle-plan/5/${P1}`).expect(200);
      expect(body.Data.acciones).toHaveLength(1);
      expect(body.Data.acciones[0].auditor_plan_asignado).toBe(true);
      expect(body.Data.trazabilidad.map((t: any) => t.estado_id)).toEqual([
        2, 1,
      ]);
      expect(body.Data.trazabilidad[0]).toMatchObject({
        usuario: 'Persona 5',
        rol: 'Auditor',
      });
    });
    it('responde 403 fuera del alcance, 404 si no existe y 400 si el id es inválido', async () => {
      await get(`/auditor/detalle-plan/5/${P2}`).expect(403);
      await get(`/auditado/detalle-plan/1/312/${P2}`).expect(403);
      await get(`/ejecutor/detalle-plan/8/${P1}`).expect(403);
      await get(`/general/detalle-plan/${'c'.repeat(24)}`).expect(404);
      await get('/general/detalle-plan/x').expect(400);
    });
  });

  it.each([
    '',
    '?vigencia-id=abc',
    '?vigencia-id=1&vigencia-id=2',
    '?vigencia-id=1&fuente-id=1,x',
    '?vigencia-id=1&estado-plan=OTRO',
    '?vigencia-id=1&estado-accion=OTRO',
    '?vigencia-id=1&incluir-apoyo=si',
    '?vigencia-id=1&vence-desde=2026-02-30',
    '?vigencia-id=1&vence-desde=2026-02-02&vence-hasta=2026-02-01',
    '?vigencia-id=1&semaforo=ROJO',
    '?vigencia-id=1&mes=2026-13',
    '?vigencia-id=1&plan-id=x',
    '?vigencia-id=1&limit=101',
    '?vigencia-id=1&limit=0',
    '?vigencia-id=1&offset=-1',
  ])('400 sin consultar el CRUD: "%s"', async (q) => {
    await get(`/general/acciones${q}`).expect(400);
    expect(crud.traerDataCrud).not.toHaveBeenCalled();
  });
});
