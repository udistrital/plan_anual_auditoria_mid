import { environment } from 'src/config/configuration';
import {
  accionesDelSegmento,
  alcanceAuditado,
  alcanceAuditor,
  alcanceEjecutor,
  avancePorDependencia,
  calcularResumen,
  calcularSeguimiento,
  clasificarDatos,
  estadoEjecucion,
  filtrar,
  grupoDelPlan,
  plazoDelPlan,
  semaforo,
} from './tablero-plan-mejoramiento.reglas';
import {
  AccionCrud,
  FiltrosTablero,
  PlanCrud,
} from './tablero-plan-mejoramiento.tipos';

const { PLAN_MEJORAMIENTO_ESTADO: E, AUDITORIA_ESTADO } = environment;
const HOY = new Date('2026-12-14T15:00:00Z');

const plan = (id: string | null, extra: Partial<PlanCrud> = {}): PlanCrud => ({
  _id: id,
  origen: 'INTERNA',
  auditoria_id: `aud-${id}`,
  estado_auditoria_id: AUDITORIA_ESTADO.APROBADO_INFORME_FINAL_JEFE,
  vigencia_id: 1,
  estado_id: E.APROBADO_PLAN_MEJORAMIENTO,
  fuente: 100,
  tipo_evaluacion_id: 6770,
  codigo: '1',
  nombre: 'Plan',
  nombre_entidad: null,
  dependencia_ids: [],
  fecha_apertura: null,
  fecha_limite: null,
  fecha_estado: null,
  fecha_aprobacion_informe: null,
  fecha_registro_externa: null,
  auditores: [],
  auditores_auditoria: [],
  ...extra,
});

const accion = (
  id: string,
  planId: string,
  extra: Partial<AccionCrud> = {},
): AccionCrud => ({
  _id: id,
  plan_mejoramiento_id: planId,
  no_accion: id,
  descripcion: '',
  tipo_id: 2,
  fecha_inicio: null,
  fecha_fin: null,
  estado_id: 7161,
  en_revision: false,
  responsables: [{ dependencia_id: 10, lider: true }],
  total_soportes: 0,
  fecha_ultimo_soporte: null,
  calificacion: null,
  fecha_calificacion: null,
  ...extra,
});

const filtros = (extra: Partial<FiltrosTablero> = {}): FiltrosTablero => ({
  vigencia_id: 1,
  fuente_ids: [],
  tipo_evaluacion_ids: [],
  dependencia_ids: [],
  incluir_apoyo: false,
  estados_plan: [],
  estados_accion: [],
  ...extra,
});

const armar = (planes: PlanCrud[], acciones: AccionCrud[] = []) =>
  clasificarDatos({ planes, acciones }, (p) => p.fuente, HOY);

const ids = (lista: { _id: string | null }[]) => lista.map((x) => x._id);

