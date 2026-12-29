import { firstValueFrom } from 'rxjs';
import { Injectable } from '@nestjs/common';
import { AuditoriaService } from 'src/application/auditoria/auditoria.service';
import { environment } from 'src/config/configuration';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { NuxeoService } from 'src/shared/services/nuxeo.service';
import { OikosService } from 'src/shared/services/oikos.service';
import { PlantillasMidService } from 'src/shared/services/plantillas-mid.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import {
  resolverDescripcionesHallazgos,
  resolverDescripcionesTemas,
  resolverTextoEnriquecido,
} from 'src/shared/utils/descripcion-nuxeo.util';
import { esHtmlVacio } from 'src/shared/utils/html.util';
import { nombreTercero } from 'src/shared/utils/nombre-completo.util';

const {
  PLANTILLAS,
  TIPO_EVALUACION,
  ESTADOS_INFORME_AUDITORIA_PRELIMINAR,
  CARGO,
  logoUDistrital,
  logoSIGUD
} = environment;

const SIN_AUDITOR = 'Sin auditor asignado.';
const SIN_JEFE_OCI =
  'No se encontró el jefe de la Oficina Asesora de Control Interno';
const CARGO_AUDITOR = 'Auditor';
const CARGO_AUDITOR_LIDER = 'Auditor líder';
const CARGO_JEFE_OCI = 'Jefe Oficina de Control Interno';
const ROLES_AUDITOR = new Set([
  'AUDITOR_EXPERTO',
  'AUDITOR',
  'AUDITOR_ASISTENTE',
]);

interface AuditorInforme {
  nombre: string;
  cargo: string;
}

@Injectable()
export class PlantillaInformeAuditoriaService {
  constructor(
    private readonly plantillasMidService: PlantillasMidService,
    private readonly auditoriaCrudService: AuditoriaCrudService,
    private readonly auditoriaService: AuditoriaService,
    private readonly tercerosService: TercerosHelperService,
    private readonly oikosService: OikosService,
    private readonly nuxeoService: NuxeoService
  ) {}

  async get(idAuditoria: string) {
    const auditoriaRespuesta = await this.auditoriaService.getOne(idAuditoria);
    const infoParaPlantilla = await this.organizarData({
      auditoria: auditoriaRespuesta?.Data || {},
    });
    return await this.plantillasMidService.post(
      '/v1/plantilla/renderizar',
      infoParaPlantilla,
    );
  }

