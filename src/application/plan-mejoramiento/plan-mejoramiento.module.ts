import { Module } from '@nestjs/common';
import { PlanMejoramientoController } from './plan-mejoramiento.controller';
import { PlanMejoramientoService } from './plan-mejoramiento.service';
import { ServicesModule } from 'src/shared/services/services.module';
import { DominiosModule } from 'src/shared/utils/dominios/dominios.module';
import { PlantillaModule } from '../plantilla/plantilla.module';
import { FirmaPlanService } from './firma-plan.service';
import { HallazgoRemisionModule } from '../hallazgo-remision/hallazgo-remision.module';

@Module({
  // PlantillaModule genera el PDF del plan que firman las dependencias (#979)
  imports: [ServicesModule, DominiosModule, PlantillaModule, HallazgoRemisionModule],
  controllers: [PlanMejoramientoController],
  providers: [PlanMejoramientoService, FirmaPlanService],
})
export class PlanMejoramientoModule {}
