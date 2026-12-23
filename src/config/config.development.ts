export const developmentConfig = {
  ID_DEPENDENCIA_OCI: 32,

  PLANTILLA_CARGUE_MASIVO_AUDITORIAS: '3bec3c19-2aef-449b-9283-fc9d60842c1d',
  // UUID en Nuxeo (pruebas) de plantilla_hallazgos_externos.xlsx, registrada en #970
  PLANTILLA_CARGUE_MASIVO_HALLAZGOS_EXTERNOS: '07e2043c-a573-43fc-aa9d-f3c645cfb1a5',

  PLANTILLAS: {
    CARTA_PRESENTACION: '6b05ea1816e92dc09c04e352',
    PROGRAMA_TRABAJO: '69970162f2322bbb590c4cd9',
    SOLICITUD_INFORMACION: '6b1a80ec3b0f9f38f7560dfb',
    PLAN_ANUAL_AUDITORIA: '699624983a96467a89e4292f',
    INFORME_AUDITORIA_INTERNA: '6b1b32020c53210dcb4c6eff',
    INFORME_SEGUIMIENTO: '6afb933042f9e3dc00aaf276',
    PLAN_MEJORAMIENTO: '6a21cbd573276beecaede2dc'
  },

  TIPO_PARAMETRO: {
    VIGENCIA: 121,
    TIPO_EVALUACION: 136,
    PLAN_ESTADO: 138,
    AUDITORIA_ESTADO: 159,
    AUDITORIA_PADRE_ESTADO: 160,
    CRONOGRAMA: 139,
    TIPO_PROCESO: 140,
    MACROPROCESO: 148,
    PROCESO: 149,
    CARGO_LIDER: 150,
    CARGO_RESPONSABLE: 151,
    ACCION_ESTADOS: 171,
  },

  TIPO_EVALUACION: {
    AUDITORIA_INTERNA: 6770,
    SEGUIMIENTO: 6771,
    INFORME: 6772,
    // Parámetro "Auditoría Externa" del tipo TE (creado por el SQL de #970 en Parámetros de pruebas)
    AUDITORIA_EXTERNA: 8459,
  },

  ESTADO_AUDITORIA_EXTERNA: {
    // Parámetro "Registrada" del tipo EST_AUD_EXT (creado por el SQL de #970 en Parámetros de pruebas)
    REGISTRADA: 8460,
  },

  DOCUMENTO: {
    /** documento.tipo_id del informe final en PDF. */
    TIPO_INFORME_FINAL: 7093,
  },

  MESES: {
    ENERO: 6779,
    FEBRERO: 6780,
    MARZO: 6781,
    ABRIL: 6782,
    MAYO: 6783,
    JUNIO: 6784,
    JULIO: 6785,
    AGOSTO: 6786,
    SEPTIEMBRE: 6787,
    OCTUBRE: 6788,
    NOVIEMBRE: 6789,
    DICIEMBRE: 6795,
  },

  PLAN_ESTADO: {
    EN_BORRADOR_ID: 6790,
    EN_RECHAZO_ID: 6806,
    EN_REVISION_JEFE_ID: 6791,
    APROBADO_JEFE_ID: 6792,
    EN_REVISION_SECRETARIO_ID: 6793,
    APROBADO_SECRETARIO_ID: 6794,
    RECHAZADO: 6806,
  },

  AUDITORIA_PADRE_ESTADO: {
    BORRADOR_ID: 7096,
    APROBADA_PAA_ID: 7097,
    CON_MODIFICACION_EXTEMPORANEA_ID: 7098,
  },

  ESTADOS_INFORME_AUDITORIA_PRELIMINAR: [
    7069, 7070, 7071, 7072, 7073, 7074, 7075, 7076,
  ],

  AUDITORIA_ESTADO: {
    APROBADO_INFORME_FINAL_JEFE: 7079,
  },

  PLAN_MEJORAMIENTO_ESTADO: {
    SIN_PLAN_MEJORAMIENTO: 7081,
    CREANDO_PLAN_MEJORAMIENTO: 7082,
    REVISION_PLAN_MEJORAMIENTO_AUDITOR: 7083,
    APROBADO_PLAN_MEJORAMIENTO: 7084,
    RECHAZADO_PLAN_MEJORAMIENTO: 7085,
    FIN_PLAN_MEJORAMIENTO: 7086,
    // #979 PROVISIONAL: «En firma de dependencias» aún no existe en Parámetros. Se propone en la máquina de
    // estados; cuando se cree, reemplazar -1 por su Id (también en el MF).
    FIRMA_DEPENDENCIAS_PLAN_MEJORAMIENTO: -1,
  },

  /** PDF del plan de mejoramiento (#979): tipo en documento (Parámetros) y en el gestor documental */
  DOCUMENTO_PLAN_MEJORAMIENTO: {
    TIPO_ID: 7169,
    ID_TIPO_DOCUMENTO_GESTOR: 201,
  },

  ACCION_MEJORA_ESTADO: {
    PENDIENTE_REVISION: 7160,
    APROBADA: 7161,
    RECHAZADA: 7163,
  },

  ACCION_MEJORA: {
    /** documento.tipo_id de los soportes de avance que carga el auditado. */
    TIPO_DOCUMENTO_SOPORTE_AVANCE: 7170,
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
