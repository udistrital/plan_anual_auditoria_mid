export const productionConfig = {
  ID_DEPENDENCIA_OCI: 32,

  PLANTILLA_CARGUE_MASIVO_AUDITORIAS: '54b6a092-d7d6-45bd-b06f-f6be22a2cdd6',
  // UUID en Nuxeo (producción) de plantilla_hallazgos_externos.xlsx, registrada en #970
  PLANTILLA_CARGUE_MASIVO_HALLAZGOS_EXTERNOS: '2e6fdf11-63f3-4371-a26b-2b4b0296bf23',

  PLANTILLAS: {
    CARTA_PRESENTACION: '6b05ea593d4a9dcdd15e8bfc',
    PROGRAMA_TRABAJO: '69970162f2322bbb590c4cd9',
    SOLICITUD_INFORMACION: '6b1a81a7b7fab47d47d4a131',
    PLAN_ANUAL_AUDITORIA: '699624983a96467a89e4292f',
    INFORME_AUDITORIA_INTERNA: '6afb81df875cd12f06c7ef6a',
    INFORME_SEGUIMIENTO: '6afb934c79ce5d3f23fe3c0f',
    PLAN_MEJORAMIENTO: '6a21cbd573276beecaede2dc'
  },

  TIPO_PARAMETRO: {
    VIGENCIA: 100,
    TIPO_EVALUACION: 101,
    PLAN_ESTADO: 103,
    AUDITORIA_ESTADO: 110,
    AUDITORIA_PADRE_ESTADO: 111,
    CRONOGRAMA: 102,
    TIPO_PROCESO: 104,
    MACROPROCESO: 108,
    PROCESO: 109,
    ACCION_ESTADOS: 0,
  },

  TIPO_EVALUACION: {
    AUDITORIA_INTERNA: 5246,
    SEGUIMIENTO: 5247,
    INFORME: 5248,
    // TODO(#970): id del parámetro "Auditoría Externa" (lo crea el SQL de Parámetros; falta ejecutarlo en producción)
    AUDITORIA_EXTERNA: 0,
  },

  ESTADO_AUDITORIA_EXTERNA: {
    // TODO(#970): id del parámetro "Registrada" (lo crea el SQL de Parámetros; falta ejecutarlo en producción)
    REGISTRADA: 0,
  },

  DOCUMENTO: {
    /** documento.tipo_id del informe final en PDF. */
    TIPO_INFORME_FINAL: 5280,
  },

  MESES: {
    ENERO: 5249,
    FEBRERO: 5250,
    MARZO: 5251,
    ABRIL: 5252,
    MAYO: 5253,
    JUNIO: 5254,
    JULIO: 5255,
    AGOSTO: 5256,
    SEPTIEMBRE: 5257,
    OCTUBRE: 5258,
    NOVIEMBRE: 5259,
    DICIEMBRE: 5260,
  },

  PLAN_ESTADO: {
    EN_BORRADOR_ID: 5261,
    EN_REVISION_JEFE_ID: 5262,
    APROBADO_JEFE_ID: 5263,
    EN_REVISION_SECRETARIO_ID: 5264,
    APROBADO_SECRETARIO_ID: 5265,
    RECHAZADO: 5266,
  },

  AUDITORIA_PADRE_ESTADO: {
    BORRADOR_ID: 5337,
    APROBADA_PAA_ID: 5338,
    CON_MODIFICACION_EXTEMPORANEA_ID: 5339,
  },

  ESTADOS_INFORME_AUDITORIA_PRELIMINAR: [
    5319, 5320, 5321, 5322, 5323, 5324, 5325, 5326,
  ],

  AUDITORIA_ESTADO: {
    APROBADO_INFORME_FINAL_JEFE: 5329,
  },

  PLAN_MEJORAMIENTO_ESTADO: {
    SIN_PLAN_MEJORAMIENTO: 5331,
    CREANDO_PLAN_MEJORAMIENTO: 5332,
    REVISION_PLAN_MEJORAMIENTO_AUDITOR: 5333,
    APROBADO_PLAN_MEJORAMIENTO: 5334,
    RECHAZADO_PLAN_MEJORAMIENTO: 5335,
    FIN_PLAN_MEJORAMIENTO: 5336,
    // #979 PROVISIONAL: «En firma de dependencias» aún no existe en Parámetros. Se propone en la máquina de
    // estados; cuando se cree, reemplazar -1 por su Id (también en el MF).
    FIRMA_DEPENDENCIAS_PLAN_MEJORAMIENTO: -1,
  },

  /** PDF del plan de mejoramiento (#979): tipo en documento (Parámetros) y en el gestor documental */
  DOCUMENTO_PLAN_MEJORAMIENTO: {
    TIPO_ID: 0, // TODO: crear los parámetros en producción (igual que en el MF)
    ID_TIPO_DOCUMENTO_GESTOR: 0,
  },

  ACCION_MEJORA_ESTADO: {
    PENDIENTE_REVISION: 0,
    APROBADA: 0,
    RECHAZADA: 0,
  },

  ACCION_MEJORA: {
    /** documento.tipo_id de los soportes de avance que carga el auditado. */
    TIPO_DOCUMENTO_SOPORTE_AVANCE: 0,
    /** Calificación (%) desde la que una acción se considera eficaz. */
    UMBRAL_EFICACIA: 80,
    /** Días antes de fecha_fin desde los que una acción no eficaz está en riesgo. */
    DIAS_RIESGO: 30,
    /** accion_mejora.tipo_id → nombre (mismos valores de modal-registrar-accion del MF). */
    TIPOS: { 1: 'Preventiva', 2: 'Correctiva' } as Record<number, string>,
  },

  CARGO: {
    JEFE_DEPENDENCIA_ID: 312,
    ASISTENTE_DEPENDENCIA_ID: 320,
  },
};
