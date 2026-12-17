import { Test } from '@nestjs/testing';
import { environment } from 'src/config/configuration';
import { ParametrosService } from './parametros.service';
import { TipoEvaluacionExternaService } from './tipo-evaluacion-externa.service';

const CODIGO = environment.AUDITORIA_EXTERNA.TIPO_EVALUACION.CODIGO_ABREVIACION;
const NOMBRE = environment.AUDITORIA_EXTERNA.TIPO_EVALUACION.NOMBRE;

async function crear(getImpl: jest.Mock) {
  const module = await Test.createTestingModule({
    providers: [
      TipoEvaluacionExternaService,
      { provide: ParametrosService, useValue: { get: getImpl } },
    ],
  }).compile();
  return { service: module.get(TipoEvaluacionExternaService), get: getImpl };
}

describe('TipoEvaluacionExternaService', () => {
  describe('con respaldo 0 (sin parámetro "Auditoría Externa")', () => {
    beforeEach(() => {
      jest
        .replaceProperty(environment.TIPO_EVALUACION, 'AUDITORIA_EXTERNA', 0);
    });

    it('devuelve 0 sin consultar Parámetros (el 0 identifica a las externas)', async () => {
      const get = jest.fn();
      const { service } = await crear(get);

      expect(await service.getId()).toBe(0);
      expect(get).not.toHaveBeenCalled();
    });
  });

  describe('con respaldo > 0 (parámetro configurado por ambiente)', () => {
    beforeEach(() => {
      jest
        .replaceProperty(environment.TIPO_EVALUACION, 'AUDITORIA_EXTERNA', 5555);
    });

    it('resuelve el id por CodigoAbreviacion dentro de la lista de tipos', async () => {
      const get = jest.fn().mockResolvedValue({
        Data: [
          { Id: 1, Nombre: 'Auditoría Interna', CodigoAbreviacion: 'A_INT' },
          { Id: 6773, Nombre: 'Otra', CodigoAbreviacion: CODIGO },
        ],
      });
      const { service } = await crear(get);

      expect(await service.getId()).toBe(6773);
    });

    it('resuelve por nombre cuando el código no coincide', async () => {
      const get = jest.fn().mockResolvedValue({
        Data: [{ Id: 7001, Nombre: NOMBRE, CodigoAbreviacion: 'OTRO' }],
      });
      const { service } = await crear(get);

      expect(await service.getId()).toBe(7001);
    });

    it('memoriza el resultado: no vuelve a consultar Parámetros', async () => {
      const get = jest.fn().mockResolvedValue({
        Data: [{ Id: 6773, Nombre: NOMBRE, CodigoAbreviacion: CODIGO }],
      });
      const { service } = await crear(get);

      await service.getId();
      await service.getId();

      expect(get).toHaveBeenCalledTimes(1);
    });

    it('cae al id de respaldo del ambiente si el parámetro no existe', async () => {
      const get = jest.fn().mockResolvedValue({
        Data: [{ Id: 1, Nombre: 'Auditoría Interna', CodigoAbreviacion: 'A_INT' }],
      });
      const { service } = await crear(get);

      expect(await service.getId()).toBe(5555);
    });

    it('cae al id de respaldo si la consulta falla', async () => {
      const get = jest.fn().mockRejectedValue(new Error('parametros caído'));
      const { service } = await crear(get);

      expect(await service.getId()).toBe(5555);
    });
  });
});
