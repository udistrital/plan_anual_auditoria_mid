import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { environment } from 'src/config/configuration';
import {
  DEP_AUDITADA,
  DEP_AUDITADA_2,
  DEP_DESTINO,
  HALLAZGO_ID,
  REMISION_ID,
  crearEscenario,
  crearHallazgo,
  crearPlan,
} from '../../../test/fixtures/hallazgo-remision';

const { CARGO, PLAN_MEJORAMIENTO_ESTADO } = environment;

const cuerpo = (cambios: Record<string, any> = {}) => ({
  hallazgo_id: HALLAZGO_ID,
  dependencia_destino_id: [DEP_DESTINO],
  observacion: '  Corresponde a la Oficina de Sistemas.  ',
  usuario_id: 93543,
  usuario_rol: 'JEFE_DEPENDENCIA',
  ...cambios,
});

describe('RemisionHallazgoService.remitir', () => {
  it('registra la remisión, pasa el hallazgo al destino y reinicia la formulación (201)', async () => {
    const { service, crud, terceros } = await crearEscenario();

    const r = await service.remitir(cuerpo());

    expect(r.Status).toBe(HttpStatus.CREATED);
    expect(terceros.getDependenciasByPersona).toHaveBeenCalledWith(
      93543,
      CARGO.JEFE_DEPENDENCIA_ID,
    );
    expect(crud.post).toHaveBeenCalledWith('hallazgo-remision', {
      hallazgo_id: HALLAZGO_ID,
      dependencia_origen_id: DEP_AUDITADA,
      dependencia_destino_id: [DEP_DESTINO],
      usuario_id: 93543,
      usuario_rol: 'JEFE_DEPENDENCIA',
      observacion: 'Corresponde a la Oficina de Sistemas.',
      estado: 'pendiente',
      activo: true,
    });
    expect(crud.put).toHaveBeenCalledWith('hallazgo', HALLAZGO_ID, {
      dependencia_responsable_id: [DEP_DESTINO],
      fecha_formulacion_terminada: null,
      formulacion_terminada_por: null,
      formulacion_terminada_por_rol: null,
    });
    // El histórico se escribe antes que el hallazgo (orden de compensación)
    expect(crud.post.mock.invocationCallOrder[0]).toBeLessThan(
      crud.put.mock.invocationCallOrder[0],
    );
    expect(r.Data.remision._id).toBe(REMISION_ID);
    expect(r.Data.hallazgo).toEqual({
      _id: HALLAZGO_ID,
      dependencia_responsable_id: [DEP_DESTINO],
    });
  });

  it('el asistente remite con el cargo de asistente', async () => {
    const { service, terceros } = await crearEscenario();

    await service.remitir(cuerpo({ usuario_rol: 'ASISTENTE_DEPENDENCIA' }));

    expect(terceros.getDependenciasByPersona).toHaveBeenCalledWith(
      93543,
      CARGO.ASISTENTE_DEPENDENCIA_ID,
    );
  });

  it('re-remisión: el origen es la responsable actual, no la de la auditoría', async () => {
    const { service, crud } = await crearEscenario({
      hallazgo: crearHallazgo({
        dependencia_responsable_id: [DEP_DESTINO],
        fecha_formulacion_terminada: '2026-12-01T10:00:00.000Z',
      }),
      dependenciasPersona: [DEP_DESTINO],
    });

    await service.remitir(cuerpo({ dependencia_destino_id: [DEP_AUDITADA_2] }));

    expect(crud.post).toHaveBeenCalledWith(
      'hallazgo-remision',
      expect.objectContaining({
        dependencia_origen_id: DEP_DESTINO,
        dependencia_destino_id: [DEP_AUDITADA_2],
      }),
    );
    expect(crud.put).toHaveBeenCalledWith(
      'hallazgo',
      HALLAZGO_ID,
      expect.objectContaining({ fecha_formulacion_terminada: null }),
    );
  });

  it.each([
    ['pendiente', { estado: 'pendiente' }],
    ['sin estado (anterior a la aceptación)', {}],
  ])(
    're-remisión con la remisión vigente %s: 409 sin escribir',
    async (_caso, estado) => {
      const { service, crud } = await crearEscenario({
        hallazgo: crearHallazgo({ dependencia_responsable_id: [DEP_DESTINO] }),
        dependenciasPersona: [DEP_DESTINO],
        remisiones: [
          {
            hallazgo_id: HALLAZGO_ID,
            dependencia_origen_id: DEP_AUDITADA,
            ...estado,
          },
        ],
      });

      await expect(
        service.remitir(cuerpo({ dependencia_destino_id: [DEP_AUDITADA_2] })),
      ).rejects.toThrow(
        new ConflictException(
          'Acepte o rechace la remisión antes de volver a remitir el hallazgo',
        ),
      );
      expect(crud.post).not.toHaveBeenCalled();
      expect(crud.put).not.toHaveBeenCalled();
    },
  );

  it('primera remisión: no consulta el histórico', async () => {
    const { service, crud } = await crearEscenario();

    await service.remitir(cuerpo());

    const endpoints = crud.traerDataCrud.mock.calls.map((c) => c[0]);
    expect(endpoints).not.toContain('hallazgo-remision');
  });

  it('se permite remitir con el plan rechazado', async () => {
    const { service } = await crearEscenario({
      plan: crearPlan({
        estado_id: PLAN_MEJORAMIENTO_ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
      }),
    });

    const r = await service.remitir(cuerpo());

    expect(r.Status).toBe(HttpStatus.CREATED);
  });

  describe('validación del body (400)', () => {
    it.each([
      ['hallazgo_id inválido', { hallazgo_id: 'abc' }],
      ['sin destino', { dependencia_destino_id: [] }],
      ['más de un destino', { dependencia_destino_id: [22, 23] }],
      ['destino no numérico', { dependencia_destino_id: ['x'] }],
      ['destino no arreglo', { dependencia_destino_id: 22 }],
      ['observación vacía', { observacion: '   ' }],
      ['observación muy larga', { observacion: 'a'.repeat(1001) }],
      ['usuario_id inválido', { usuario_id: 0 }],
      ['rol inexistente', { usuario_rol: 'toString' }],
    ])('%s', async (_caso, cambios) => {
      const { service, crud } = await crearEscenario();

      await expect(service.remitir(cuerpo(cambios))).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(crud.post).not.toHaveBeenCalled();
    });

    it('el destino ya es responsable del hallazgo', async () => {
      const { service, crud } = await crearEscenario();

      await expect(
        service.remitir(cuerpo({ dependencia_destino_id: [DEP_AUDITADA_2] })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(crud.post).not.toHaveBeenCalled();
    });
  });

  it.each(['EJECUTOR_AUDITADO', 'AUDITOR', 'JEFE_CONTROL_INTERNO'])(
    'el rol %s no remite (403)',
    async (rol) => {
      const { service, crud } = await crearEscenario();

      await expect(
        service.remitir(cuerpo({ usuario_rol: rol })),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(crud.traerDataCrud).not.toHaveBeenCalled();
    },
  );

  it('la persona no pertenece a una dependencia responsable (403)', async () => {
    const { service, crud } = await crearEscenario({
      dependenciasPersona: [DEP_DESTINO],
    });

    await expect(service.remitir(cuerpo())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(crud.post).not.toHaveBeenCalled();
  });

  it('tras remitir, la dependencia de la auditoría ya no puede volver a remitir (403)', async () => {
    const { service } = await crearEscenario({
      hallazgo: crearHallazgo({ dependencia_responsable_id: [DEP_DESTINO] }),
      dependenciasPersona: [DEP_AUDITADA],
    });

    await expect(
      service.remitir(cuerpo({ dependencia_destino_id: [DEP_AUDITADA_2] })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('el hallazgo no existe (404)', async () => {
    const { service } = await crearEscenario({ hallazgo: null });

    await expect(service.remitir(cuerpo())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('el hallazgo tiene acciones de mejora (409)', async () => {
    const { service, crud } = await crearEscenario({
      acciones: [{ _id: 'a1' }],
    });

    await expect(service.remitir(cuerpo())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(crud.post).not.toHaveBeenCalled();
  });

  it('el plan no está en formulación (409)', async () => {
    const { service, crud } = await crearEscenario({
      plan: crearPlan({ estado_id: -1 }),
    });

    await expect(service.remitir(cuerpo())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(crud.post).not.toHaveBeenCalled();
  });

  it('la auditoría no tiene plan activo (409)', async () => {
    const { service } = await crearEscenario({ plan: null });

    await expect(service.remitir(cuerpo())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('falla el registro de la remisión: no toca el hallazgo (502)', async () => {
    const { service, crud } = await crearEscenario({ postFalla: true });

    await expect(service.remitir(cuerpo())).rejects.toMatchObject({
      status: HttpStatus.BAD_GATEWAY,
    });
    expect(crud.put).not.toHaveBeenCalled();
  });

  it('falla la actualización del hallazgo: anula la remisión (502)', async () => {
    const { service, crud } = await crearEscenario({ putFalla: true });

    await expect(service.remitir(cuerpo())).rejects.toMatchObject({
      status: HttpStatus.BAD_GATEWAY,
      message: expect.stringContaining('la remisión se anuló'),
    });
    expect(crud.delete).toHaveBeenCalledWith('hallazgo-remision', REMISION_ID);
  });

  it('si la compensación también falla, responde 502 igual', async () => {
    const { service, crud } = await crearEscenario({
      putFalla: true,
      deleteFalla: true,
    });

    await expect(service.remitir(cuerpo())).rejects.toMatchObject({
      status: HttpStatus.BAD_GATEWAY,
    });
    expect(crud.delete).toHaveBeenCalled();
  });
});
