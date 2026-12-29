import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { environment } from 'src/config/configuration';
import {
  AUDITORIA_ID,
  DEP_AUDITADA,
  DEP_AUDITADA_2,
  DEP_DESTINO,
  HALLAZGO_ID,
  PLAN_ID,
  OpcionesEscenario,
  crearEscenario,
  crearHallazgo,
  crearPlan,
} from '../../../test/fixtures/hallazgo-remision';

const { PLAN_MEJORAMIENTO_ESTADO } = environment;

const MARCADO = '2026-12-10T15:00:00.000Z';
const RECHAZO_ANTERIOR = '2026-12-05T10:00:00.000Z';
const RECHAZO_POSTERIOR = '2026-12-12T10:00:00.000Z';

const cuerpo = (cambios: Record<string, any> = {}) => ({
  terminada: true,
  usuario_id: 77001,
  usuario_rol: 'JEFE_DEPENDENCIA',
  ...cambios,
});

/** Hallazgo remitido a DEP_DESTINO, con una acción y visto por el jefe del destino. */
const remitido = (
  cambios: Record<string, any> = {},
  opciones: OpcionesEscenario = {},
) =>
  crearEscenario({
    hallazgo: crearHallazgo({
      dependencia_responsable_id: [DEP_DESTINO],
      ...cambios,
    }),
    dependenciasPersona: [DEP_DESTINO],
    acciones: [{ _id: 'a1', hallazgo_id: HALLAZGO_ID }],
    ...opciones,
  });

