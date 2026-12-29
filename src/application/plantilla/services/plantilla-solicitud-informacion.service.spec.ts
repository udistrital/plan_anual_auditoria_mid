import moment from 'moment';
import { PlantillaSolicitudInformacionService } from './plantilla-solicitud-informacion.service';

describe('PlantillaSolicitudInformacionService - auditores', () => {
  let auditores: any[];
  const plantillasMid = { post: jest.fn() };
  const nombres: Record<number, string> = {
    1: 'AUDITOR UNO',
    2: 'AUDITORA DOS',
  };
  const service = new PlantillaSolicitudInformacionService(
    plantillasMid as any,
    {
      traerDataCrud: jest.fn(() => Promise.resolve({ Data: auditores })),
    } as any,
    { get: jest.fn(() => Promise.resolve({ Data: { Nombre: 'X' } })) } as any,
    {
      getOne: jest.fn(() =>
        Promise.resolve({ Data: { _id: 'auditoria-1', dependencia_id: [] } }),
      ),
    } as any,
    {
      getJefeOCI: jest.fn(() => Promise.resolve('JEFE OCI')),
      getTerceroById: jest.fn((id: number) =>
        Promise.resolve(nombres[id] ? { NombreCompleto: nombres[id] } : null),
      ),
    } as any,
    {} as any,
    moment,
  );

  const datosEnviados = async () => {
    await service.get('auditoria-1');
    return (plantillasMid.post.mock.calls[0] as any[])[1].data;
  };

  beforeEach(() => plantillasMid.post.mockReset());

  it('lista los auditores asignados con el líder primero', async () => {
    auditores = [
      { auditor_id: 1, auditor_lider: false },
      { auditor_id: 2, auditor_lider: true },
    ];
    const datos = await datosEnviados();
    expect(datos.proyecto).toEqual([
      { nombre: 'AUDITORA DOS', cargo: 'Auditor líder' },
      { nombre: 'AUDITOR UNO', cargo: 'Auditor' },
    ]);
    expect(datos.auditores).toBe('Auditor Uno y Auditora Dos');
  });

  it('indica cuando no hay auditores asignados', async () => {
    auditores = [];
    const datos = await datosEnviados();
    expect(datos.proyecto).toEqual([
      { nombre: 'Sin auditor asignado.', cargo: 'Auditor' },
    ]);
    expect(datos.auditores).toBe('No se encontraron auditores.');
  });

  it('no genera el oficio si un auditor no aparece en Terceros', async () => {
    auditores = [{ auditor_id: 99, auditor_lider: true }];
    await expect(service.get('auditoria-1')).rejects.toThrow(
      'Error al obtener los nombres de los auditores',
    );
    expect(plantillasMid.post).not.toHaveBeenCalled();
  });
});
