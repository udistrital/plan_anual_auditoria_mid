import { PlantillaInformeAuditoriaService } from './plantilla-informe-auditoria.service';
import { environment } from 'src/config/configuration';
import { of } from 'rxjs';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditoriaService } from 'src/application/auditoria/auditoria.service';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { NuxeoService } from 'src/shared/services/nuxeo.service';
import { OikosService } from 'src/shared/services/oikos.service';
import { PlantillasMidService } from 'src/shared/services/plantillas-mid.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';

describe('PlantillaInformeAuditoriaService', () => {
  const auditoriaCrudService = { traerDataCrud: jest.fn() };
  const servicio = new PlantillaInformeAuditoriaService(
    {} as any,
    auditoriaCrudService as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );

  beforeEach(() => jest.clearAllMocks());

  describe('esInformePreliminar', () => {
    it('retorna true si el estado actual es preliminar', async () => {
      const estado = environment.ESTADOS_INFORME_AUDITORIA_PRELIMINAR[0];
      auditoriaCrudService.traerDataCrud.mockResolvedValue({
        Data: [{ estado_id: estado }],
      });
      await expect((servicio as any).esInformePreliminar('a1')).resolves.toBe(
        true,
      );
    });

    it('retorna false si el estado actual no es preliminar', async () => {
      auditoriaCrudService.traerDataCrud.mockResolvedValue({
        Data: [{ estado_id: -1 }],
      });
      await expect((servicio as any).esInformePreliminar('a1')).resolves.toBe(
        false,
      );
    });

    it('retorna false si no hay estado actual', async () => {
      auditoriaCrudService.traerDataCrud.mockResolvedValue({ Data: [] });
      await expect((servicio as any).esInformePreliminar('a1')).resolves.toBe(
        false,
      );
    });
  });

  describe('generarTituloInforme', () => {
    it('agrega el sufijo según el tipo de informe', () => {
      const tipoInterna = environment.TIPO_EVALUACION.AUDITORIA_INTERNA;
      expect(
        (servicio as any).generarTituloInforme(tipoInterna, 'X', true),
      ).toBe('Auditoría Interna: X - Preliminar');
      expect(
        (servicio as any).generarTituloInforme(tipoInterna, 'X', false),
      ).toBe('Auditoría Interna: X - Final');
    });
  });

  describe('seleccionarFechaEmision', () => {
    it('usa la fecha final modificada en lugar de la preliminar', () => {
      expect(
        (servicio as any).seleccionarFechaEmision(
          {
            fecha_emision: '2024-01-01T00:00:00.000Z',
            fecha_emision_final: '2026-11-28T00:00:00.000Z',
          },
          false,
        ),
      ).toEqual(['2026', '11', '28']);
    });

    it('mantiene la fecha preliminar para el informe preliminar', () => {
      expect(
        (servicio as any).seleccionarFechaEmision(
          {
            fecha_emision: '2025-03-14T00:00:00.000Z',
            fecha_emision_final: '2026-11-28T00:00:00.000Z',
          },
          true,
        ),
      ).toEqual(['2025', '03', '14']);
    });
  });

  describe('reestructurarTemas', () => {
    it('limpia descripciones vacías de temas y subtemas', async () => {
      const temas = [
        {
          _id: 't1',
          descripcion_titulo: '<p><br></p>',
          subtema: [
            { _id: 's1', descripcion: '<p><br></p>' },
            { _id: 's2', descripcion: '<p>Texto</p>' },
          ],
        },
      ];
      const [tema] = await (servicio as any).reestructurarTemas(temas, []);
      expect(tema.descripcion_titulo).toBe('');
      expect(tema.subtemas[0].descripcion).toBe('');
      expect(tema.subtemas[1].descripcion).toBe('<p>Texto</p>');
    });

    it('omite los subtemas inactivos y numera los demás como {tema}.{subtema}', async () => {
      const temas = [
        { _id: 't1', subtema: [{ _id: 's1' }, { _id: 's2', activo: false }, { _id: 's3' }] },
        { _id: 't2', subtema: [{ _id: 's4' }] },
      ];
      const [t1, t2] = await (servicio as any).reestructurarTemas(temas, []);
      expect(t1.subtemas.map((s: any) => s.numero)).toEqual(['2.1', '2.2']);
      expect(t2.subtemas[0].numero).toBe('3.1');
    });

    it('numera los hallazgos en tres niveles, consecutivos dentro del tema', async () => {
      const temas = [
        { _id: 't1', subtema: [{ _id: 's1' }, { _id: 's2', activo: false }, { _id: 's3' }] },
        { _id: 't2', subtema: [{ _id: 's4' }] },
      ];
      const hallazgos = [
        { _id: 'h1', subtema_id: 's1' },
        { _id: 'h2', subtema_id: 's1' },
        { _id: 'hx', subtema_id: 's2' },
        { _id: 'h3', subtema_id: 's3' },
        { _id: 'h4', subtema_id: 's4' },
      ];
      const resultado = await (servicio as any).reestructurarTemas(temas, hallazgos);
      expect(resultado.map((t: any) => t.numero)).toEqual(['2.1', '2.2']);
      const numeros = resultado.flatMap((t: any) =>
        t.subtemas.flatMap((s: any) => s.hallazgos.map((h: any) => [h._id, h.numero])),
      );
      expect(numeros).toEqual([
        ['h1', '2.1.1'],
        ['h2', '2.1.2'],
        ['h3', '2.1.3'],
        ['h4', '2.2.1'],
      ]);
    });
  });

  describe('obtenerObservacionesPorHallazgo', () => {
    it('distingue una consulta exitosa sin observaciones de una consulta fallida', async () => {
      auditoriaCrudService.traerDataCrud.mockResolvedValue({ Data: [] });
      await expect(
        (servicio as any).obtenerObservacionesPorHallazgo([{ _id: 'h1' }]),
      ).resolves.toEqual({
        respuestasPorHallazgo: new Map(),
        observacionesAuditorPorHallazgo: new Map(),
      });

      auditoriaCrudService.traerDataCrud.mockRejectedValue(new Error('CRUD no disponible'));
      await expect(
        (servicio as any).obtenerObservacionesPorHallazgo([{ _id: 'h1' }]),
      ).rejects.toThrow('No se pudieron consultar las observaciones para el informe');
    });

    it('falla la generación si Nuxeo no entrega el documento de una observación', async () => {
      auditoriaCrudService.traerDataCrud.mockResolvedValue({
        Data: [
          {
            hallazgo_id: 'h1',
            usuario_rol: 'AUDITOR',
            observacion: 'NuxeoEnlace:uuid-1',
          },
        ],
      });
      const nuxeoService = { obtenerPorUUID: jest.fn().mockReturnValue(of('')) };
      const serviceWithNuxeo = new PlantillaInformeAuditoriaService(
        {} as any,
        auditoriaCrudService as any,
        {} as any,
        {} as any,
        {} as any,
        nuxeoService as any,
      );

      await expect(
        (serviceWithNuxeo as any).obtenerObservacionesPorHallazgo([{ _id: 'h1' }]),
      ).rejects.toThrow('El gestor documental no devolvió contenido para el documento uuid-1');
      expect(nuxeoService.obtenerPorUUID).toHaveBeenCalledWith('uuid-1');
    });

    it('incluye la observación del auditor aunque no tenga dependencia asociada', async () => {
      auditoriaCrudService.traerDataCrud.mockResolvedValue({
        Data: [
          {
            hallazgo_id: 'h1',
            usuario_rol: 'AUDITOR',
            dependencia_id: [],
            observacion: '<p>Recomendación del auditor</p>',
          },
        ],
      });

      const resultado = await (servicio as any).obtenerObservacionesPorHallazgo(
        [{ _id: 'h1' }],
      );
      const [tema] = await (servicio as any).reestructurarTemas(
        [{ _id: 't1', subtema: [{ _id: 's1' }] }],
        [{ _id: 'h1', subtema_id: 's1' }],
        resultado.respuestasPorHallazgo,
        resultado.observacionesAuditorPorHallazgo,
      );

      expect(resultado.observacionesAuditorPorHallazgo.get('h1')).toBe(
        '<p>Recomendación del auditor</p>',
      );
      expect(tema.subtemas[0].hallazgos[0].observacion_auditor).toBe(
        '<p>Recomendación del auditor</p>',
      );
      expect(auditoriaCrudService.traerDataCrud).toHaveBeenCalledWith(
        'observacion',
        null,
        { query: 'hallazgo_id__in:h1,activo:true', limit: 0 },
      );
    });

    it('evita repetir una respuesta cuando el registro tiene dependencias duplicadas', async () => {
      auditoriaCrudService.traerDataCrud.mockResolvedValue({
        Data: [
          {
            hallazgo_id: 'h1',
            usuario_rol: 'JEFE_DEPENDENCIA',
            dependencia_id: [121, 121, 121],
            observacion: 'Respuesta de la dependencia',
          },
        ],
      });
      const oikosService = {
        traerData: jest.fn().mockResolvedValue({ Nombre: 'Dependencia X' }),
      };
      const serviceWithOikos = new PlantillaInformeAuditoriaService(
        {} as any,
        auditoriaCrudService as any,
        {} as any,
        {} as any,
        oikosService as any,
        {} as any,
      );

      const resultado = await (serviceWithOikos as any)
        .obtenerObservacionesPorHallazgo([{ _id: 'h1' }]);

      expect(resultado.respuestasPorHallazgo.get('h1')).toEqual([
        {
          dependencia_id: 121,
          encabezado: 'Respuesta Dependencia X',
          contenido: 'Respuesta de la dependencia',
        },
      ]);
      expect(oikosService.traerData).toHaveBeenCalledTimes(1);
    });
  });

  describe('obtenerAuditoresAsignados', () => {
    const tercerosService = { getTerceroById: jest.fn() };
    const conTerceros = new PlantillaInformeAuditoriaService(
      {} as any,
      auditoriaCrudService as any,
      {} as any,
      tercerosService as any,
      {} as any,
      {} as any,
    );
    const nombres: Record<number, string> = { 1: 'Ana', 2: 'Luis', 3: 'Marta' };

    it('devuelve todos los auditores activos con el líder primero', async () => {
      auditoriaCrudService.traerDataCrud.mockResolvedValue({
        Data: [
          { auditor_id: 1 },
          { auditor_id: 2, auditor_lider: true },
          { auditor_id: 3 },
        ],
      });
      tercerosService.getTerceroById.mockImplementation(async (id: number) => ({ NombreCompleto: nombres[id] }));

      const auditores = await (conTerceros as any).obtenerAuditoresAsignados('a1');

      expect(auditoriaCrudService.traerDataCrud).toHaveBeenCalledWith('auditor', null, {
        query: 'auditoria_id:a1,activo:true',
        limit: 0,
      });
      expect(auditores).toEqual([
        { nombre: 'Luis', cargo: 'Auditor líder' },
        { nombre: 'Ana', cargo: 'Auditor' },
        { nombre: 'Marta', cargo: 'Auditor' },
      ]);
    });

    it('omite a quien no aparece en Terceros y tolera la lista vacía', async () => {
      auditoriaCrudService.traerDataCrud.mockResolvedValue({ Data: [{ auditor_id: 1 }, { auditor_id: 9 }] });
      tercerosService.getTerceroById.mockImplementation(async (id: number) => (nombres[id] ? { NombreCompleto: nombres[id] } : null));
      await expect((conTerceros as any).obtenerAuditoresAsignados('a1')).resolves.toEqual([{ nombre: 'Ana', cargo: 'Auditor' }]);

      auditoriaCrudService.traerDataCrud.mockResolvedValue({ Data: [] });
      await expect((conTerceros as any).obtenerAuditoresAsignados('a1')).resolves.toEqual([]);
    });
  });
});

