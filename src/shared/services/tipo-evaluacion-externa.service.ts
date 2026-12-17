import { Injectable, Logger } from '@nestjs/common';
import { environment } from 'src/config/configuration';
import { ParametrosService } from './parametros.service';

const { TIPO_PARAMETRO, TIPO_EVALUACION, AUDITORIA_EXTERNA } = environment;

/**
 * Resuelve el id del parámetro "Auditoría Externa" (tipo de evaluación) desde Parámetros,
 * igual que la fuente del plan: se busca por CodigoAbreviacion dentro del TipoParametro de tipo
 * de evaluación. Si no se encuentra (o falla la consulta) se usa el id fijo del ambiente como
 * respaldo. El resultado se memoriza: el parámetro no cambia durante la vida del proceso.
 */
@Injectable()
export class TipoEvaluacionExternaService {
  private readonly logger = new Logger(TipoEvaluacionExternaService.name);
  private cache: number | null = null;

  constructor(private readonly parametrosService: ParametrosService) {}

  /** Id del tipo de evaluación externa; lo resuelve una vez y lo memoriza. */
  async getId(): Promise<number> {
    if (this.cache !== null) return this.cache;

    const codigo = AUDITORIA_EXTERNA.TIPO_EVALUACION.CODIGO_ABREVIACION;
    const nombre = AUDITORIA_EXTERNA.TIPO_EVALUACION.NOMBRE;
    const respaldo = Number(TIPO_EVALUACION.AUDITORIA_EXTERNA) || 0;

    // Modo pruebas: sin parámetro "Auditoría Externa" el respaldo es 0, que identifica a las
    // externas; se usa directo sin consultar Parámetros (evita tomar un homónimo con otro Id).
    if (!respaldo) {
      this.cache = 0;
      return this.cache;
    }

    try {
      // Todos los tipos de evaluación activos; se busca por código y, como respaldo, por nombre
      // (el SQL de #970 guarda el mismo texto en ambos, pero el código real podría variar).
      const respuesta = await this.parametrosService.get('parametro', null, {
        query: `TipoParametroId:${TIPO_PARAMETRO.TIPO_EVALUACION},Activo:true`,
        fields: 'Id,Nombre,CodigoAbreviacion',
        limit: 0,
      });
      const parametros: any[] = respuesta?.Data ?? [];
      const porCodigo = parametros.find(
        (p) => this.normalizar(p?.CodigoAbreviacion) === this.normalizar(codigo),
      );
      const porNombre = parametros.find(
        (p) => this.normalizar(p?.Nombre) === this.normalizar(nombre),
      );
      const id = porCodigo?.Id ?? porNombre?.Id;
      if (id) {
        this.cache = Number(id);
        return this.cache;
      }
    } catch (error) {
      this.logger.error(
        `No se pudo resolver el tipo de evaluación externa (${codigo}): ${error?.message}`,
      );
    }
    this.cache = respaldo;
    return this.cache;
  }

  /** Minúsculas, sin tildes ni espacios sobrantes, para comparar códigos y nombres. */
  private normalizar(valor: unknown): string {
    return String(valor ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }
}
