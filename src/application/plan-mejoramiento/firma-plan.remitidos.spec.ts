import { FirmaPlanService } from './firma-plan.service';

const PLAN = 'aaaaaaaaaaaaaaaaaaaaaaaa';

/**
 * #987: el plan no se genera ni se envía al auditor mientras haya hallazgos remitidos sin formulación terminada.
 * El motivo sale de `motivosParaGenerar`, que usan la última confirmación, la generación, el envío externo y el resumen.
 */
describe('FirmaPlanService — hallazgos remitidos sin formulación terminada (#987)', () => {
  let remision: { getFormulacion: jest.Mock };
  let servicio: FirmaPlanService;

  /** Plan completo salvo los remitidos: con fechas, una dependencia que lidera y un auditor asignado */
  const ctx = () => ({
    plan: {
      _id: PLAN,
      fecha_apertura: '2026-12-01T05:00:00.000Z',
      fecha_fin: '2027-06-30T05:00:00.000Z',
      confirmaciones: [],
    },
    tipo: 'interna',
    acciones: [{ _id: 'a1', fecha_fin: '2027-03-31T05:00:00.000Z' }],
    hallazgos: [],
    requeridas: [10],
  });
  const motivos = () => (servicio as any).motivosParaGenerar(ctx(), false);

  beforeEach(() => {
    remision = { getFormulacion: jest.fn() };
    servicio = new FirmaPlanService({} as any, {} as any, {} as any, {} as any, {} as any, remision as any);
    jest.spyOn(servicio as any, 'consultar').mockResolvedValue([{ _id: 'auditor' }]);
  });

  it('sin remitidos no agrega motivos', async () => {
    remision.getFormulacion.mockResolvedValue({ Data: [] });

    await expect(motivos()).resolves.toEqual([]);
    expect(remision.getFormulacion).toHaveBeenCalledWith(PLAN);
  });

  it('con remitidos terminados no agrega motivos', async () => {
    remision.getFormulacion.mockResolvedValue({
      Data: [{ hallazgo_id: 'h1', no_hallazgo: 'H-1', formulacion_terminada: true }],
    });

    await expect(motivos()).resolves.toEqual([]);
  });

  it('lista los remitidos sin formulación terminada, incluida una remisión sin responder', async () => {
    remision.getFormulacion.mockResolvedValue({
      Data: [
        { hallazgo_id: 'h1', no_hallazgo: 'H-1', formulacion_terminada: true },
        { hallazgo_id: 'h2', no_hallazgo: 'H-2', formulacion_terminada: false },
        { hallazgo_id: 'h3', no_hallazgo: null, estado_remision: 'pendiente', formulacion_terminada: false },
      ],
    });

    await expect(motivos()).resolves.toEqual([
      'Hay 2 hallazgo(s) remitido(s) sin formulación terminada (H-2, h3).',
    ]);
  });

  it('si no se puede consultar el estado de los remitidos, no deja generar ni enviar', async () => {
    remision.getFormulacion.mockRejectedValue(new Error('CRUD caído'));

    await expect(motivos()).rejects.toThrow('CRUD caído');
  });
});