  private async organizarData(dataAuditoria: any) {
    try {
      const auditoria = dataAuditoria.auditoria;
      if (!auditoria?._id) {
        throw new Error(
          'No se encontró la auditoría para generar la plantilla',
        );
      }

      const informe = await this.obtenerInformeAuditoria(auditoria._id);
      if (!informe?._id) {
        throw new Error('No se encontró el informe asociado a la auditoría');
      }

      const [temas, hallazgos] = await Promise.all([
        this.obtenerComponentesInforme('tema', informe._id),
        this.obtenerComponentesInforme('hallazgo' , informe._id),
      ]);

      const { respuestasPorHallazgo, observacionesAuditorPorHallazgo } =
        await this.obtenerObservacionesPorHallazgo(hallazgos);

      const [temasProcesados, hallazgosProcesados] = await Promise.all([
        this.procesarDescripcionTemas(temas),
        this.procesarDescripcionHallazgos(hallazgos),
      ]);
      const temasReestructurados = await this.reestructurarTemas(    
        temasProcesados,
        hallazgosProcesados,
        respuestasPorHallazgo,
        observacionesAuditorPorHallazgo,
      );
      const esPreliminar = await this.esInformePreliminar(auditoria._id);
      // La preliminar usa fecha_emision y la final usa fecha_emision_final.
      const [anio, mes, dia] = this.seleccionarFechaEmision(informe, esPreliminar);
      const tituloInforme = this.generarTituloInforme(
        auditoria.tipo_evaluacion_id,
        auditoria.titulo,
        esPreliminar,
      );
      // El auditor responsable se expone tanto en el preliminar como en el final 
      const [jefeOci, auditores, dependencias] = await Promise.all([
        this.tercerosService.getJefeOCI(),
        this.obtenerAuditoresAsignados(auditoria._id),
        this.obtenergrupoDependencias(auditoria.dependencia_id),
      ]);

      const infoParaPlantilla = {
        plantilla_id: PLANTILLAS.INFORME_AUDITORIA_INTERNA,
        data: {
          logoUDistrital: logoUDistrital,
          logoSIGUD: logoSIGUD,
          consecutivo: auditoria.consecutivo_no_auditoria,
          fecha_emision: {
            dia: dia,
            mes: mes,
            anio: anio,
          },
          informe: {
            titulo: tituloInforme,
            dependencias: dependencias,
            macroproceso: auditoria.macroproceso,
            proceso: auditoria.proceso,
            dependencia: auditoria.proceso_nombre[0] + ' / ' + auditoria.dependencia_nombre[0],
            lider: auditoria.datos_dependencias[0]?.jefe_nombre,
            responsable: auditoria.datos_dependencias[0]?.asistente_nombre,
            objetivo: auditoria.objetivo,
            alcance: auditoria.alcance,
            criterios: auditoria.criterio,
            muestra: informe.muestra,
          },
          aspectos_generales: informe.aspecto_general,
          temas: temasReestructurados,
          // Sección "Informe Final" eliminada por issue #958: se deja de enviar el campo
          // informe_final a la plantilla. Se conserva en el modelo del informe (CRUD) por
          // compatibilidad con registros existentes. Para reactivarla, restaurar la línea:
          //   informe_final: (informe.informe_final),
          // El editor guarda `<p><br></p>` cuando queda en blanco: se envía vacío para que la
          // plantilla no imprima el título de la sección (issue #994)
          observaciones_conclusiones: esHtmlVacio(informe.observacion_conclusion)
            ? ''
            : informe.observacion_conclusion,
          notas: esHtmlVacio(informe.nota) ? '' : informe.nota,
          jefe_oci: jefeOci || SIN_JEFE_OCI,
          auditor_responsable: auditores[0]?.nombre ?? SIN_AUDITOR,
          // Tabla "Proyectó / Aprobó" y firma electrónica: en el informe preliminar y en el final (issue #976)
          elaboracion: {
            proyecto: auditores.length
              ? auditores
              : [{ nombre: SIN_AUDITOR, cargo: CARGO_AUDITOR }],
            aprobo: { nombre: jefeOci || SIN_JEFE_OCI, cargo: CARGO_JEFE_OCI },
          },
          es_preliminar: esPreliminar,
        },
      };
      return infoParaPlantilla;
    } catch (error: any) {
      // Se conserva el motivo original en el log para diagnóstico (el 500 al cliente es genérico)
      console.error(
        'Error al organizar los datos para la plantilla del Informe de Auditoría:',
        error?.message ?? error,
      );
      const newError = new Error(
        `Error al organizar los datos para la plantilla del Informe de Auditoría: ${error?.message ?? error}`,
      );
      newError.stack = error.stack;
      throw newError;
    }
  }

  private async obtenerInformeAuditoria(idAuditoria: string) {
    const params = {
      query: `auditoria_id:${idAuditoria},activo:true`,
      limit: 1,
    };
    const respuestaInforme = await this.auditoriaCrudService.traerDataCrud(
      'informe',
      null,
      params,
    );
    return respuestaInforme.Data[0];
  }

