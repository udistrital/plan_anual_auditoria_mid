import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { environment } from 'src/config/configuration';
import { FirmaPlanService } from './firma-plan.service';
import { ETAPA_FIRMA } from './firma-plan.utils';

const ESTADO = environment.PLAN_MEJORAMIENTO_ESTADO;
const EN_FIRMA = ESTADO.FIRMA_DEPENDENCIAS_PLAN_MEJORAMIENTO;
const TIPO_DOC = environment.DOCUMENTO_PLAN_MEJORAMIENTO.TIPO_ID;
const PLAN = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const AUDITORIA = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ACCION_1 = 'cccccccccccccccccccccc01';
const ACCION_2 = 'cccccccccccccccccccccc02';
const EXTERNA = 'eeeeeeeeeeeeeeeeeeeeeeee';
const HALLAZGO_EXT_1 = 'ffffffffffffffffffffff01';
const HALLAZGO_EXT_2 = 'ffffffffffffffffffffff02';
const JEFE_A = 500;
const DEP_A = 10;
const DEP_B = 20;
const DEP_C = 30; // auditada sin acciones

/** Error con la forma de axios que devuelve el CRUD ante una condición no cumplida */
const conflictoCrud = (Data: any, Message = 'Conflicto') => ({
  response: { status: 409, data: { Message, Data } },
});

/**
 * CRUD simulado: responde las consultas desde `datos` y registra cada escritura. `respuestas` permite
 * fijar la respuesta (o el error) de una escritura por su endpoint.
 */
function crearCrud() {
  const datos: any = {
    plan: {
      _id: PLAN,
      auditoria_id: AUDITORIA,
      estado_id: ESTADO.CREANDO_PLAN_MEJORAMIENTO,
      fecha_apertura: '2026-12-01T05:00:00.000Z',
      fecha_fin: '2027-06-30T05:00:00.000Z',
      confirmaciones: [] as any[],
    },
    acciones: [
      { _id: ACCION_1, fecha_fin: '2027-03-31T05:00:00.000Z' },
      { _id: ACCION_2, fecha_fin: '2027-04-30T05:00:00.000Z' },
    ],
    responsables: [
      {
        accion_mejora_id: ACCION_1,
        dependencia_id: DEP_A,
        dependencia_lider: true,
      },
      {
        accion_mejora_id: ACCION_2,
        dependencia_id: DEP_B,
        dependencia_lider: true,
      },
      {
        accion_mejora_id: ACCION_2,
        dependencia_id: DEP_C,
        dependencia_lider: false,
      },
    ],
    auditores: [{ _id: 'au1' }],
    documentos: [] as any[],
    turno: null as any,
    ejecutorDependencia: [] as any[],
    ejecutorPlan: [] as any[],
    hallazgosExternos: [
      { _id: HALLAZGO_EXT_1, dependencia_id: [DEP_A] },
      { _id: HALLAZGO_EXT_2, dependencia_id: [DEP_B] },
    ] as any[],
  };
  const respuestas = new Map<string, any>();
  const escrituras: [string, string, ...any[]][] = [];

  const responder = async (
    metodo: string,
    endpoint: string,
    ...resto: any[]
  ) => {
    escrituras.push([metodo, endpoint, ...resto]);
    const clave = [...respuestas.keys()].find((k) => endpoint.startsWith(k));
    const respuesta = clave ? respuestas.get(clave) : undefined;
    if (typeof respuesta === 'function') return respuesta(...resto);
    if (respuesta instanceof Error || respuesta?.response) throw respuesta;
    return respuesta ?? { Data: {} };
  };

  const crud = {
    traerDataCrud: jest.fn(
      async (endpoint: string, id: string | null, params?: any) => {
        const query: string = params?.query ?? '';
        if (endpoint === 'plan-mejoramiento' && id) return { Data: datos.plan };
        if (endpoint === 'auditoria')
          return {
            Data: {
              _id: AUDITORIA,
              auditoria_padre_id: 'padre1',
              consecutivo_OCI: 'OCI-7',
            },
          };
        if (endpoint === 'auditoria-padre')
          return { Data: { dependencia_id: [DEP_A, DEP_B, DEP_C] } };
        if (endpoint === 'accion-mejora' && id)
          return { Data: datos.acciones.find((x) => x._id === id) };
        if (endpoint === 'accion-mejora') return { Data: datos.acciones };
        if (endpoint === 'responsable-accion') {
          const accion = /accion_mejora_id:([0-9a-f]{24})/.exec(query)?.[1];
          return {
            Data: accion
              ? datos.responsables.filter((r) => r.accion_mejora_id === accion)
              : datos.responsables,
          };
        }
        if (endpoint === 'plan-mejoramiento-auditor')
          return { Data: datos.auditores };
        if (endpoint === 'documento') {
          const soloActivos = query.includes('activo:true');
          return {
            Data: datos.documentos.filter((d) => !soloActivos || d.activo),
          };
        }
        if (endpoint.startsWith('plan-mejoramiento/bloqueos/'))
          return { Data: datos.turno };
        if (endpoint === 'auditoria-externa')
          return { Data: { _id: EXTERNA, dependencia_id: [DEP_A, DEP_B] } };
        if (endpoint === 'auditoria-externa-hallazgo' && id)
          return { Data: datos.hallazgosExternos.find((h) => h._id === id) };
        if (endpoint === 'auditoria-externa-hallazgo')
          return { Data: datos.hallazgosExternos };
        if (endpoint === 'ejecutor-dependencia')
          return { Data: datos.ejecutorDependencia };
        if (endpoint === 'ejecutor-plan') return { Data: datos.ejecutorPlan };
        return { Data: [] };
      },
    ),
    post: jest.fn((endpoint: string, body: any) =>
      responder('post', endpoint, body),
    ),
    put: jest.fn((endpoint: string, id: string, body: any) =>
      responder('put', endpoint, id, body),
    ),
  };
  return { crud, datos, respuestas, escrituras };
}

