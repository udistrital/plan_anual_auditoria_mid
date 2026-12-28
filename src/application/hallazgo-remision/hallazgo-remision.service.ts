import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { lastValueFrom } from 'rxjs';
import { environment } from 'src/config/configuration';
import { reemplazarCampoRol } from 'src/utils/campo.utils';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { nombreTercero } from 'src/shared/utils/nombre-completo.util';

const { ETIQUETAS_ROL } = environment;

/**
 * Lectura de remisiones con nombres de usuario, rol y dependencias. El catálogo de
 * dependencias se carga por petición, como en el resto del MID: guardado en una
 * propiedad del service (singleton) no se refrescaba nunca y podía duplicarse si las
 * primeras peticiones llegaban a la vez.
 */
@Injectable()
export class HallazgoRemisionService {
  constructor(
    private readonly auditoriaCrudService: AuditoriaCrudService,
    private readonly tercerosService: TercerosHelperService,
    private readonly dominiosService: DominiosService,
  ) {}

  async getAll(queryParams: any) {
    const data = await this.auditoriaCrudService.traerDataCrud(
      'hallazgo-remision',
      null,
      queryParams,
    );

    const { necesita, dependencias } = await this.identificarCampo(data);
    if (necesita) {
      await this.reemplazarCampos(data, dependencias);
    }

    return data;
  }

  async getOne(id: string) {
    if (!id) {
      throw new BadRequestException('El id es requerido');
    }

    const data = await this.auditoriaCrudService.traerDataCrud(
      'hallazgo-remision',
      id,
      null,
    );

    if (data?.Data == null) {
      throw new NotFoundException(
        `No se encontró remisión de hallazgo con id ${id}`,
      );
    }

    const { necesita, dependencias } = await this.identificarCampo(data);
    if (necesita) {
      await this.reemplazarCampos(data, dependencias);
    }

    return data;
  }

  private async identificarCampo(
    data: any,
  ): Promise<{ necesita: boolean; dependencias: any[] }> {
    try {
      const firstElement = Array.isArray(data.Data) ? data.Data[0] : data.Data;
      if (!firstElement) {
        return { necesita: false, dependencias: [] };
      }

      const necesitaDependencias =
        'dependencia_origen_id' in firstElement ||
        'dependencia_destino_id' in firstElement;
      const necesitaUsuario =
        'usuario_id' in firstElement ||
        'usuario_rol' in firstElement ||
        'respondida_por' in firstElement;

      const dependencias = necesitaDependencias
        ? await this.cargarDependencias()
        : [];

      return {
        necesita: necesitaDependencias || necesitaUsuario,
        dependencias,
      };
    } catch (error) {
      console.error(error);
      return { necesita: false, dependencias: [] };
    }
  }

  private async cargarDependencias(): Promise<any[]> {
    try {
      const resultado = await lastValueFrom(
        this.dominiosService.getDependencias(),
      );
      return resultado?.parametros ?? [];
    } catch (error) {
      console.warn('Error al cargar dependencias', error);
      return [];
    }
  }

  private async reemplazarCampos(data: any, dependencias: any[]) {
    if (Array.isArray(data.Data)) {
      await Promise.all(
        data.Data.map(async (element) => {
          await this.procesarElemento(element, dependencias);
        }),
      );
    } else if (typeof data.Data === 'object' && data.Data !== null) {
      await this.procesarElemento(data.Data, dependencias);
    }
    return data;
  }

  private async procesarElemento(element: any, dependencias: any[]) {
    if (element.usuario_rol !== undefined) {
      reemplazarCampoRol(element, ETIQUETAS_ROL);
    }
    if (element.usuario_id !== undefined) {
      await this.reemplazarCampoUsuario(element);
    }
    if (element.dependencia_origen_id !== undefined) {
      this.reemplazarCampoDependenciaOrigen(element, dependencias);
    }
    if (element.dependencia_destino_id !== undefined) {
      this.reemplazarCampoDependenciaDestino(element, dependencias);
    }
    // Respuesta de la dependencia destino (#987, decisión 23): id → { id, nombre }
    if (element.respondida_por != null) {
      element.respondida_por = await this.usuarioConNombre(
        element.respondida_por,
      );
    }
    if (
      element.respondida_por_rol &&
      ETIQUETAS_ROL[element.respondida_por_rol]
    ) {
      element.respondida_por_rol = ETIQUETAS_ROL[element.respondida_por_rol];
    }
  }

  private async reemplazarCampoUsuario(element: any) {
    element.usuario = await this.usuarioConNombre(element.usuario_id);
    delete element.usuario_id;
  }

  private async usuarioConNombre(usuarioId: any) {
    try {
      const usuario = await this.tercerosService.getTerceroById(usuarioId);
      return {
        id: usuario.Id,
        nombre: nombreTercero(usuario).replace(/(^|\s)\p{L}/gu, (letra) =>
          letra.toUpperCase(),
        ),
      };
    } catch (error) {
      console.warn(`Error al reemplazar usuario para ID: ${usuarioId}`, error);
      return { id: usuarioId, nombre: null };
    }
  }

  private reemplazarCampoDependenciaOrigen(element: any, dependencias: any[]) {
    const dependencia = this.obtenerDependenciaPorId(
      dependencias,
      element.dependencia_origen_id,
    );
    element.dependencia_origen = {
      id: element.dependencia_origen_id,
      nombre: dependencia?.Nombre ?? null,
    };
    delete element.dependencia_origen_id;
  }

  private reemplazarCampoDependenciaDestino(element: any, dependencias: any[]) {
    const idsArray = Array.isArray(element.dependencia_destino_id)
      ? element.dependencia_destino_id
      : [element.dependencia_destino_id];

    element.dependencias_destino = idsArray.map((id) => {
      const dependencia = this.obtenerDependenciaPorId(dependencias, id);
      return { id, nombre: dependencia?.Nombre ?? null };
    });

    delete element.dependencia_destino_id;
  }

  private obtenerDependenciaPorId(dependencias: any[], id: any) {
    return dependencias.find((dependencia) => dependencia.Id === id);
  }
}
