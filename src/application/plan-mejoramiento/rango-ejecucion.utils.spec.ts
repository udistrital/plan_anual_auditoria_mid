import {
  motivoFechaFinFueraDeRango,
  ultimoDiaEjecucion,
} from './rango-ejecucion.utils';

const APERTURA = '2026-12-01T00:00:00-05:00';

describe('rango de la fecha límite de ejecución', () => {
  it('el último día permitido es la apertura más 12 meses', () => {
    expect(ultimoDiaEjecucion(APERTURA)).toBe('2027-12-01');
  });

  it('acepta las fronteras: el mismo día de inicio y exactamente 12 meses después', () => {
    expect(
      motivoFechaFinFueraDeRango(APERTURA, '2026-12-01T00:00:00-05:00'),
    ).toBeNull();
    expect(
      motivoFechaFinFueraDeRango(APERTURA, '2027-12-01T00:00:00-05:00'),
    ).toBeNull();
  });

  it('acepta cualquier hora del último día (compara días de Bogotá)', () => {
    expect(
      motivoFechaFinFueraDeRango(APERTURA, '2027-12-01T23:59:59-05:00'),
    ).toBeNull();
  });

  it('rechaza un día antes del inicio y un día después de los 12 meses', () => {
    expect(
      motivoFechaFinFueraDeRango(APERTURA, '2026-11-30T12:00:00-05:00'),
    ).toMatch(/anterior al inicio/);
    expect(
      motivoFechaFinFueraDeRango(APERTURA, '2027-12-02T00:00:00-05:00'),
    ).toMatch(/12 meses/);
  });

  it('rechaza una fecha ausente o inválida', () => {
    expect(motivoFechaFinFueraDeRango(APERTURA, null)).toMatch(/obligatoria/);
    expect(motivoFechaFinFueraDeRango(APERTURA, undefined)).toMatch(
      /obligatoria/,
    );
    expect(motivoFechaFinFueraDeRango(APERTURA, 'mañana')).toMatch(/válida/);
  });
});