  /**
   * - Preliminar: usa informe.fecha_emision.
   * - Final: usa informe.fecha_emision_final; si no existe, usa fecha_emision solo para compatibilidad
   *   con registros históricos.
   */
  private seleccionarFechaEmision(
    informe: any,
    esPreliminar: boolean,
  ): [string, string, string] {
    const fecha = esPreliminar
      ? informe.fecha_emision
      : (informe.fecha_emision_final ?? informe.fecha_emision);

    if (!fecha) {
      throw new Error('El informe no tiene fecha de emisión');
    }

    const [anio, mes, dia] = String(fecha).split('T')[0].split('-');
    return [anio, mes, dia];
  }

  private async obtenerComponentesInforme(tipo: string, idInforme: string) {
    const queryExtra = tipo === 'hallazgo' ? ',rechazado:false' : '';
    const params = {
      query: `informe_id:${idInforme},activo:true${queryExtra}`,
      limit: 0,
    };
    const respuesta = await this.auditoriaCrudService.traerDataCrud(
      tipo,
      null,
      params,
    );
    return respuesta.Data || [];
  }

  private generarTituloInforme(
    tipo_evaluacion_id: number,
    auditoriaTitulo: string,
    esPreliminar: boolean,
  ) {
    const tipo =
      tipo_evaluacion_id === TIPO_EVALUACION.AUDITORIA_INTERNA
        ? 'Auditoría Interna'
        : 'Auditoría de Seguimiento';

    const sufijo = esPreliminar ? 'Preliminar' : 'Final';

    return `${tipo}: ${auditoriaTitulo} - ${sufijo}`;
  }

  // Determina si el estado actual de la auditoría corresponde a un informe preliminar
  private async esInformePreliminar(idAuditoria: string): Promise<boolean> {
    const params = {
      query: `auditoria_id:${idAuditoria},activo:true,actual:true`,
      limit: 1,
    };
    const respuesta = await this.auditoriaCrudService.traerDataCrud(
      'auditoria-estado',
      null,
      params,
    );
    const estadoId = Number(respuesta?.Data?.[0]?.estado_id);
    return ESTADOS_INFORME_AUDITORIA_PRELIMINAR.includes(estadoId);
  }

  private async reestructurarTemas(
    temas: any[],
    hallazgos: any[],
    respuestasPorHallazgo: Map<string, any[]> = new Map(),
    observacionesAuditorPorHallazgo: Map<string, string> = new Map(),
  ) {
    // Los temas van dentro de la sección "2. Desarrollo de la auditoría": 2.1, 2.2...
    // Los hallazgos se numeran de forma consecutiva dentro del tema (2.1.1, 2.1.2...), sin
    // reiniciar por eje temático, que se imprime sin número (issue #994).
    // Debe mantenerse en sync con `numeracion-hallazgos.util.ts` del frontend.
    return temas.map(({ subtema, ...data }, indiceTema) => {
      const numeroTema = `2.${indiceTema + 1}`;
      let contadorSubtema = 0;
      let contadorHallazgo = 0;
      return {
        ...data,
        numero: numeroTema,
        descripcion_titulo: esHtmlVacio(data.descripcion_titulo)
          ? ''
          : data.descripcion_titulo,
        subtemas:
          subtema?.filter((sub: any) => sub.activo !== false).map((sub: any) => ({
            ...sub,
            // La plantilla vigente no lo usa; se conserva por compatibilidad con las anteriores
            numero: `${indiceTema + 2}.${++contadorSubtema}`,
            descripcion: esHtmlVacio(sub.descripcion) ? '' : sub.descripcion,
            hallazgos: hallazgos
              .filter((h) => h.subtema_id?.toString() === sub._id?.toString())
              .map((h) => ({
                ...h,
                numero: `${numeroTema}.${++contadorHallazgo}`,
                // Respuestas de las dependencias de este hallazgo (issue #958)
                respuestas: respuestasPorHallazgo.get(h._id?.toString()) ?? [],
                observacion_auditor:
                  observacionesAuditorPorHallazgo.get(h._id?.toString()) ?? '',
              })),
          })) ?? [],
      };
    });
  }