describe('Reglas del tablero del plan de mejoramiento (#985)', () => {
  describe('estado de ejecución y semáforo', () => {
    const base = {
      eficaz: false,
      dias_para_vencer: 60 as number | null,
      grupo: 'PENDIENTE_HABILITAR',
      fecha_inicio: '2027-01-10T00:00:00Z' as string | null,
    };
    it.each([
      [
        'cumplida aunque esté vencida',
        { eficaz: true, dias_para_vencer: -5 },
        'CUMPLIDA',
      ],
      [
        'vencida sin ser eficaz',
        { dias_para_vencer: -1, grupo: 'CALIFICADAS' },
        'VENCIDA',
      ],
      [
        'no eficaz y sin vencer sigue en ejecución',
        { grupo: 'CALIFICADAS' },
        'EN_EJECUCION',
      ],
      ['ya inició', { fecha_inicio: '2026-12-14T00:00:00Z' }, 'EN_EJECUCION'],
      ['aún no inicia', {}, 'PENDIENTE'],
      [
        'sin fechas ni actividad',
        { fecha_inicio: null, dias_para_vencer: null },
        'PENDIENTE',
      ],
    ])('%s', (_n, extra, esperado) => {
      expect(estadoEjecucion({ ...base, ...extra }, HOY)).toBe(esperado);
    });

    it.each([
      [true, -5, null],
      [false, null, 'SIN_FECHA'],
      [false, -1, 'VENCIDA'],
      [false, 0, 'POR_VENCER'],
      [false, 30, 'POR_VENCER'],
      [false, 31, 'AL_DIA'],
    ])('semáforo eficaz=%s días=%s → %s', (eficaz, dias, esperado) => {
      expect(semaforo(eficaz, dias)).toBe(esperado);
    });
  });

  describe('planes', () => {
    it('agrupa los estados; uno desconocido cuenta como formulación', () => {
      expect(grupoDelPlan(null)).toBe('SIN_FORMULAR');
      expect(grupoDelPlan(E.RECHAZADO_PLAN_MEJORAMIENTO)).toBe(
        'CON_OBSERVACIONES',
      );
      expect(grupoDelPlan(E.FIN_PLAN_MEJORAMIENTO)).toBe('FINALIZADO');
      expect(grupoDelPlan(-1)).toBe('EN_FORMULACION');
    });

    it('calcula el plazo en días hábiles según la etapa', () => {
      const viernes = '2026-11-20T15:00:00Z';
      expect(
        plazoDelPlan(
          plan(null, { fecha_aprobacion_informe: viernes }),
          'SIN_FORMULAR',
        ),
      ).toBe('2026-11-27');
      expect(
        plazoDelPlan(
          plan('p', { origen: 'EXTERNA', fecha_registro_externa: viernes }),
          'SIN_FORMULAR',
        ),
      ).toBe('2026-11-27');
      expect(
        plazoDelPlan(plan('p', { fecha_estado: viernes }), 'EN_REVISION'),
      ).toBe('2026-11-27');
      // La fecha límite guardada manda, y vale su día UTC
      expect(
        plazoDelPlan(
          plan('p', {
            fecha_limite: '2026-12-01T00:00:00Z',
            fecha_aprobacion_informe: viernes,
          }),
          'EN_FORMULACION',
        ),
      ).toBe('2026-12-01');
      expect(
        plazoDelPlan(plan('p', { fecha_estado: viernes }), 'APROBADO'),
      ).toBeNull();
    });

    it('el último día del plazo todavía no está fuera de plazo', () => {
      const con = (fecha_limite: string) =>
        armar([
          plan('p', { estado_id: E.CREANDO_PLAN_MEJORAMIENTO, fecha_limite }),
        ]).planes[0].fuera_de_plazo;
      expect(con('2026-12-14T05:00:00Z')).toBe(false);
      expect(con('2026-12-13T05:00:00Z')).toBe(true);
    });

    it('omite los planes internos cuya auditoría no tiene el informe aprobado', () => {
      const c = armar([
        plan('a', {
          estado_id: E.SIN_PLAN_MEJORAMIENTO,
          estado_auditoria_id: 7070,
        }),
        plan('b', { estado_auditoria_id: 7070 }),
        plan('c', {
          origen: 'EXTERNA',
          estado_id: E.SIN_PLAN_MEJORAMIENTO,
          estado_auditoria_id: null,
        }),
      ]);
      expect(ids(c.planes)).toEqual(['b', 'c']);
    });
  });

  it('omite las acciones rechazadas', () => {
    const c = armar(
      [plan('p')],
      [
        accion('1', 'p'),
        accion('2', 'p', {
          estado_id: environment.ACCION_MEJORA_ESTADO.RECHAZADA,
        }),
      ],
    );
    expect(ids(c.acciones)).toEqual(['1']);
  });

  describe('alcance por rol', () => {
    const c = armar(
      [
        plan('p1', { auditores: [{ auditor_id: 5, lider: true }] }),
        plan('p2', { auditores_auditoria: [5] }),
        plan('p3', { estado_id: E.CREANDO_PLAN_MEJORAMIENTO }),
        plan(null, { estado_id: null, dependencia_ids: [10] }),
      ],
      [
        accion('1', 'p1'),
        accion('2', 'p2', {
          responsables: [
            { dependencia_id: 11, lider: true },
            { dependencia_id: 10, lider: false },
          ],
        }),
        accion('3', 'p3'),
      ],
    );

    it('auditor: asignado al plan o a la auditoría', () => {
      expect(ids(alcanceAuditor(c, 5).planes)).toEqual(['p1', 'p2']);
      expect(ids(alcanceAuditor(c, 5).acciones)).toEqual(['1', '2']);
    });

    it('dependencia: solo lo que lidera, sin apoyo ni planes sin acciones', () => {
      const v = alcanceAuditado(c, [10]);
      expect(ids(v.planes)).toEqual(['p1', 'p3']);
      expect(ids(v.acciones)).toEqual(['1', '3']);
      // La acción del plan en formulación no entra en los indicadores
      expect(ids(filtrar(v, filtros()).acciones)).toEqual(['1']);
      expect(alcanceAuditado(c, []).planes).toEqual([]);
    });

    it('ejecutor: solo sus planes asignados', () => {
      expect(ids(alcanceEjecutor(c, ['p2']).acciones)).toEqual(['2']);
      expect(alcanceEjecutor(c, []).planes).toEqual([]);
    });
  });

  describe('filtros', () => {
    const c = armar(
      [
        plan('p1'),
        plan('p2', { fuente: 200, origen: 'EXTERNA', dependencia_ids: [30] }),
      ],
      [
        accion('1', 'p1', {
          fecha_fin: '2026-12-31T05:00:00Z',
          responsables: [
            { dependencia_id: 10, lider: true },
            { dependencia_id: 20, lider: false },
          ],
        }),
        accion('2', 'p2', { fecha_fin: '2026-11-01T05:00:00Z' }),
        accion('3', 'p2'),
      ],
    );
    const aplicar = (extra: Partial<FiltrosTablero>) => {
      const r = filtrar(c, filtros(extra));
      return [ids(r.planes), ids(r.acciones)];
    };

    it('fuente filtra planes y acciones a la vez', () => {
      expect(aplicar({ fuente_ids: [200] })).toEqual([['p2'], ['2', '3']]);
    });
    it('dependencia: líder por defecto; apoyo solo si se pide', () => {
      expect(aplicar({ dependencia_ids: [20] })).toEqual([[], []]);
      expect(aplicar({ dependencia_ids: [20], incluir_apoyo: true })).toEqual([
        ['p1'],
        ['1'],
      ]);
      // Plan de la dependencia auditada, aunque no lidere acciones
      expect(aplicar({ dependencia_ids: [30] })).toEqual([['p2'], []]);
    });
    it('estado de la acción y vencimiento solo afectan las acciones', () => {
      expect(aplicar({ estados_accion: ['VENCIDA'] })).toEqual([
        ['p1', 'p2'],
        ['2'],
      ]);
      expect(
        aplicar({ vence_desde: '2026-12-01', vence_hasta: '2026-12-31' }),
      ).toEqual([['p1', 'p2'], ['1']]);
    });
  });

  describe('indicadores', () => {
    const c = armar(
      [plan('p1'), plan('p2', { origen: 'EXTERNA' })],
      [
        accion('1', 'p1', {
          calificacion: 80,
          fecha_fin: '2026-12-01T00:00:00Z',
        }),
        accion('2', 'p1', {
          calificacion: 79,
          fecha_fin: '2026-12-04T00:00:00Z',
        }),
        accion('3', 'p2', {
          fecha_fin: '2027-06-01T00:00:00Z',
          total_soportes: 1,
          fecha_ultimo_soporte: '2026-12-12T15:00:00Z',
        }),
        accion('4', 'p2', { calificacion: 20, tipo_id: 1, responsables: [] }),
      ],
    );

    it('las cifras del resumen cuadran entre sí', () => {
      const { planes, acciones } = calcularResumen(c);
      expect(planes.total).toBe(2);
      expect(acciones).toMatchObject({
        total: 4,
        eficaces: 1,
        avance_pct: 25,
        con_fecha_cumplida: 2,
        cumplimiento_pct: 50,
        max_dias_atraso: 10,
      });
      const suma = (l: { total: number }[]) =>
        l.reduce((n, x) => n + x.total, 0);
      expect(suma(acciones.por_estado_ejecucion)).toBe(4);
      expect(suma(acciones.semaforo)).toBe(3);
      expect(suma(planes.por_estado)).toBe(2);
    });

    it('sin acciones los porcentajes son null, no 0', () => {
      const { acciones } = calcularResumen({ planes: [], acciones: [] });
      expect(acciones.avance_pct).toBeNull();
      expect(acciones.cumplimiento_pct).toBeNull();
    });

    it('seguimiento: meses, evidencias y calificaciones', () => {
      const s = calcularSeguimiento(c.acciones, HOY);
      expect(
        s.por_mes.map((m) => [m.mes, m.cumplidas, m.vencidas, m.por_cumplir]),
      ).toEqual([
        ['2026-12', 1, 1, 0],
        ['2027-06', 0, 0, 1],
        ['SIN_FECHA', 0, 0, 1],
      ]);
      expect(s.esperando_calificacion).toEqual({ total: 1, dias_promedio: 2 });
      expect(s.calificaciones.map((x) => x.total)).toEqual([1, 1, 1]);
    });

    it('avance por dependencia agrupa aparte las acciones sin líder', () => {
      const a = avancePorDependencia(c.acciones, filtros());
      expect(a.map((x) => [x.id, x.total, x.avance_pct])).toEqual([
        [0, 1, 0],
        [10, 3, 33],
      ]);
    });

    it('cada segmento abre las mismas acciones que cuenta la gráfica', () => {
      const abrir = (s: object) =>
        ids(accionesDelSegmento(c.acciones, { semaforos: [], ...s }, false));
      expect(abrir({})).toEqual(['1', '2', '3', '4']);
      expect(abrir({ semaforos: ['VENCIDA'] })).toEqual(['2']);
      expect(abrir({ mes: 'SIN_FECHA' })).toEqual(['4']);
      expect(abrir({ dependencia_lider_id: 0 })).toEqual(['4']);
      expect(abrir({ rango_calificacion: 'ENTRE_60_79' })).toEqual(['2']);
      expect(abrir({ plan_id: 'p2', grupo: 'EN_REVISION' })).toEqual(['3']);
    });
  });
});
