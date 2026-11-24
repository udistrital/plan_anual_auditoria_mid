import {
  esDiaHabil,
  fechaBogota,
  primerDiaHabilPosterior,
  sumarDiasHabiles,
  sumarMeses,
} from './dias-habiles.util';

const dia = (fecha: Date) => fechaBogota(fecha);

describe('dias-habiles.util (calendario hábil colombiano)', () => {
  describe('fechaBogota', () => {
    it('usa el día de Bogotá y no el de UTC', () => {
      // viernes 20/11/2026 23:30 en Bogotá = sábado 21/11 04:30 UTC
      expect(fechaBogota('2026-11-20T23:30:00-05:00')).toBe('2026-11-20');
      // lunes 23/11/2026 00:30 en Bogotá = lunes 05:30 UTC
      expect(fechaBogota('2026-11-23T00:30:00-05:00')).toBe('2026-11-23');
    });

    it('rechaza fechas inválidas', () => {
      expect(() => fechaBogota('no es una fecha')).toThrow(RangeError);
    });
  });

  describe('esDiaHabil', () => {
    it('lunes a viernes sin festivo son hábiles', () => {
      expect(esDiaHabil('2026-11-24T10:00:00-05:00')).toBe(true);
    });

    it('sábado y domingo no son hábiles', () => {
      expect(esDiaHabil('2026-11-21T10:00:00-05:00')).toBe(false);
      expect(esDiaHabil('2026-11-22T10:00:00-05:00')).toBe(false);
    });

    it('un festivo público entre semana no es hábil', () => {
      // Navidad: viernes 25/12/2026
      expect(esDiaHabil('2026-12-25T10:00:00-05:00')).toBe(false);
      // Todos los Santos se traslada al lunes 02/11/2026
      expect(esDiaHabil('2026-11-02T10:00:00-05:00')).toBe(false);
    });

    it('no depende de la hora del evento', () => {
      expect(esDiaHabil('2026-11-20T23:59:59-05:00')).toBe(true);
      expect(esDiaHabil('2026-11-21T00:00:00-05:00')).toBe(false);
    });
  });

  describe('primerDiaHabilPosterior', () => {
    it('un martes → miércoles', () => {
      expect(dia(primerDiaHabilPosterior('2026-11-24T09:00:00-05:00'))).toBe(
        '2026-11-25',
      );
    });

    it('un viernes → lunes', () => {
      expect(dia(primerDiaHabilPosterior('2026-11-20T09:00:00-05:00'))).toBe(
        '2026-11-23',
      );
    });

    it('un viernes a las 23:30 (ya sábado en UTC) → lunes, no martes', () => {
      expect(dia(primerDiaHabilPosterior('2026-11-20T23:30:00-05:00'))).toBe(
        '2026-11-23',
      );
    });

    it('un sábado → lunes', () => {
      expect(dia(primerDiaHabilPosterior('2026-11-21T10:00:00-05:00'))).toBe(
        '2026-11-23',
      );
    });

    it('la víspera de un festivo largo salta fin de semana y festivo', () => {
      // jueves 24/12/2026; viernes 25 festivo; sábado y domingo → lunes 28/12
      expect(dia(primerDiaHabilPosterior('2026-12-24T09:00:00-05:00'))).toBe(
        '2026-12-28',
      );
      // viernes 30/10/2026; sábado, domingo y lunes 02/11 (festivo) → martes 03/11
      expect(dia(primerDiaHabilPosterior('2026-10-30T09:00:00-05:00'))).toBe(
        '2026-11-03',
      );
    });

    it('devuelve la medianoche de Bogotá', () => {
      expect(
        primerDiaHabilPosterior('2026-11-24T09:00:00-05:00').toISOString(),
      ).toBe('2026-11-25T05:00:00.000Z');
    });
  });

  describe('sumarDiasHabiles', () => {
    it('0 días devuelve el mismo día (medianoche de Bogotá)', () => {
      expect(dia(sumarDiasHabiles('2026-11-24T15:00:00-05:00', 0))).toBe(
        '2026-11-24',
      );
    });

    it('5 días hábiles desde un viernes → el viernes siguiente', () => {
      expect(dia(sumarDiasHabiles('2026-11-20T09:00:00-05:00', 5))).toBe(
        '2026-11-27',
      );
    });

    it('el conteo no incluye el día del evento', () => {
      // lunes 23/11 + 5 hábiles = lunes 30/11 (24, 25, 26, 27, 30)
      expect(dia(sumarDiasHabiles('2026-11-23T09:00:00-05:00', 5))).toBe(
        '2026-11-30',
      );
    });

    it('salta festivos dentro del plazo', () => {
      // lunes 16/11/2026 es festivo (Independencia de Cartagena trasladada). Desde viernes 13/11, 5 hábiles:
      // 17, 18, 19, 20, 23
      expect(dia(sumarDiasHabiles('2026-11-13T09:00:00-05:00', 5))).toBe(
        '2026-11-23',
      );
    });

    it('rechaza cantidades negativas o no enteras', () => {
      expect(() => sumarDiasHabiles('2026-11-24T09:00:00-05:00', -1)).toThrow(
        RangeError,
      );
      expect(() => sumarDiasHabiles('2026-11-24T09:00:00-05:00', 1.5)).toThrow(
        RangeError,
      );
    });
  });

  describe('sumarMeses', () => {
    it('12 meses exactos', () => {
      expect(dia(sumarMeses('2026-11-25T00:00:00-05:00', 12))).toBe(
        '2027-11-25',
      );
    });

    it('29/02 + 12 meses cae en el último día de febrero', () => {
      expect(dia(sumarMeses('2028-02-29T00:00:00-05:00', 12))).toBe(
        '2029-02-28',
      );
    });

    it('31/01 + 1 mes → 28/02 (o 29 en bisiesto)', () => {
      expect(dia(sumarMeses('2027-01-31T00:00:00-05:00', 1))).toBe(
        '2027-02-28',
      );
      expect(dia(sumarMeses('2028-01-31T00:00:00-05:00', 1))).toBe(
        '2028-02-29',
      );
    });

    it('cruza el fin de año', () => {
      expect(dia(sumarMeses('2026-11-25T00:00:00-05:00', 3))).toBe(
        '2027-02-25',
      );
    });
  });
});
