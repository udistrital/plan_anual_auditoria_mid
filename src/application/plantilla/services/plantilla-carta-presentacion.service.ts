import { Injectable } from '@nestjs/common';
import { environment } from 'src/config/configuration';
import { AuditoriaService } from 'src/application/auditoria/auditoria.service';
import { PlantillasMidService } from 'src/shared/services/plantillas-mid.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { htmlABloques } from 'src/shared/utils/html.util';
import { nombreTercero } from 'src/shared/utils/nombre-completo.util';

interface CartaRenderizada {
  dependencia_id: number | null;
  dependencia_nombre: string;
  base64: string;
}

export interface CartaRenderizadaDOCX {
  dependencia_id: number | null;
  dependencia_nombre: string;
  base64: string;
}

const { CARGO, logoUDistrital, logoSIGUD } = environment;

const SIN_JEFE_DEPENDENCIA = 'No se encontró al jefe de la dependencia';

@Injectable()
export class PlantillaCartaPresentacionService {
  constructor(
    private readonly plantillasMidService: PlantillasMidService,
    private readonly auditoriaService: AuditoriaService,
    private readonly tercerosHelper: TercerosHelperService,
  ) {}

  async get(idAuditoria: string) {
    const auditoriaResponse = await this.auditoriaService.getOne(idAuditoria);
    const auditoria = auditoriaResponse?.Data || {};

    const dependencias: number[] = Array.isArray(auditoria.dependencia_id)
      ? auditoria.dependencia_id
      : [];
    const nombresDependencias = this.normalizarNombresDependencias(
      auditoria.dependencia_nombre,
      dependencias,
    );

    const dependenciasRenderizar =
      dependencias.length > 0 ? dependencias : [null];

    const cartas = await Promise.all(
      dependenciasRenderizar.map(async (dependenciaId, index) => {
        const dependenciaNombre = String(
          nombresDependencias[index] || `Dependencia ${index + 1}`,
        );
        const jefeDependencia = await this.obtenerNombreJefe(dependenciaId);
        const infoParaPlantilla = await this.organizarData(
          auditoria,
          dependenciaNombre,
          jefeDependencia,
        );
        const baseRenderizado = await this.plantillasMidService.post(
          '/v1/plantilla/renderizar',
          infoParaPlantilla,
        );

        return {
          dependencia_id: dependenciaId,
          dependencia_nombre: dependenciaNombre,
          base64: baseRenderizado?.Data || baseRenderizado,
        } as CartaRenderizada;
      }),
    );

    return {
      Success: true,
      Status: 200,
      Message: 'Plantillas generadas exitosamente.',
      Data: cartas,
    };
  }

  async getDOCX(idAuditoria: string) {
    const auditoriaResponse = await this.auditoriaService.getOne(idAuditoria);
    const auditoria = auditoriaResponse?.Data || {};

    const dependencias: number[] = Array.isArray(auditoria.dependencia_id)
      ? auditoria.dependencia_id
      : [];
    const nombresDependencias = this.normalizarNombresDependencias(
      auditoria.dependencia_nombre,
      dependencias,
    );

    const dependenciasRenderizar =
      dependencias.length > 0 ? dependencias : [null];

    const cartas = await Promise.all(
      dependenciasRenderizar.map(async (dependenciaId, index) => {
        const dependenciaNombre = String(
          nombresDependencias[index] || `Dependencia ${index + 1}`,
        );
        const jefeDependencia = await this.obtenerNombreJefe(dependenciaId);
        const infoParaPlantilla = await this.organizarData(
          auditoria,
          dependenciaNombre,
          jefeDependencia,
        );
        const baseRenderizado = await this.plantillasMidService.post(
          '/v1/plantilla/renderizar-docx',
          infoParaPlantilla,
        );

        return {
          dependencia_id: dependenciaId,
          dependencia_nombre: dependenciaNombre,
          base64: baseRenderizado?.Data || baseRenderizado,
        } as CartaRenderizadaDOCX;
      }),
    );

    return {
      Success: true,
      Status: 200,
      Message: 'Plantillas DOCX generadas exitosamente.',
      Data: cartas,
    };
  }

  /** Nombre del jefe de la dependencia en orden nombres-apellidos */
  private async obtenerNombreJefe(dependenciaId: number | null): Promise<string> {
    if (!dependenciaId) return SIN_JEFE_DEPENDENCIA;

    const jefe = await this.tercerosHelper.getTerceroVinculado(
      dependenciaId,
      CARGO.JEFE_DEPENDENCIA_ID,
    );
    return nombreTercero(jefe, SIN_JEFE_DEPENDENCIA);
  }

  private async organizarData(
    auditoria: any,
    dependenciaNombre: string,
    jefeDependencia: string,
  ) {
    const fechaInicio = auditoria?.fecha_inicio
      ? new Date(auditoria.fecha_inicio)
      : new Date();
    const mes = new Intl.DateTimeFormat('es-CO', { month: 'long' }).format(
      fechaInicio,
    );

    const infoParaPlantilla = {
      plantilla_id: environment.PLANTILLAS.CARTA_PRESENTACION,
      data: {
        logoUDistrital: logoUDistrital,
        logoSIGUD: logoSIGUD,
        ciudad: 'Bogotá D.C.',
        auditoria: auditoria.titulo,
        dia: fechaInicio.getDate(),
        mes,
        anio: fechaInicio.getFullYear(),
        // Va dentro de una frase: el primer párrafo la continúa y los demás conservan el punto aparte
        objetivo_bloques: htmlABloques(auditoria.objetivo),
        dependencia: dependenciaNombre,
        jefe_dependencia: jefeDependencia,
      },
    };
    return infoParaPlantilla;
  }

  private normalizarNombresDependencias(
    dependenciasNombre: string[] | string,
    dependencias: number[],
  ): string[] {
    if (Array.isArray(dependenciasNombre)) {
      return dependenciasNombre;
    }

    if (
      typeof dependenciasNombre === 'string' &&
      dependenciasNombre.length > 0
    ) {
      return [dependenciasNombre];
    }

    return dependencias.map((_, index) => `Dependencia ${index + 1}`);
  }
}