  /**
   * Separa las observaciones del auditor de las respuestas de dependencias por hallazgo.
   * Los contenidos enriquecidos se resuelven desde Nuxeo cuando contienen imágenes.
   */
  private async obtenerObservacionesPorHallazgo(hallazgos: any[]): Promise<{
    respuestasPorHallazgo: Map<string, any[]>;
    observacionesAuditorPorHallazgo: Map<string, string>;
  }> {
    const respuestasPorHallazgo = new Map<string, any[]>();
    const observacionesAuditorPorHallazgo = new Map<string, string>();
    const ids = (hallazgos ?? [])
      .map((h) => h._id?.toString())
      .filter((id): id is string => !!id);
    if (!ids.length) {
      return { respuestasPorHallazgo, observacionesAuditorPorHallazgo };
    }

    let observaciones: any[];
    try {
      const params = {
        query: `hallazgo_id__in:${ids.join('|')},activo:true`,
        limit: 0,
      };
      const respuesta = await this.auditoriaCrudService.traerDataCrud(
        'observacion',
        null,
        params,
      );
      if (!Array.isArray(respuesta?.Data)) {
        throw new Error('La consulta de observaciones no devolvió una lista de datos.');
      }
      observaciones = respuesta.Data;
    } catch (error) {
      const detalle = error instanceof Error ? error.message : String(error);
      throw new Error(
        `No se pudieron consultar las observaciones para el informe: ${detalle}`,
      );
    }

    const cacheDependencia = new Map<number, string>();

    for (const obs of observaciones) {
      const hallazgoId: string = obs.hallazgo_id?.toString();
      if (!hallazgoId) continue;

      const esObservacionAuditor = ROLES_AUDITOR.has(obs.usuario_rol);
      const dependenciasIds: number[] = esObservacionAuditor
        ? []
        : this.normalizarDependenciaIds(obs.dependencia_id);
      if (!esObservacionAuditor && !dependenciasIds.length) continue;

      let contenido = '';
      try {
        contenido = await resolverTextoEnriquecido(
          obs.observacion,
          async (uuid) => {
            const documento = await firstValueFrom(
              this.nuxeoService.obtenerPorUUID(uuid),
            );
            if (typeof documento !== 'string' || !documento.trim()) {
              throw new Error(
                `El gestor documental no devolvió contenido para el documento ${uuid}.`,
              );
            }
            return documento;
          },
        );
      } catch (error) {
        const detalle = error instanceof Error ? error.message : String(error);
        throw new Error(
          `No se pudo recuperar una observación del hallazgo ${hallazgoId}: ${detalle}`,
        );
      }
      if (esHtmlVacio(contenido)) continue;

      if (esObservacionAuditor) {
        if (!observacionesAuditorPorHallazgo.has(hallazgoId)) {
          observacionesAuditorPorHallazgo.set(hallazgoId, contenido);
        }
        continue;
      }

      for (const dependenciaId of dependenciasIds) {
        const nombre = await this.nombreDependencia(
          dependenciaId,
          cacheDependencia,
        );
        const lista = respuestasPorHallazgo.get(hallazgoId) ?? [];
        lista.push({
          dependencia_id: dependenciaId,
          encabezado: `Respuesta ${nombre}`,
          contenido,
        });
        respuestasPorHallazgo.set(hallazgoId, lista);
      }
    }

    return { respuestasPorHallazgo, observacionesAuditorPorHallazgo };
  }

