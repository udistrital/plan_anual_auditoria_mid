import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import {
  DEP_DESTINO,
  HALLAZGO_ID,
  OpcionesEscenario,
  REMISION_ID,
  crearEscenario,
  crearHallazgo,
  crearPlan,
  crearRemision,
} from '../../../test/fixtures/hallazgo-remision';

/** Dependencia que remitió en una cadena (ajena a la auditoría). */
const DEP_INTERMEDIA = 30;

const cuerpo = (cambios: Record<string, any> = {}) => ({
  aceptada: true,
  usuario_id: 77001,
  usuario_rol: 'ASISTENTE_DEPENDENCIA',
  ...cambios,
});

const rechazo = (cambios: Record<string, any> = {}) =>
  cuerpo({
    aceptada: false,
    observacion: 'No corresponde a la dependencia',
    ...cambios,
  });

/** Hallazgo remitido a DEP_DESTINO con la remisión pendiente, visto por el destino. */
const pendiente = (
  remision: Record<string, any> = {},
  opciones: OpcionesEscenario = {},
) =>
  crearEscenario({
    hallazgo: crearHallazgo({ dependencia_responsable_id: [DEP_DESTINO] }),
    dependenciasPersona: [DEP_DESTINO],
    remisiones: [crearRemision(remision)],
    ...opciones,
  });

describe('RemisionHallazgoService.responder', () => {
  it('acepta: solo cambia la remisión, el hallazgo sigue en el destino y no notifica (200)', async () => {
    const { service, crud } = await pendiente();

    const r = await service.responder(
      HALLAZGO_ID,
      cuerpo({ observacion: '  Recibido  ' }),
    );

    expect(r.Status).toBe(HttpStatus.OK);
    expect(crud.put).toHaveBeenCalledTimes(1);
    expect(crud.put).toHaveBeenCalledWith('hallazgo-remision', REMISION_ID, {
      estado: 'aceptada',
      respuesta_observacion: 'Recibido',
      respondida_por: 77001,
      respondida_por_rol: 'ASISTENTE_DEPENDENCIA',
      fecha_respuesta: expect.any(Date),
    });
    expect(r.Data).toEqual({
      hallazgo_id: HALLAZGO_ID,
      remision_id: REMISION_ID,
      estado: 'aceptada',
      dependencia_responsable_id: [DEP_DESTINO],
      dependencia_origen_id: 14,
      notificar: false,
    });
  });

  it('acepta sin observación: la guarda como null', async () => {
    const { service, crud } = await pendiente();

    await service.responder(HALLAZGO_ID, cuerpo());

    expect(crud.put.mock.calls[0][2].respuesta_observacion).toBeNull();
  });

  it('rechaza una remisión de la auditoría: el hallazgo vuelve a la auditoría (responsables vacíos) y pide NOT-020', async () => {
    const { service, crud } = await pendiente();

    const r = await service.responder(HALLAZGO_ID, rechazo());

    expect(crud.put).toHaveBeenNthCalledWith(
      1,
      'hallazgo-remision',
      REMISION_ID,
      expect.objectContaining({
        estado: 'rechazada',
        respuesta_observacion: 'No corresponde a la dependencia',
      }),
    );
    expect(crud.put).toHaveBeenNthCalledWith(2, 'hallazgo', HALLAZGO_ID, {
      dependencia_responsable_id: [],
      fecha_formulacion_terminada: null,
      formulacion_terminada_por: null,
      formulacion_terminada_por_rol: null,
    });
    expect(r.Data).toMatchObject({
      estado: 'rechazada',
      dependencia_responsable_id: [],
      dependencia_origen_id: 14,
      notificar: true,
    });
  });

  it('rechaza en una cadena (D → E): el hallazgo vuelve a D, que no es de la auditoría', async () => {
    const { service, crud } = await pendiente({
      dependencia_origen_id: DEP_INTERMEDIA,
    });

    const r = await service.responder(HALLAZGO_ID, rechazo());

    expect(crud.put.mock.calls[1][2].dependencia_responsable_id).toEqual([
      DEP_INTERMEDIA,
    ]);
    expect(r.Data).toMatchObject({
      dependencia_responsable_id: [DEP_INTERMEDIA],
      dependencia_origen_id: DEP_INTERMEDIA,
      notificar: true,
    });
  });

  it('una remisión sin estado (anterior al cambio) cuenta como pendiente', async () => {
    const { service } = await pendiente({ estado: undefined });

    const r = await service.responder(HALLAZGO_ID, cuerpo());

    expect(r.Data.estado).toBe('aceptada');
  });

  it.each([
    ['sin motivo', { observacion: undefined }],
    ['con motivo en blanco', { observacion: '   ' }],
    ['con motivo de más de 1000 caracteres', { observacion: 'x'.repeat(1001) }],
  ])('rechazar %s responde 400 sin escribir', async (_caso, cambios) => {
    const { service, crud } = await pendiente();

    await expect(
      service.responder(HALLAZGO_ID, rechazo(cambios)),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('aceptada que no es booleano responde 400', async () => {
    const { service } = await pendiente();

    await expect(
      service.responder(HALLAZGO_ID, cuerpo({ aceptada: 'si' })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('id inválido responde 400', async () => {
    const { service } = await pendiente();

    await expect(service.responder('abc', cuerpo())).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('remisión ya respondida responde 409 (doble clic) sin escribir', async () => {
    const { service, crud } = await pendiente({ estado: 'aceptada' });

    await expect(service.responder(HALLAZGO_ID, cuerpo())).rejects.toThrow(
      new ConflictException('La remisión de este hallazgo ya fue respondida'),
    );
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('hallazgo no remitido responde 409', async () => {
    const { service } = await crearEscenario({
      hallazgo: crearHallazgo({ dependencia_responsable_id: [] }),
    });

    await expect(service.responder(HALLAZGO_ID, cuerpo())).rejects.toThrow(
      new ConflictException('El hallazgo no está remitido'),
    );
  });

  it('plan fuera de formulación responde 409', async () => {
    const { service } = await pendiente(
      {},
      {
        plan: crearPlan({
          estado_id: -1,
        }),
      },
    );

    await expect(
      service.responder(HALLAZGO_ID, cuerpo()),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('una persona que no es del destino responde 403', async () => {
    const { service, crud } = await pendiente(
      {},
      { dependenciasPersona: [14] },
    );

    await expect(
      service.responder(HALLAZGO_ID, cuerpo()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('el Ejecutor responde 403', async () => {
    const { service } = await pendiente();

    await expect(
      service.responder(
        HALLAZGO_ID,
        cuerpo({ usuario_rol: 'EJECUTOR_AUDITADO' }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('si falla devolver el hallazgo al rechazar, la remisión vuelve a pendiente y responde 502', async () => {
    const { service, crud } = await pendiente({}, { putHallazgoFalla: true });

    const error = await service
      .responder(HALLAZGO_ID, rechazo())
      .catch((e) => e);

    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
    expect(crud.put).toHaveBeenLastCalledWith(
      'hallazgo-remision',
      REMISION_ID,
      {
        estado: 'pendiente',
        respuesta_observacion: null,
        respondida_por: null,
        respondida_por_rol: null,
        fecha_respuesta: null,
      },
    );
  });

  it('si falla registrar la respuesta, no toca el hallazgo y responde 502', async () => {
    const { service, crud } = await pendiente({}, { putFalla: true });

    const error = await service
      .responder(HALLAZGO_ID, rechazo())
      .catch((e) => e);

    expect(error.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
    expect(crud.put).toHaveBeenCalledTimes(1);
  });
});
