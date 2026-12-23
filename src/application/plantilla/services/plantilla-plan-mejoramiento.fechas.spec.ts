import moment from 'moment';
import { PlantillaPlanMejoramientoService } from './plantilla-plan-mejoramiento.service';

describe('PlantillaPlanMejoramientoService - fechas del encabezado (#979)', () => {
  const crear = (plan: any) => {
    const crud = {
      traerDataCrud: jest.fn(async (endpoint: string) => ({
        Data: endpoint === 'plan-mejoramiento' ? [plan] : [],
      })),
    };
    return new PlantillaPlanMejoramientoService(
      {} as any,
      crud as any,
      {} as any,
      { get: jest.fn() } as any,
      { traerData: jest.fn() } as any,
      moment,
    );
  };
  const organizar = (servicio: PlantillaPlanMejoramientoService) =>
    servicio['organizarData']({
      _id: 'auditoria-1',
      fecha_inicio: '2026-01-15T05:00:00.000Z',
    });

  it('«Fecha» es el inicio del plan, no el de la auditoría, y se envía el fin del plan', async () => {
    const datos: any = await organizar(
      crear({
        _id: 'plan-1',
        fecha_apertura: '2026-12-01T05:00:00.000Z',
        fecha_fin: '2027-06-30T05:00:00.000Z',
      }),
    );
    expect(datos.data.fecha).toBe('01/12/26');
    expect(datos.data.fecha_fin).toBe('30/06/27');
  });

  it('sin fecha fin el campo queda en blanco', async () => {
    const datos: any = await organizar(
      crear({ _id: 'plan-1', fecha_apertura: '2026-12-01T05:00:00.000Z' }),
    );
    expect(datos.data.fecha_fin).toBe('');
  });
});