  private normalizarDependenciaIds(valor: unknown): number[] {
    const valores = Array.isArray(valor) ? valor : valor == null ? [] : [valor];
    return Array.from(
      new Set(
        valores
          .map(Number)
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    );
  }

  /** Nombre de la dependencia por id, con caché para no repetir llamadas a Oikos. */
  private async nombreDependencia(
    dependenciaId: number,
    cache: Map<number, string>,
  ): Promise<string> {
    if (cache.has(dependenciaId)) return cache.get(dependenciaId)!;
    let nombre = `Dependencia ${dependenciaId}`;
    try {
      const dependencia = await this.oikosService.traerData(
        'dependencia',
        dependenciaId,
        null,
      );
      if (dependencia?.Nombre) nombre = dependencia.Nombre;
    } catch (error) {
      console.error(
        `No se pudo obtener el nombre de la dependencia ${dependenciaId}:`,
        error,
      );
    }
    cache.set(dependenciaId, nombre);
    return nombre;
  }

  // Auditores activos de la auditoría, con el líder primero. Los que no aparecen en Terceros se omiten
  private async obtenerAuditoresAsignados(
    auditoriaId: string,
  ): Promise<AuditorInforme[]> {
    const params = {
      query: `auditoria_id:${auditoriaId},activo:true`,
      limit: 0,
    };
    const auditores: any[] = await this.auditoriaCrudService
      .traerDataCrud('auditor', null, params)
      .then((data) => data?.Data ?? []);
    const ordenados = [
      ...auditores.filter((a) => a.auditor_lider),
      ...auditores.filter((a) => !a.auditor_lider),
    ];
    const terceros = await Promise.all(
      ordenados.map((a) => this.tercerosService.getTerceroById(a.auditor_id)),
    );
    return ordenados
      .map((a, i) => ({
        nombre: nombreTercero(terceros[i]),
        cargo: a.auditor_lider ? CARGO_AUDITOR_LIDER : CARGO_AUDITOR,
      }))
      .filter((a): a is AuditorInforme => !!a.nombre);
  }

  private async obtenergrupoDependencias(dependencias: any): Promise<any> {
    const respuestaDependencias = [];

    if (Array.isArray(dependencias)) {
      for (const idDependencia of dependencias) {
        const dependencia = await this.oikosService
          .traerData('dependencia', idDependencia, null);
        const liderDependencia =
          await this.tercerosService.getTerceroVinculado(
            idDependencia,
            CARGO.JEFE_DEPENDENCIA_ID,
          );
        const responsableDependencia =
          await this.tercerosService.getTerceroVinculado(
            idDependencia,
            CARGO.ASISTENTE_DEPENDENCIA_ID,
          );

        respuestaDependencias.push({
          nombre: dependencia.Nombre,
          lider:
            nombreTercero(liderDependencia) ||
            'No se encontró el líder de la dependencia',
          responsable:
            nombreTercero(responsableDependencia) ||
            'No se encontró el responsable de la dependencia',
        });
      }
    } else {
      const dependencia = await this.oikosService
        .traerData('dependencia', dependencias, null);
      const liderDependencia = await this.tercerosService.getTerceroVinculado(
        dependencias,
        CARGO.JEFE_DEPENDENCIA_ID,
      );
      const responsableDependencia =
        await this.tercerosService.getTerceroVinculado(
          dependencias,
          CARGO.ASISTENTE_DEPENDENCIA_ID,
        );

      respuestaDependencias.push({
        nombre: dependencia.Nombre,
        lider:
          nombreTercero(liderDependencia) ||
          'No se encontró el líder de la dependencia',
        responsable:
          nombreTercero(responsableDependencia) ||
          'No se encontró el responsable de la dependencia',
      });
    }
    return respuestaDependencias;
  }

  // Deja en HTML la descripción de cada hallazgo (texto plano, HTML o NuxeoEnlace)
  private async procesarDescripcionHallazgos(hallazgos: any[]) {
    return resolverDescripcionesHallazgos(hallazgos, (uuid) =>
      firstValueFrom(this.nuxeoService.obtenerPorUUID(uuid)),
    );
  }

  // Reemplaza los NuxeoEnlace de las descripciones de temas y subtemas por su HTML del gestor documental
  private async procesarDescripcionTemas(temas: any[]) {
    return resolverDescripcionesTemas(temas, (uuid) =>
      firstValueFrom(this.nuxeoService.obtenerPorUUID(uuid)),
    );
  }
}
