import { PlantillaCartaPresentacionService } from './plantilla-carta-presentacion.service';

describe('PlantillaCartaPresentacionService - objetivo', () => {
  const plantillasMid = { post: jest.fn() };
  const auditoria = {
    titulo: 'Auditoría',
    fecha_inicio: '2026-11-01T12:00:00.000Z',
    objetivo: '<p>Evaluar los controles.</p><p>Verificar el inventario.</p>',
    dependencia_id: [1, 2],
    dependencia_nombre: ['Dependencia A', 'Dependencia B'],
  };
  const service = new PlantillaCartaPresentacionService(
    plantillasMid as any,
    { getOne: jest.fn(() => Promise.resolve({ Data: auditoria })) } as any,
    { getTerceroVinculado: jest.fn(() => Promise.resolve(null)) } as any,
  );

  beforeEach(() => {
    plantillasMid.post.mockReset();
    plantillasMid.post.mockImplementation(() =>
      Promise.resolve({ Data: 'base64' }),
    );
  });

  it.each([
    ['get', '/v1/plantilla/renderizar'],
    ['getDOCX', '/v1/plantilla/renderizar-docx'],
  ] as const)(
    '%s envía el objetivo por bloques en la carta de cada dependencia',
    async (metodo, url) => {
      await service[metodo]('auditoria-1');

      expect(plantillasMid.post).toHaveBeenCalledTimes(2);
      for (const [urlEnviada, cuerpo] of plantillasMid.post.mock.calls as any[]) {
        expect(urlEnviada).toBe(url);
        expect(cuerpo.data.objetivo_bloques).toEqual([
          { tipo: 'parrafo', html: 'Evaluar los controles.' },
          { tipo: 'parrafo', html: 'Verificar el inventario' },
        ]);
      }
    },
  );
});
