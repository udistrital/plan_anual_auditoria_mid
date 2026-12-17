import { Test, TestingModule } from '@nestjs/testing';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { TipoEvaluacionExternaService } from 'src/shared/services/tipo-evaluacion-externa.service';
import { EjecutorDependenciaService } from '../ejecutor-dependencia/ejecutor-dependencia.service';
import { GestionAccionesService } from './gestion-acciones.service';
import { GestionExternaService } from './gestion-externa.service';

const EXTERNA_ID = 6773;

/** Fila mínima con los campos que usan el filtrado y el resumen. */
const fila = (grupo: string, extra: object = {}) => ({
  accion_id: 'ac1',
  plan_mejoramiento_id: 'p1',
  auditoria_id: 'ae1',
  no_auditoria: 'CB-001',
  nombre_auditoria: 'Auditoría externa',
  tipo_evaluacion_nombre: 'Auditoría Externa',
  no_hallazgo: '1.1',
  descripcion_hallazgo: 'Hallazgo',
  no_accion: 'A1',
  tipo_accion_nombre: 'Correctiva',
  descripcion_accion: 'Acción',
  dependencia_lider: 'Oficina A',
  dependencias_apoyo: [],
  auditores_plan: [],
  fecha_inicio: null,
  fecha_fin: null,
  en_revision: grupo === 'CARGUE_ABIERTO',
  total_soportes: 0,
  calificacion: null,
  fecha_calificacion: null,
  grupo,
  eficaz: false,
  en_riesgo: false,
  dias_para_vencer: null,
  auditor_plan_asignado: false,
  ...extra,
});

describe('GestionAccionesService (desvío a auditoría externa)', () => {
  let service: GestionAccionesService;
  const construirFilas = jest.fn();
  const traerDataCrud = jest.fn();

  beforeEach(async () => {
    construirFilas.mockReset();
    traerDataCrud.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GestionAccionesService,
        { provide: AuditoriaCrudService, useValue: { traerDataCrud } },
        {
          provide: TercerosHelperService,
          useValue: {
            // El flujo interno (tipo interno) resuelve dependencias; vacío = sin acciones.
            getDependenciasByPersona: jest.fn().mockResolvedValue([]),
          },
        },
        { provide: DominiosService, useValue: {} },
        {
          provide: EjecutorDependenciaService,
          useValue: { getPlanIdsDeEjecutor: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: TipoEvaluacionExternaService,
          useValue: { getId: jest.fn().mockResolvedValue(EXTERNA_ID) },
        },
        { provide: GestionExternaService, useValue: { construirFilas } },
      ],
    }).compile();

    service = module.get(GestionAccionesService);
  });

  it('con tipo externo delega en GestionExternaService y no consulta el flujo interno', async () => {
    construirFilas.mockResolvedValue([
      fila('CARGUE_ABIERTO'),
      fila('CALIFICADAS', { accion_id: 'ac2', calificacion: 90, eficaz: true }),
    ]);

    const res = await service.getAllAuditado(10, 312, {
      vigencia_id: '1',
      tipo_evaluacion_id: String(EXTERNA_ID),
    });

    // Delega al servicio externo con el alcance del auditado
    expect(construirFilas).toHaveBeenCalledWith(
      { vigencia_id: 1, tipo_evaluacion_id: EXTERNA_ID },
      { tipo: 'auditado', personaId: 10, cargoId: 312 },
    );
    // El flujo interno (consultas al CRUD) no se usa para externas
    expect(traerDataCrud).not.toHaveBeenCalled();
    expect(res.Data).toHaveLength(2);
    expect(res.MetaData.Count).toBe(2);
  });

  it('el resumen externo cuenta las filas por grupo', async () => {
    construirFilas.mockResolvedValue([
      fila('CARGUE_ABIERTO'),
      fila('CALIFICADAS', { accion_id: 'ac2', calificacion: 90, eficaz: true }),
      fila('EN_REVISION', { accion_id: 'ac3', total_soportes: 1 }),
    ]);

    const { Data } = await service.getResumenAuditado(10, 312, {
      vigencia_id: '1',
      tipo_evaluacion_id: String(EXTERNA_ID),
    });

    expect(Data.total).toBe(3);
    expect(Data.cargue_abierto).toBe(1);
    expect(Data.calificadas).toBe(1);
    expect(Data.en_revision).toBe(1);
    expect(Data.eficaces).toBe(1);
  });

  it('con tipo interno NO delega al servicio externo', async () => {
    traerDataCrud.mockResolvedValue({ Data: [] });

    await service.getAllAuditado(10, 312, {
      vigencia_id: '1',
      tipo_evaluacion_id: '6770',
    });

    expect(construirFilas).not.toHaveBeenCalled();
  });
});

describe('GestionAccionesService (tipo externo = 0, sin parámetro A_EXT)', () => {
  let service: GestionAccionesService;
  const construirFilas = jest.fn().mockResolvedValue([]);

  beforeEach(async () => {
    construirFilas.mockClear();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GestionAccionesService,
        { provide: AuditoriaCrudService, useValue: { traerDataCrud: jest.fn() } },
        {
          provide: TercerosHelperService,
          useValue: { getDependenciasByPersona: jest.fn().mockResolvedValue([]) },
        },
        { provide: DominiosService, useValue: {} },
        {
          provide: EjecutorDependenciaService,
          useValue: { getPlanIdsDeEjecutor: jest.fn().mockResolvedValue([]) },
        },
        {
          // Sin el parámetro, el id externo resuelto es 0.
          provide: TipoEvaluacionExternaService,
          useValue: { getId: jest.fn().mockResolvedValue(0) },
        },
        { provide: GestionExternaService, useValue: { construirFilas } },
      ],
    }).compile();
    service = module.get(GestionAccionesService);
  });

  it('trata tipo_evaluacion_id 0 como externo y delega al servicio externo', async () => {
    await service.getAllAuditado(10, 312, {
      vigencia_id: '7087',
      tipo_evaluacion_id: '0',
    });

    expect(construirFilas).toHaveBeenCalledWith(
      { vigencia_id: 7087, tipo_evaluacion_id: 0 },
      { tipo: 'auditado', personaId: 10, cargoId: 312 },
    );
  });
});
