import { Module } from '@nestjs/common';
import { ServicesModule } from 'src/shared/services/services.module';
import { DominiosModule } from 'src/shared/utils/dominios/dominios.module';
import { EjecutorDependenciaModule } from '../ejecutor-dependencia/ejecutor-dependencia.module';
import { TableroPlanMejoramientoController } from './tablero-plan-mejoramiento.controller';
import { TableroPlanMejoramientoService } from './tablero-plan-mejoramiento.service';

@Module({
  imports: [ServicesModule, DominiosModule, EjecutorDependenciaModule],
  controllers: [TableroPlanMejoramientoController],
  providers: [TableroPlanMejoramientoService],
})
export class TableroPlanMejoramientoModule {}