// El informe preliminar incorpora la firma electrónica y el cuadro "Proyectó / Aprobó",
// con la misma lógica del informe final (issue #976).
describe('PlantillaInformeAuditoriaService - firma en el informe preliminar', () => {
  let service: PlantillaInformeAuditoriaService;
  const estadoPreliminar = environment.ESTADOS_INFORME_AUDITORIA_PRELIMINAR[0];

  const auditoriaData = {
    _id: 'auditoria-1',
    titulo: 'Auditoría de prueba',
    tipo_evaluacion_id: environment.TIPO_EVALUACION.AUDITORIA_INTERNA,
    dependencia_id: [],
    proceso_nombre: ['Proceso X'],
    dependencia_nombre: ['Dependencia X'],
    datos_dependencias: [{ jefe_nombre: 'Jefe', asistente_nombre: 'Asistente' }],
  };

  const plantillasMidMock = {
    post: jest.fn(() => Promise.resolve({ Data: 'pdf-base64' })),
  };
  const tercerosMock = {
    getJefeOCI: jest.fn(() => Promise.resolve('JEFE OCI')),
    getTerceroVinculado: jest.fn(() => Promise.resolve(null)),
    getTerceroById: jest.fn((id: string) =>
      Promise.resolve(
        id === '2'
          ? { NombreCompleto: 'AUDITOR LIDER' }
          : { NombreCompleto: 'AUDITOR UNO' },
      ),
    ),
  };
  const crudMock = {
    traerDataCrud: jest.fn((endpoint: string) => {
      const respuestas: Record<string, any[]> = {
        informe: [{ _id: 'informe-1', fecha_emision: '2026-11-16T00:00:00.000Z' }],
        tema: [],
        hallazgo: [],
        observacion: [],
        'auditoria-estado': [{ estado_id: estadoPreliminar }],
        auditor: [
          { auditor_id: '2', auditor_lider: true },
          { auditor_id: '1', auditor_lider: false },
        ],
      };
      return Promise.resolve({ Data: respuestas[endpoint] ?? [] });
    }),
  };

  const cuerpoEnviado = () =>
    ((plantillasMidMock.post as jest.Mock).mock.calls[0] as any[])[1].data;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlantillaInformeAuditoriaService,
        { provide: PlantillasMidService, useValue: plantillasMidMock },
        { provide: AuditoriaCrudService, useValue: crudMock },
        {
          provide: AuditoriaService,
          useValue: { getOne: jest.fn(() => Promise.resolve({ Data: auditoriaData })) },
        },
        { provide: TercerosHelperService, useValue: tercerosMock },
        { provide: OikosService, useValue: { traerData: jest.fn() } },
        { provide: NuxeoService, useValue: { obtenerPorUUID: jest.fn() } },
      ],
    }).compile();

    service = module.get(PlantillaInformeAuditoriaService);
  });

  afterEach(() => jest.clearAllMocks());

  it('envía la tabla "Proyectó / Aprobó" y el auditor responsable también en el preliminar', async () => {
    await service.get('auditoria-1');

    const data = cuerpoEnviado();
    expect(data.es_preliminar).toBe(true);
    expect(data.auditor_responsable).toBe('AUDITOR LIDER');
    expect(data.elaboracion).toEqual({
      proyecto: [
        { nombre: 'AUDITOR LIDER', cargo: 'Auditor líder' },
        { nombre: 'AUDITOR UNO', cargo: 'Auditor' },
      ],
      aprobo: { nombre: 'JEFE OCI', cargo: 'Jefe Oficina de Control Interno' },
    });
  });
});
