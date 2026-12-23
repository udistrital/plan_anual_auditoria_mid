import { Test } from '@nestjs/testing';
import { AppModule } from 'src/app.module';
import { PlanMejoramientoController } from './plan-mejoramiento.controller';
import { FirmaPlanService } from './firma-plan.service';

describe('Arranque con la firma del plan (#979)', () => {
  it('la aplicación resuelve sus dependencias, incluido el generador del PDF del plan', async () => {
    const modulo = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    expect(modulo.get(FirmaPlanService)).toBeInstanceOf(FirmaPlanService);
    expect(modulo.get(PlanMejoramientoController)).toBeDefined();
    await modulo.close();
  });
});