describe('FirmaPlanService (#979)', () => {
  let servicio: FirmaPlanService;
  let simulado: ReturnType<typeof crearCrud>;
  let terceros: { getDependenciasByPersona: jest.Mock };
  let nuxeo: { subirDocumento: jest.Mock };
  let plantilla: { get: jest.Mock };

  const escriturasA = (endpoint: string) =>
    simulado.escrituras.filter(
      (e) => e[1] === endpoint || e[1].startsWith(`${endpoint}/`),
    );

  beforeEach(() => {
    simulado = crearCrud();
    terceros = {
      getDependenciasByPersona: jest.fn().mockResolvedValue([DEP_A]),
    };
    nuxeo = {
      subirDocumento: jest
        .fn()
        .mockResolvedValue({ Id: 77, Enlace: 'uuid-nuevo' }),
    };
    plantilla = { get: jest.fn().mockResolvedValue({ Data: 'cGRm' }) };
    const oikos = {
      traerData: jest.fn(async (_e: string, id: number) => ({
        Nombre: `Dependencia ${id}`,
      })),
    };
    servicio = new FirmaPlanService(
      simulado.crud as any,
      terceros as any,
      oikos as any,
      nuxeo as any,
      plantilla as any,
      // #987: sin hallazgos remitidos pendientes
      { getFormulacion: jest.fn().mockResolvedValue({ Data: [] }) } as any,
    );
    simulado.respuestas.set('plan-mejoramiento/bloqueos/', {
      Data: { token: 'tk-1', fecha_expiracion: '2026-12-17T15:05:00.000Z' },
    });
  });

  describe('confirmación', () => {
    const confirmarA = (extra: any = {}) =>
      servicio.confirmar(PLAN, {
        dependencia_id: DEP_A,
        usuario_id: JEFE_A,
        usuario_rol: 'JEFE_DEPENDENCIA',
        ...extra,
      });

    it('solo confirman las auditadas que lideran acciones: no la que solo apoya', async () => {
      await expect(
        servicio.confirmar(PLAN, {
          dependencia_id: DEP_C,
          usuario_id: 1,
          usuario_rol: 'JEFE_DEPENDENCIA',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(simulado.escrituras).toHaveLength(0);
    });

    it('rechaza a quien no está vinculado a la dependencia con su cargo', async () => {
      terceros.getDependenciasByPersona.mockResolvedValue([DEP_B]);
      await expect(confirmarA()).rejects.toThrow(ForbiddenException);
      expect(terceros.getDependenciasByPersona).toHaveBeenCalledWith(
        JEFE_A,
        environment.CARGO.JEFE_DEPENDENCIA_ID,
      );
    });

    it('el ejecutor confirma si está asignado al plan por esa dependencia', async () => {
      simulado.respuestas.set('plan-mejoramiento/confirmaciones/', {
        Data: { confirmaciones: [{ dependencia_id: DEP_A }] },
      });
      await expect(
        confirmarA({ usuario_rol: 'EJECUTOR_AUDITADO' }),
      ).rejects.toThrow(ForbiddenException);

      simulado.datos.ejecutorDependencia = [{ _id: 'ed1' }];
      simulado.datos.ejecutorPlan = [{ _id: 'ep1' }];
      await expect(
        confirmarA({ usuario_rol: 'EJECUTOR_AUDITADO' }),
      ).resolves.toMatchObject({ confirmado: true });
    });

    it('registra el check y no genera mientras falten dependencias', async () => {
      simulado.respuestas.set('plan-mejoramiento/confirmaciones/', {
        Data: { confirmaciones: [{ dependencia_id: DEP_A }] },
      });
      await expect(confirmarA()).resolves.toEqual({
        confirmado: true,
        documento_generado: false,
        enviado_auditor: false,
      });
      const [, , cuerpo] = escriturasA('plan-mejoramiento/confirmaciones')[0];
      expect(cuerpo).toMatchObject({
        dependencia_id: DEP_A,
        estados_permitidos: [
          ESTADO.CREANDO_PLAN_MEJORAMIENTO,
          ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
        ],
      });
      expect(nuxeo.subirDocumento).not.toHaveBeenCalled();
    });

    it('con el último check genera el documento y pasa el plan a firma', async () => {
      const todas = [{ dependencia_id: DEP_A }, { dependencia_id: DEP_B }];
      simulado.respuestas.set('plan-mejoramiento/confirmaciones/', () => {
        simulado.datos.plan.confirmaciones = todas;
        return { Data: { confirmaciones: todas } };
      });
      await expect(confirmarA()).resolves.toMatchObject({
        confirmado: true,
        documento_generado: true,
        estado_id: EN_FIRMA,
      });
    });

    it('si el turno lo tiene otra dependencia, explica quién', async () => {
      simulado.respuestas.set(
        'plan-mejoramiento/confirmaciones/',
        conflictoCrud({
          motivo: 'turno',
          turno: { dependencia_id: DEP_B, operacion: 'GENERAR' },
        }),
      );
      await expect(confirmarA()).rejects.toThrow(/generando o firmando/);
    });
  });

  describe('generación del documento', () => {
    beforeEach(() => {
      simulado.datos.plan.confirmaciones = [
        { dependencia_id: DEP_A },
        { dependencia_id: DEP_B },
      ];
    });
    const generar = () =>
      servicio.generarDocumento(PLAN, {
        usuario_id: JEFE_A,
        usuario_rol: 'JEFE_DEPENDENCIA',
      });

    it('no toma el turno si falta la fecha fin o el auditor, y dice qué falta', async () => {
      simulado.datos.plan.fecha_fin = null;
      simulado.datos.auditores = [];
      const error: any = await generar().catch((e) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse().motivos).toEqual([
        'Defina la fecha fin del plan.',
        'Asigne al menos un auditor al plan.',
      ]);
      expect(escriturasA('plan-mejoramiento/bloqueos')).toHaveLength(0);
    });

    it('rechaza si alguna acción termina después de la fecha fin del plan', async () => {
      simulado.datos.acciones[1].fecha_fin = '2027-07-01T05:00:00.000Z';
      await expect(generar()).rejects.toThrow(/fuera del rango del plan/);
    });

    it('toma el turno exigiendo los checks, sube el PDF, reemplaza el documento del plan y retira los demás', async () => {
      simulado.datos.documentos = [
        {
          _id: 'doc-plan',
          activo: false,
          metadatos: { plan_mejoramiento_id: PLAN },
        },
        { _id: 'doc-viejo', activo: true, metadatos: {} },
      ];
      await generar();

      const [, , turno] = escriturasA('plan-mejoramiento/bloqueos')[0];
      expect(turno).toMatchObject({
        operacion: 'GENERAR',
        dependencias_requeridas: [DEP_A, DEP_B],
      });
      expect(plantilla.get).toHaveBeenCalledWith(AUDITORIA);
      expect(nuxeo.subirDocumento).toHaveBeenCalledWith(
        expect.objectContaining({
          file: 'cGRm',
          nombre: 'Plan_Mejoramiento_OCI-7',
        }),
      );

      const documentos = escriturasA('documento');
      expect(documentos[0]).toEqual([
        'put',
        'documento',
        'doc-plan',
        expect.objectContaining({
          nuxeo_enlace: 'uuid-nuevo',
          tipo_id: TIPO_DOC,
          activo: true,
          metadatos: expect.objectContaining({
            dependencias_firmantes: [DEP_A, DEP_B],
            firmas: [],
          }),
        }),
      ]);
      expect(documentos[1]).toEqual([
        'put',
        'documento',
        'doc-viejo',
        { activo: false },
      ]);

      const [, , , transicion] = escriturasA(
        'plan-mejoramiento/transiciones',
      )[0];
      expect(transicion).toMatchObject({
        estado_destino: EN_FIRMA,
        token: 'tk-1',
      });
    });

    it('si falla el gestor documental libera el turno y el plan sigue en formulación', async () => {
      nuxeo.subirDocumento.mockRejectedValue(new Error('caído'));
      await expect(generar()).rejects.toThrow(BadGatewayException);
      expect(escriturasA('plan-mejoramiento/bloqueos-liberacion')).toEqual([
        [
          'put',
          'plan-mejoramiento/bloqueos-liberacion',
          PLAN,
          { token: 'tk-1' },
        ],
      ]);
      expect(escriturasA('plan-mejoramiento/transiciones')).toHaveLength(0);
    });

    it('si con el turno tomado cambiaron las dependencias con acciones, no genera y libera', async () => {
      let lecturas = 0;
      const original = simulado.crud.traerDataCrud.getMockImplementation()!;
      simulado.crud.traerDataCrud.mockImplementation(
        async (endpoint: string, id: any, params: any) => {
          if (endpoint === 'responsable-accion' && ++lecturas > 1) {
            return {
              Data: [
                {
                  accion_mejora_id: ACCION_1,
                  dependencia_id: DEP_A,
                  dependencia_lider: true,
                },
              ],
            };
          }
          return original(endpoint, id, params);
        },
      );
      await expect(generar()).rejects.toThrow(/cambiaron/);
      expect(nuxeo.subirDocumento).not.toHaveBeenCalled();
      expect(escriturasA('plan-mejoramiento/bloqueos-liberacion')).toHaveLength(
        1,
      );
    });
  });

  describe('firma', () => {
    const documentoEnFirma = (firmas: any[] = []) => ({
      _id: 'doc-plan',
      activo: true,
      nuxeo_enlace: 'pdf-vigente',
      metadatos: {
        plan_mejoramiento_id: PLAN,
        fecha_generacion: '2026-12-17T14:00:00.000Z',
        dependencias_firmantes: [DEP_A, DEP_B],
        firmas,
      },
    });
    beforeEach(() => {
      simulado.datos.plan.estado_id = EN_FIRMA;
      simulado.datos.documentos = [documentoEnFirma()];
      simulado.respuestas.set('plan-mejoramiento/bloqueos/', {
        Data: {
          token: 'tk-firma',
          fecha_expiracion: '2026-12-17T15:05:00.000Z',
        },
      });
    });
    const tomar = (extra: any = {}) =>
      servicio.tomarTurnoFirma(PLAN, {
        dependencia_id: DEP_A,
        usuario_id: JEFE_A,
        ...extra,
      });

    it('solo firma el jefe de la dependencia', async () => {
      terceros.getDependenciasByPersona.mockResolvedValue([]);
      await expect(tomar()).rejects.toThrow(ForbiddenException);
      expect(simulado.escrituras).toHaveLength(0);
    });

    it('la primera de dos firmas es etapa 1; la segunda, la final con los firmantes anteriores', async () => {
      await expect(tomar()).resolves.toMatchObject({
        token: 'tk-firma',
        etapa_firma: ETAPA_FIRMA.PRIMERA,
        documento: { nuxeo_enlace: 'pdf-vigente' },
        firmantes_previos: [],
      });

      simulado.datos.documentos = [
        documentoEnFirma([
          {
            dependencia_id: DEP_B,
            nombre: 'Jefe B',
            cargo: 'Jefe',
            tipo_id: 'CC',
            identificacion: '9',
          },
        ]),
      ];
      await expect(tomar()).resolves.toMatchObject({
        etapa_firma: ETAPA_FIRMA.FINAL,
        firmantes_previos: [
          {
            nombre: 'Jefe B',
            cargo: 'Jefe',
            tipoId: 'CC',
            identificacion: '9',
          },
        ],
      });
    });

    it('si el jefe tenía abierto un PDF reemplazado no toma el turno', async () => {
      await expect(
        tomar({ fecha_generacion: '2026-12-10T10:00:00.000Z' }),
      ).rejects.toThrow(/El plan cambió/);
      expect(escriturasA('plan-mejoramiento/bloqueos')).toHaveLength(0);
    });

    it('si otra dependencia está firmando, dice cuál', async () => {
      simulado.respuestas.set(
        'plan-mejoramiento/bloqueos/',
        conflictoCrud({
          motivo: 'turno',
          turno: { dependencia_id: DEP_B, operacion: 'FIRMAR' },
        }),
      );
      await expect(tomar()).rejects.toThrow(
        'Está firmando Dependencia 20. Intente de nuevo en unos minutos.',
      );
    });

    describe('guardar', () => {
      const guardar = () =>
        servicio.guardarFirma(PLAN, {
          token: 'tk-firma',
          dependencia_id: DEP_A,
          usuario_id: JEFE_A,
          nuxeo_enlace_base: 'pdf-vigente',
          nuxeo_id: 88,
          nuxeo_enlace: 'pdf-firmado-a',
          firmante: {
            nombre: 'Jefe A',
            cargo: 'Jefe de Dependencia',
            tipoId: 'CC',
            identificacion: '1',
          },
        });
      const titular = (extra: any = {}) =>
        simulado.respuestas.set('plan-mejoramiento/bloqueos-verificacion', {
          Data: {
            es_titular: true,
            operacion: 'FIRMAR',
            dependencia_id: DEP_A,
            ...extra,
          },
        });

      it('sin el turno no guarda nada', async () => {
        titular({ es_titular: false });
        await expect(guardar()).rejects.toThrow(/venció o ya no le pertenece/);
        expect(escriturasA('documento/firmas')).toHaveLength(0);
      });

      it('guarda condicionado al PDF que se firmó y libera el turno si faltan firmas', async () => {
        titular();
        simulado.respuestas.set('documento/firmas', {
          Data: documentoEnFirma([{ dependencia_id: DEP_A }]),
        });
        await expect(guardar()).resolves.toEqual({
          firmado: true,
          firmas_pendientes: 1,
          enviado_auditor: false,
        });
        const [, , id, cuerpo] = escriturasA('documento/firmas')[0];
        expect(id).toBe('doc-plan');
        expect(cuerpo).toMatchObject({
          nuxeo_enlace_base: 'pdf-vigente',
          nuxeo_enlace: 'pdf-firmado-a',
          firma: { dependencia_id: DEP_A, tipo_id: 'CC', identificacion: '1' },
        });
        expect(
          escriturasA('plan-mejoramiento/bloqueos-liberacion'),
        ).toHaveLength(1);
        expect(escriturasA('plan-mejoramiento/transiciones')).toHaveLength(0);
      });

      it('con la última firma envía el plan al auditor usando el token', async () => {
        titular();
        simulado.respuestas.set('documento/firmas', {
          Data: documentoEnFirma([
            { dependencia_id: DEP_B },
            { dependencia_id: DEP_A },
          ]),
        });
        await expect(guardar()).resolves.toEqual({
          firmado: true,
          firmas_pendientes: 0,
          enviado_auditor: true,
        });
        const [, , , transicion] = escriturasA(
          'plan-mejoramiento/transiciones',
        )[0];
        expect(transicion).toMatchObject({
          estados_origen: [EN_FIRMA],
          estado_destino: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
          token: 'tk-firma',
        });
      });

      it('si otra firma se guardó antes, libera el turno y pide firmar el documento actual', async () => {
        titular();
        simulado.respuestas.set(
          'documento/firmas',
          conflictoCrud({ motivo: 'documento_cambio' }),
        );
        await expect(guardar()).rejects.toThrow(
          /Vuelva a firmar el documento actual/,
        );
        expect(
          escriturasA('plan-mejoramiento/bloqueos-liberacion'),
        ).toHaveLength(1);
      });
    });

    it('el resumen completa el envío al auditor si quedó pendiente tras la última firma', async () => {
      simulado.datos.documentos = [
        documentoEnFirma([
          { dependencia_id: DEP_A, usuario_id: JEFE_A },
          { dependencia_id: DEP_B, usuario_id: 9 },
        ]),
      ];
      await servicio.resumen(PLAN);
      const [, , , transicion] = escriturasA(
        'plan-mejoramiento/transiciones',
      )[0];
      expect(transicion).toMatchObject({
        estado_destino: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
        exigir_bloqueo_libre: true,
      });
    });
  });

  describe('reapertura y devolución', () => {
    beforeEach(() => {
      simulado.datos.plan.estado_id = EN_FIRMA;
      simulado.datos.documentos = [
        {
          _id: 'doc-plan',
          activo: true,
          metadatos: {
            plan_mejoramiento_id: PLAN,
            dependencias_firmantes: [DEP_A, DEP_B],
          },
        },
      ];
    });

    it('reabrir exige observación', async () => {
      await expect(
        servicio.reabrir(PLAN, {
          dependencia_id: DEP_A,
          usuario_id: JEFE_A,
          observacion: '  ',
        }),
      ).rejects.toThrow(/observación es obligatoria/);
    });

    it('al reabrir solo la dependencia que reabre pierde el check y el PDF deja de estar vigente', async () => {
      await servicio.reabrir(PLAN, {
        dependencia_id: DEP_A,
        usuario_id: JEFE_A,
        observacion: 'Corregir la meta',
      });
      const [, , , transicion] = escriturasA(
        'plan-mejoramiento/transiciones',
      )[0];
      expect(transicion).toMatchObject({
        estados_origen: [EN_FIRMA],
        estado_destino: ESTADO.CREANDO_PLAN_MEJORAMIENTO,
        exigir_bloqueo_libre: true,
        retirar_confirmaciones: [DEP_A],
        historial: {
          observacion: 'Plan reabierto por Dependencia 10: Corregir la meta',
        },
      });
      expect(escriturasA('documento')).toEqual([
        ['put', 'documento', 'doc-plan', { activo: false }],
      ]);
    });

    it('con una firma en curso no reabre', async () => {
      simulado.respuestas.set(
        'plan-mejoramiento/transiciones',
        conflictoCrud({
          motivo: 'turno',
          turno: { dependencia_id: DEP_B, operacion: 'FIRMAR' },
        }),
      );
      await expect(
        servicio.reabrir(PLAN, {
          dependencia_id: DEP_A,
          usuario_id: JEFE_A,
          observacion: 'x',
        }),
      ).rejects.toThrow(
        'Hay una firma en curso. Intente de nuevo cuando termine.',
      );
      expect(escriturasA('documento')).toHaveLength(0);
    });

    it('la devolución del auditor quita todos los checks y retira el PDF firmado', async () => {
      simulado.datos.plan.estado_id = ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR;
      await servicio.devolver(PLAN, {
        usuario_id: 900,
        usuario_rol: 'AUDITOR',
        observacion: 'Ajustar indicadores',
      });
      const [, , , transicion] = escriturasA(
        'plan-mejoramiento/transiciones',
      )[0];
      expect(transicion).toMatchObject({
        estados_origen: [ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR],
        estado_destino: ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
        vaciar_confirmaciones: true,
      });
      expect(escriturasA('documento')).toEqual([
        ['put', 'documento', 'doc-plan', { activo: false }],
      ]);
    });

    it('no devuelve un plan que no está en revisión', async () => {
      simulado.respuestas.set(
        'plan-mejoramiento/transiciones',
        conflictoCrud({ motivo: 'estado', estado_id: EN_FIRMA }),
      );
      await expect(
        servicio.devolver(PLAN, { usuario_id: 900, observacion: 'x' }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('fecha fin del plan', () => {
    it('no permite una fecha fin anterior a alguna acción', async () => {
      await expect(
        servicio.actualizarFechaFin(PLAN, {
          fecha_fin: '2027-04-15T05:00:00.000Z',
          usuario_id: JEFE_A,
        }),
      ).rejects.toThrow(/1 acción\(es\) terminan después/);
      expect(simulado.escrituras).toHaveLength(0);
    });

    it('guarda con la condición de plan editable y sin turno', async () => {
      await servicio.actualizarFechaFin(PLAN, {
        fecha_fin: '2027-11-28T05:00:00.000Z',
        usuario_id: JEFE_A,
      });
      expect(escriturasA('plan-mejoramiento/campos-formulacion')).toEqual([
        [
          'put',
          'plan-mejoramiento/campos-formulacion',
          PLAN,
          {
            fecha_fin: '2027-11-28T05:00:00.000Z',
            estados_permitidos: expect.any(Array),
          },
        ],
      ]);
    });
  });

  describe('auditorías externas (#955)', () => {
    const ESTADO_ACCION = environment.ACCION_MEJORA_ESTADO;
    beforeEach(() => {
      Object.assign(simulado.datos.plan, {
        auditoria_id: undefined,
        auditoria_externa_id: EXTERNA,
        confirmaciones: [{ dependencia_id: DEP_A }, { dependencia_id: DEP_B }],
      });
      // Acciones: una por hallazgo externo; la de Planeación ya conforme
      simulado.datos.acciones = [
        {
          _id: ACCION_1,
          fecha_fin: '2027-03-31T05:00:00.000Z',
          hallazgo_id: HALLAZGO_EXT_1,
          estado_id: ESTADO_ACCION.APROBADA,
        },
        {
          _id: ACCION_2,
          fecha_fin: '2027-04-30T05:00:00.000Z',
          hallazgo_id: HALLAZGO_EXT_2,
        },
      ];
      simulado.respuestas.set('plan-mejoramiento/bloqueos/', {
        Data: {
          token: 'tk-envio',
          fecha_expiracion: '2026-12-22T15:05:00.000Z',
        },
      });
    });
    const enviar = () =>
      servicio.enviarAlAuditor(PLAN, {
        usuario_id: JEFE_A,
        usuario_rol: 'JEFE_DEPENDENCIA',
      });

    it('confirman las dependencias de los hallazgos, aunque no lideren acciones', async () => {
      simulado.datos.responsables = [];
      const resumen: any = await servicio.resumen(PLAN);
      expect(resumen.tipo).toBe('externa');
      expect(
        resumen.dependencias
          .filter((d) => d.requerida)
          .map((d) => d.dependencia_id),
      ).toEqual([DEP_A, DEP_B]);
      expect(resumen.dependencias[0].hallazgos_asignados).toBe(1);
      expect(resumen.documento).toBeNull();
    });

    it('con todo confirmado envía al auditor con el turno ENVIAR, sin generar documento', async () => {
      await expect(enviar()).resolves.toEqual({
        enviado_auditor: true,
        estado_id: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
      });
      const [, , turno] = escriturasA('plan-mejoramiento/bloqueos')[0];
      expect(turno).toMatchObject({
        operacion: 'ENVIAR',
        dependencias_requeridas: [DEP_A, DEP_B],
      });
      const [, , , transicion] = escriturasA(
        'plan-mejoramiento/transiciones',
      )[0];
      expect(transicion).toMatchObject({
        estado_destino: ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR,
        token: 'tk-envio',
      });
      expect(nuxeo.subirDocumento).not.toHaveBeenCalled();
      expect(plantilla.get).not.toHaveBeenCalled();
    });

    it('no envía si un hallazgo no tiene acciones o hay acciones no conformes, y dice por qué', async () => {
      simulado.datos.acciones = [
        {
          _id: ACCION_1,
          fecha_fin: '2027-03-31T05:00:00.000Z',
          hallazgo_id: HALLAZGO_EXT_1,
          estado_id: ESTADO_ACCION.RECHAZADA,
        },
      ];
      const error: any = await enviar().catch((e) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse().motivos).toEqual([
        '1 hallazgo(s) no tienen acciones.',
        '1 acción(es) no conformes: corríjalas antes de enviar.',
      ]);
      expect(escriturasA('plan-mejoramiento/bloqueos')).toHaveLength(0);
    });

    it('la última confirmación envía el plan al auditor', async () => {
      simulado.datos.plan.confirmaciones = [{ dependencia_id: DEP_A }];
      const todas = [{ dependencia_id: DEP_A }, { dependencia_id: DEP_B }];
      simulado.respuestas.set('plan-mejoramiento/confirmaciones/', () => {
        simulado.datos.plan.confirmaciones = todas;
        return { Data: { confirmaciones: todas } };
      });
      terceros.getDependenciasByPersona.mockResolvedValue([DEP_B]);
      await expect(
        servicio.confirmar(PLAN, {
          dependencia_id: DEP_B,
          usuario_id: 600,
          usuario_rol: 'JEFE_DEPENDENCIA',
        }),
      ).resolves.toMatchObject({
        confirmado: true,
        enviado_auditor: true,
        documento_generado: false,
      });
    });

    it('si falla el envío libera el turno y el plan sigue en formulación', async () => {
      simulado.respuestas.set(
        'plan-mejoramiento/transiciones',
        conflictoCrud({ motivo: 'turno' }),
      );
      await expect(enviar()).rejects.toThrow(ConflictException);
      expect(escriturasA('plan-mejoramiento/bloqueos-liberacion')).toEqual([
        [
          'put',
          'plan-mejoramiento/bloqueos-liberacion',
          PLAN,
          { token: 'tk-envio' },
        ],
      ]);
    });

    describe('una acción no conforme devuelve el plan', () => {
      const devolver = () =>
        servicio.devolverPorAccion(PLAN, {
          accion_mejora_id: ACCION_1,
          usuario_id: 900,
          usuario_rol: 'AUDITOR',
          observacion: 'Falta soporte',
        });
      beforeEach(() => {
        simulado.datos.plan.estado_id =
          ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR;
        Object.assign(simulado.datos.acciones[0], {
          plan_mejoramiento_id: PLAN,
          estado_id: ESTADO_ACCION.RECHAZADA,
        });
        // La acción la lidera B, pero el hallazgo está asignado a A
        simulado.datos.responsables = [
          {
            accion_mejora_id: ACCION_1,
            dependencia_id: DEP_B,
            dependencia_lider: true,
          },
        ];
        simulado.datos.hallazgosExternos.push({
          _id: 'otro',
          dependencia_id: [DEP_C],
        });
      });

      it('quita el check de las dependencias del hallazgo y de quien lidera, no el de las demás', async () => {
        await devolver();
        const [, , , transicion] = escriturasA(
          'plan-mejoramiento/transiciones',
        )[0];
        expect(transicion).toMatchObject({
          estados_origen: [ESTADO.REVISION_PLAN_MEJORAMIENTO_AUDITOR],
          estado_destino: ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
          retirar_confirmaciones: [DEP_A, DEP_B],
          historial: { observacion: 'Falta soporte' },
        });
        expect(transicion.vaciar_confirmaciones).toBeUndefined();
      });

      it('si el plan ya estaba devuelto por otra acción, solo quita los checks', async () => {
        simulado.respuestas.set(
          'plan-mejoramiento/transiciones',
          conflictoCrud({
            motivo: 'estado',
            estado_id: ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
          }),
        );
        await expect(devolver()).resolves.toMatchObject({
          estado_id: ESTADO.RECHAZADO_PLAN_MEJORAMIENTO,
        });
        const [, , , cuerpo] = escriturasA(
          'plan-mejoramiento/confirmaciones-retiro',
        )[0];
        expect(cuerpo.dependencia_ids).toEqual([DEP_A, DEP_B]);
      });

      it('no devuelve un plan aprobado, ni por una acción conforme o de otro plan, ni un plan interno', async () => {
        simulado.respuestas.set(
          'plan-mejoramiento/transiciones',
          conflictoCrud({
            motivo: 'estado',
            estado_id: ESTADO.APROBADO_PLAN_MEJORAMIENTO,
          }),
        );
        await expect(devolver()).rejects.toThrow(ConflictException);
        expect(
          escriturasA('plan-mejoramiento/confirmaciones-retiro'),
        ).toHaveLength(0);

        simulado.escrituras.length = 0;
        simulado.datos.acciones[0].estado_id = ESTADO_ACCION.APROBADA;
        await expect(devolver()).rejects.toThrow(/no conforme/);
        simulado.datos.acciones[0].plan_mejoramiento_id = AUDITORIA;
        await expect(devolver()).rejects.toThrow(/no pertenece/);
        Object.assign(simulado.datos.plan, {
          auditoria_id: AUDITORIA,
          auditoria_externa_id: undefined,
        });
        await expect(devolver()).rejects.toThrow(BadRequestException);
        expect(simulado.escrituras).toHaveLength(0);
      });
    });

    it('al eliminar una acción quita el check de la dependencia del hallazgo aunque lidere otra', async () => {
      simulado.datos.acciones[0].plan_mejoramiento_id = PLAN;
      simulado.datos.responsables = [
        {
          accion_mejora_id: ACCION_1,
          dependencia_id: DEP_B,
          dependencia_lider: true,
        },
      ];
      await expect(
        servicio.prepararEdicion(PLAN, { accion_mejora_id: ACCION_1 }),
      ).resolves.toEqual({ confirmaciones_retiradas: [DEP_A, DEP_B] });
    });

    it('mientras se envía, los avisos hablan de envío y no de firma', async () => {
      const ocupado = conflictoCrud({
        motivo: 'turno',
        turno: { dependencia_id: DEP_B, operacion: 'ENVIAR' },
      });
      simulado.respuestas.set('plan-mejoramiento/bloqueos/', ocupado);
      await expect(enviar()).rejects.toThrow(
        'Se está enviando el plan al auditor. Intente de nuevo en unos minutos.',
      );
      simulado.respuestas.set(
        'plan-mejoramiento/confirmaciones-retiro',
        ocupado,
      );
      await expect(
        servicio.prepararEdicion(PLAN, { dependencia_ids: [DEP_A] }),
      ).rejects.toThrow(/enviando el plan/);
    });

    it('no genera documento para un plan externo', async () => {
      await expect(
        servicio.generarDocumento(PLAN, { usuario_id: JEFE_A }),
      ).rejects.toThrow(/no generan documento/);
    });
  });

  it('antes de eliminar una acción quita el check de quien la lidera', async () => {
    await servicio.prepararEdicion(PLAN, { accion_mejora_id: ACCION_2 });
    expect(escriturasA('plan-mejoramiento/confirmaciones-retiro')).toEqual([
      [
        'put',
        'plan-mejoramiento/confirmaciones-retiro',
        PLAN,
        { dependencia_ids: [DEP_B], estados_permitidos: expect.any(Array) },
      ],
    ]);
  });
});
