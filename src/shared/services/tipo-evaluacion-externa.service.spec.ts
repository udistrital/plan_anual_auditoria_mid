import { Test } from '@nestjs/testing';
import { environment } from 'src/config/configuration';
import { TipoEvaluacionExternaService } from './tipo-evaluacion-externa.service';

describe('TipoEvaluacionExternaService', () => {
  it('devuelve el id numérico configurado de Auditoría Externa', async () => {
    const module = await Test.createTestingModule({
      providers: [TipoEvaluacionExternaService],
    }).compile();
    const service = module.get(TipoEvaluacionExternaService);

    expect(await service.getId()).toBe(8459);
    expect(await service.getId()).toBe(environment.TIPO_EVALUACION.AUDITORIA_EXTERNA);
  });
});
