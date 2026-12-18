import { Injectable } from '@nestjs/common';
import { environment } from 'src/config/configuration';

const { TIPO_EVALUACION } = environment;

/**
 * Id configurado del tipo de evaluación Auditoría Externa.
 */
@Injectable()
export class TipoEvaluacionExternaService {
  /** Id numérico del tipo de evaluación externa. */
  async getId(): Promise<number> {
    return Number(TIPO_EVALUACION.AUDITORIA_EXTERNA);
  }
}
