import { Module } from '@nestjs/common';
import { GestionAccionesController } from './gestion-acciones.controller';
import { GestionAccionesService } from './gestion-acciones.service';
import { GestionExternaService } from './gestion-externa.service';
import { ServicesModule } from 'src/shared/services/services.module';
import { DominiosModule } from 'src/shared/utils/dominios/dominios.module';
import { EjecutorDependenciaModule } from '../ejecutor-dependencia/ejecutor-dependencia.module';

@Module({
  imports: [ServicesModule, DominiosModule, EjecutorDependenciaModule],
  controllers: [GestionAccionesController],
  providers: [GestionAccionesService, GestionExternaService],
})
export class GestionAccionesModule {}