describe('RemisionHallazgoService.actualizarFormulacion', () => {
  it('marca la formulación terminada y pide NOT-019 a las dependencias de la auditoría (200)', async () => {
    const { service, crud } = await remitido();

    const r = await service.actualizarFormulacion(HALLAZGO_ID, cuerpo());

    expect(r.Status).toBe(HttpStatus.OK);
    expect(crud.put).toHaveBeenCalledWith('hallazgo', HALLAZGO_ID, {
      fecha_formulacion_terminada: expect.any(Date),
      formulacion_terminada_por: 77001,
      formulacion_terminada_por_rol: 'JEFE_DEPENDENCIA',
    });
    expect(r.Data).toMatchObject({
      hallazgo_id: HALLAZGO_ID,
      formulacion_terminada: true,
      formulacion_terminada_por: 77001,
      notificar: true,
    });
  });

  it('reabre la formulación: limpia los campos y no notifica', async () => {
    const { service, crud } = await remitido({
      fecha_formulacion_terminada: MARCADO,
      formulacion_terminada_por: 77001,
      formulacion_terminada_por_rol: 'JEFE_DEPENDENCIA',
    });

    const r = await service.actualizarFormulacion(
      HALLAZGO_ID,
      cuerpo({ terminada: false }),
    );

    expect(crud.put).toHaveBeenCalledWith('hallazgo', HALLAZGO_ID, {
      fecha_formulacion_terminada: null,
      formulacion_terminada_por: null,
      formulacion_terminada_por_rol: null,
    });
    expect(r.Data).toMatchObject({
      formulacion_terminada: false,
      fecha_formulacion_terminada: null,
      notificar: false,
    });
  });

  it('idempotente: marcar lo ya terminado no escribe ni notifica', async () => {
    const { service, crud } = await remitido({
      fecha_formulacion_terminada: MARCADO,
      formulacion_terminada_por: 77001,
    });

    const r = await service.actualizarFormulacion(HALLAZGO_ID, cuerpo());

    expect(crud.put).not.toHaveBeenCalled();
    expect(r.Data).toMatchObject({
      formulacion_terminada: true,
      fecha_formulacion_terminada: MARCADO,
      notificar: false,
    });
  });

  it('idempotente: reabrir lo que el rechazo ya reabrió no escribe', async () => {
    const { service, crud } = await remitido(
      { fecha_formulacion_terminada: MARCADO },
      { rechazo: RECHAZO_POSTERIOR },
    );

    const r = await service.actualizarFormulacion(
      HALLAZGO_ID,
      cuerpo({ terminada: false }),
    );

    expect(crud.put).not.toHaveBeenCalled();
    expect(r.Data.formulacion_terminada).toBe(false);
  });

  it('tras un rechazo del plan se puede volver a marcar (escribe una fecha nueva)', async () => {
    const { service, crud } = await remitido(
      { fecha_formulacion_terminada: MARCADO },
      {
        rechazo: RECHAZO_POSTERIOR,
        plan: crearPlan({
          estado_id: PLAN_MEJORAMIENTO_ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
        }),
      },
    );

    const r = await service.actualizarFormulacion(HALLAZGO_ID, cuerpo());

    expect(crud.put).toHaveBeenCalled();
    expect(r.Data.notificar).toBe(true);
  });

  it('cadena A → D → E: la última destino marca y se avisa a la auditoría; del histórico solo lee la remisión vigente', async () => {
    const DEP_E = 33;
    const { service, crud } = await remitido(
      { dependencia_responsable_id: [DEP_E] },
      {
        dependenciasPersona: [DEP_E],
        remisiones: [
          {
            hallazgo_id: HALLAZGO_ID,
            dependencia_origen_id: DEP_DESTINO,
            estado: 'aceptada',
          },
          {
            hallazgo_id: HALLAZGO_ID,
            dependencia_origen_id: DEP_AUDITADA,
            estado: 'aceptada',
          },
        ],
      },
    );

    const r = await service.actualizarFormulacion(HALLAZGO_ID, cuerpo());

    expect(r.Data).toMatchObject({
      formulacion_terminada: true,
      notificar: true,
    });
    const lecturas = crud.traerDataCrud.mock.calls.filter(
      (c) => c[0] === 'hallazgo-remision',
    );
    expect(lecturas).toHaveLength(1);
    expect(lecturas[0][2]).toMatchObject({ limit: 1 });
  });

  it('el hallazgo volvió a una dependencia de la auditoría (D → A): marca sin notificar', async () => {
    const { service, crud } = await remitido(
      { dependencia_responsable_id: [DEP_AUDITADA_2] },
      { dependenciasPersona: [DEP_AUDITADA_2] },
    );

    const r = await service.actualizarFormulacion(HALLAZGO_ID, cuerpo());

    expect(crud.put).toHaveBeenCalled();
    expect(r.Data).toMatchObject({
      formulacion_terminada: true,
      notificar: false,
    });
  });

  it('marcar con la remisión sin aceptar (409) no escribe', async () => {
    const { service, crud } = await remitido(
      {},
      {
        remisiones: [
          {
            hallazgo_id: HALLAZGO_ID,
            dependencia_origen_id: DEP_AUDITADA,
            estado: 'pendiente',
          },
        ],
      },
    );

    await expect(
      service.actualizarFormulacion(HALLAZGO_ID, cuerpo()),
    ).rejects.toThrow(
      new ConflictException(
        'Acepte la remisión antes de marcar la formulación',
      ),
    );
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('marcar sin acciones (409)', async () => {
    const { service, crud } = await remitido({}, { acciones: [] });

    await expect(
      service.actualizarFormulacion(HALLAZGO_ID, cuerpo()),
    ).rejects.toThrow(/al menos una acción/);
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('reabrir no exige acciones', async () => {
    const { service, crud } = await remitido(
      { fecha_formulacion_terminada: MARCADO },
      { acciones: [] },
    );

    await service.actualizarFormulacion(
      HALLAZGO_ID,
      cuerpo({ terminada: false }),
    );

    expect(crud.put).toHaveBeenCalled();
  });

  it('el hallazgo no está remitido (409)', async () => {
    const { service } = await crearEscenario({
      dependenciasPersona: [DEP_AUDITADA],
      acciones: [{ _id: 'a1' }],
    });

    await expect(
      service.actualizarFormulacion(HALLAZGO_ID, cuerpo()),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('el plan no está en formulación (409)', async () => {
    const { service, crud } = await remitido(
      {},
      { plan: crearPlan({ estado_id: -1 }) },
    );

    await expect(
      service.actualizarFormulacion(HALLAZGO_ID, cuerpo()),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('la dependencia de origen no marca el hallazgo remitido (403)', async () => {
    const { service, crud } = await remitido(
      {},
      { dependenciasPersona: [DEP_AUDITADA] },
    );

    await expect(
      service.actualizarFormulacion(HALLAZGO_ID, cuerpo()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(crud.put).not.toHaveBeenCalled();
  });

  it.each(['EJECUTOR_AUDITADO', 'AUDITOR'])(
    'el rol %s no marca (403)',
    async (rol) => {
      const { service } = await remitido();

      await expect(
        service.actualizarFormulacion(
          HALLAZGO_ID,
          cuerpo({ usuario_rol: rol }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it.each([
    ['id inválido', 'abc', {}],
    ['terminada no booleana', HALLAZGO_ID, { terminada: 'true' }],
    ['sin terminada', HALLAZGO_ID, { terminada: undefined }],
    ['usuario inválido', HALLAZGO_ID, { usuario_id: -3 }],
  ])('%s (400)', async (_caso, id, cambios) => {
    const { service, crud } = await remitido();

    await expect(
      service.actualizarFormulacion(id, cuerpo(cambios)),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(crud.traerDataCrud).not.toHaveBeenCalled();
  });

  it('el hallazgo no existe (404)', async () => {
    const { service } = await crearEscenario({ hallazgo: null });

    await expect(
      service.actualizarFormulacion(HALLAZGO_ID, cuerpo()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('falla la escritura en el CRUD (502)', async () => {
    const { service } = await remitido({}, { putFalla: true });

    await expect(
      service.actualizarFormulacion(HALLAZGO_ID, cuerpo()),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_GATEWAY });
  });
});

describe('RemisionHallazgoService.getFormulacion', () => {
  const H2 = '6a25babec5406015a57e5560';
  const H3 = '6a25babec5406015a57e5561';

  it('lista solo los remitidos con acciones, origen y terminado efectivo', async () => {
    const { service, crud } = await crearEscenario({
      hallazgosPlan: [
        {
          _id: HALLAZGO_ID,
          no_hallazgo: '2.1',
          dependencia_responsable_id: [DEP_DESTINO],
          fecha_formulacion_terminada: MARCADO,
          formulacion_terminada_por: 77001,
        },
        {
          _id: H2,
          no_hallazgo: '2.2',
          dependencia_responsable_id: [DEP_AUDITADA_2],
          fecha_formulacion_terminada: null,
        },
        { _id: H3, no_hallazgo: '2.3', dependencia_responsable_id: [] },
      ],
      acciones: [
        { hallazgo_id: HALLAZGO_ID },
        { hallazgo_id: HALLAZGO_ID },
        { hallazgo_id: { _id: H2 } },
      ],
      remisiones: [
        { hallazgo_id: H2, dependencia_origen_id: DEP_AUDITADA },
        {
          hallazgo_id: HALLAZGO_ID,
          dependencia_origen_id: DEP_AUDITADA_2,
          estado: 'aceptada',
        },
        {
          hallazgo_id: HALLAZGO_ID,
          dependencia_origen_id: DEP_AUDITADA,
          estado: 'aceptada',
        },
      ],
    });

    const r = await service.getFormulacion(PLAN_ID);

    expect(r.Status).toBe(HttpStatus.OK);
    expect(r.Data).toEqual([
      {
        hallazgo_id: HALLAZGO_ID,
        no_hallazgo: '2.1',
        dependencia_responsable_id: [DEP_DESTINO],
        dependencia_origen_id: DEP_AUDITADA_2,
        estado_remision: 'aceptada',
        acciones: 2,
        formulacion_terminada: true,
        fecha_formulacion_terminada: MARCADO,
        formulacion_terminada_por: 77001,
      },
      {
        hallazgo_id: H2,
        no_hallazgo: '2.2',
        dependencia_responsable_id: [DEP_AUDITADA_2],
        dependencia_origen_id: DEP_AUDITADA,
        // Sin estado (anterior a la aceptación): cuenta como pendiente
        estado_remision: 'pendiente',
        acciones: 1,
        formulacion_terminada: false,
        fecha_formulacion_terminada: null,
        formulacion_terminada_por: null,
      },
    ]);
    expect(crud.traerDataCrud).toHaveBeenCalledWith(
      'hallazgo',
      null,
      expect.objectContaining({
        query: `auditoria_id:${AUDITORIA_ID},activo:true,rechazado__not:true`,
        limit: 0,
      }),
    );
    expect(crud.traerDataCrud).toHaveBeenCalledWith(
      'accion-mejora',
      null,
      expect.objectContaining({
        query: `plan_mejoramiento_id:${PLAN_ID},hallazgo_id__in:${HALLAZGO_ID}|${H2},activo:true`,
      }),
    );
  });

  it.each([
    [
      'marcado antes del último rechazo → en formulación',
      RECHAZO_POSTERIOR,
      false,
    ],
    ['marcado después del último rechazo → terminado', RECHAZO_ANTERIOR, true],
    ['sin rechazos → terminado', null, true],
  ])('%s', async (_caso, rechazo, esperado) => {
    const { service } = await crearEscenario({
      rechazo,
      hallazgosPlan: [
        {
          _id: HALLAZGO_ID,
          dependencia_responsable_id: [DEP_DESTINO],
          fecha_formulacion_terminada: MARCADO,
          formulacion_terminada_por: 77001,
        },
      ],
    });

    const r = await service.getFormulacion(PLAN_ID);

    expect(r.Data[0].formulacion_terminada).toBe(esperado);
  });

  it('una remisión pendiente nunca cuenta como terminada', async () => {
    const { service } = await crearEscenario({
      hallazgosPlan: [
        {
          _id: HALLAZGO_ID,
          dependencia_responsable_id: [DEP_DESTINO],
          fecha_formulacion_terminada: MARCADO,
          formulacion_terminada_por: 77001,
        },
      ],
      remisiones: [
        {
          hallazgo_id: HALLAZGO_ID,
          dependencia_origen_id: DEP_AUDITADA,
          estado: 'pendiente',
        },
      ],
    });

    const r = await service.getFormulacion(PLAN_ID);

    expect(r.Data[0]).toMatchObject({
      estado_remision: 'pendiente',
      formulacion_terminada: false,
      fecha_formulacion_terminada: null,
    });
  });

  it('consulta el último RECHAZADO del plan, del más reciente al más antiguo', async () => {
    const { service, crud } = await crearEscenario();

    await service.getFormulacion(PLAN_ID);

    expect(crud.traerDataCrud).toHaveBeenCalledWith(
      'plan-mejoramiento-estado',
      null,
      expect.objectContaining({
        query: `plan_mejoramiento_id:${PLAN_ID},estado_id:${PLAN_MEJORAMIENTO_ESTADO.RECHAZADO_PLAN_MEJORAMIENTO},activo:true`,
        sortby: 'fecha_ejecucion_estado',
        order: 'desc',
        limit: 1,
      }),
    );
  });

  it('sin remitidos responde [] sin más consultas', async () => {
    const { service, crud } = await crearEscenario({
      hallazgosPlan: [{ _id: H3, dependencia_responsable_id: [] }],
    });

    const r = await service.getFormulacion(PLAN_ID);

    expect(r.Data).toEqual([]);
    const endpoints = crud.traerDataCrud.mock.calls.map((c) => c[0]);
    expect(endpoints).not.toContain('accion-mejora');
    expect(endpoints).not.toContain('hallazgo-remision');
  });

  it('plan de auditoría externa (sin auditoria_id) responde [] sin consultar hallazgos', async () => {
    const { service, crud } = await crearEscenario({
      plan: crearPlan({ auditoria_id: null, auditoria_externa_id: '6a25babec5406015a57e5599' }),
    });

    const r = await service.getFormulacion(PLAN_ID);

    expect(r.Data).toEqual([]);
    const endpoints = crud.traerDataCrud.mock.calls.map((c) => c[0]);
    expect(endpoints).not.toContain('hallazgo');
  });

  it.each([undefined, '', 'abc'])(
    'plan_mejoramiento_id %p inválido (400)',
    async (planId) => {
      const { service } = await crearEscenario();

      await expect(service.getFormulacion(planId)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    },
  );

  it('el plan no existe (404)', async () => {
    const { service } = await crearEscenario({ plan: null });

    await expect(service.getFormulacion(PLAN_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
