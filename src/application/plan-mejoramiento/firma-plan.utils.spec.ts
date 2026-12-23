import {
  ETAPA_FIRMA,
  dependenciasRequeridas,
  etapaFirma,
  firmantesPendientes,
  mismasDependencias,
  participacionPorDependencia,
} from './firma-plan.utils';
import {
  motivoAccionDespuesDelPlan,
  motivoFechaFinPlanFueraDeRango,
} from './rango-ejecucion.utils';

describe('firma-plan.utils (#979)', () => {
  describe('participacionPorDependencia y dependenciasRequeridas', () => {
    const responsables = [
      { accion_mejora_id: 'a1', dependencia_id: 10, dependencia_lider: true },
      { accion_mejora_id: 'a1', dependencia_id: 20, dependencia_lider: false },
      {
        accion_mejora_id: { _id: 'a2' },
        dependencia_id: 10,
        dependencia_lider: true,
      },
      { accion_mejora_id: 'a3', dependencia_id: 20, dependencia_lider: false },
      // Dependencia no auditada que lidera: no cuenta
      { accion_mejora_id: 'a4', dependencia_id: 99, dependencia_lider: true },
      // Fila repetida de la misma acción: cuenta una vez, como líder
      { accion_mejora_id: 'a5', dependencia_id: 30, dependencia_lider: false },
      { accion_mejora_id: 'a5', dependencia_id: 30, dependencia_lider: true },
    ];

    it('cuenta acciones lideradas y de apoyo solo para las auditadas', () => {
      expect(
        participacionPorDependencia([10, 20, 30, 40], responsables),
      ).toEqual([
        { dependencia_id: 10, acciones_lider: 2, acciones_apoyo: 0 },
        { dependencia_id: 20, acciones_lider: 0, acciones_apoyo: 2 },
        { dependencia_id: 30, acciones_lider: 1, acciones_apoyo: 0 },
        { dependencia_id: 40, acciones_lider: 0, acciones_apoyo: 0 },
      ]);
    });

    it('solo firman las auditadas que lideran: no las de apoyo ni las que no tienen acciones', () => {
      const participacion = participacionPorDependencia(
        [10, 20, 30, 40],
        responsables,
      );
      expect(dependenciasRequeridas(participacion)).toEqual([10, 30]);
    });
  });

  describe('etapaFirma', () => {
    it('un solo firmante firma directamente en la etapa final', () => {
      expect(etapaFirma(0, 1)).toBe(ETAPA_FIRMA.FINAL);
    });
    it('con dos firmantes: primera y final', () => {
      expect(etapaFirma(0, 2)).toBe(ETAPA_FIRMA.PRIMERA);
      expect(etapaFirma(1, 2)).toBe(ETAPA_FIRMA.FINAL);
    });
    it('con cuatro firmantes: primera, dos intermedias y final', () => {
      expect([0, 1, 2, 3].map((n) => etapaFirma(n, 4))).toEqual([
        ETAPA_FIRMA.PRIMERA,
        ETAPA_FIRMA.INTERMEDIA,
        ETAPA_FIRMA.INTERMEDIA,
        ETAPA_FIRMA.FINAL,
      ]);
    });
  });

  it('firmantesPendientes conserva el orden y descarta los que firmaron', () => {
    expect(firmantesPendientes([3, 1, 2], [{ dependencia_id: 1 }])).toEqual([
      3, 2,
    ]);
    expect(
      firmantesPendientes(
        [3, 1],
        [{ dependencia_id: 1 }, { dependencia_id: 3 }],
      ),
    ).toEqual([]);
  });

  it('mismasDependencias ignora el orden y los repetidos', () => {
    expect(mismasDependencias([1, 2], [2, 1, 2])).toBe(true);
    expect(mismasDependencias([1, 2], [1, 3])).toBe(false);
  });

  describe('fecha fin del plan', () => {
    // martes 01/12/2026 en Bogotá
    const apertura = '2026-12-01T05:00:00.000Z';

    it('acepta cualquier día entre la apertura y 12 meses después, también un domingo', () => {
      expect(
        motivoFechaFinPlanFueraDeRango(apertura, '2027-11-28T05:00:00.000Z'),
      ).toBeNull();
      expect(
        motivoFechaFinPlanFueraDeRango(apertura, '2027-12-01T05:00:00.000Z'),
      ).toBeNull();
      expect(motivoFechaFinPlanFueraDeRango(apertura, apertura)).toBeNull();
    });

    it('rechaza vacía, anterior a la apertura o después de 12 meses', () => {
      expect(motivoFechaFinPlanFueraDeRango(apertura, null)).toMatch(
        /obligatoria/,
      );
      expect(
        motivoFechaFinPlanFueraDeRango(apertura, '2026-11-30T05:00:00.000Z'),
      ).toMatch(/anterior/);
      expect(
        motivoFechaFinPlanFueraDeRango(apertura, '2027-12-02T05:00:00.000Z'),
      ).toMatch(/12 meses/);
    });

    it('una acción no puede terminar después del fin del plan', () => {
      const fin = '2027-06-30T05:00:00.000Z';
      expect(
        motivoAccionDespuesDelPlan('2027-06-30T05:00:00.000Z', fin),
      ).toBeNull();
      expect(
        motivoAccionDespuesDelPlan('2027-07-01T05:00:00.000Z', fin),
      ).toMatch(/posterior/);
      expect(
        motivoAccionDespuesDelPlan('2027-07-01T05:00:00.000Z', null),
      ).toBeNull();
    });
  });
});
