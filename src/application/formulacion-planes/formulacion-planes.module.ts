import { Module } from '@nestjs/common';
import { FormulacionPlanesController } from './formulacion-planes.controller';
import { FormulacionPlanesService } from './formulacion-planes.service';
import { FormulacionExternaService } from './formulacion-externa.service';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { EjecutorDependenciaModule } from '../ejecutor-dependencia/ejecutor-dependencia.module';
import { ServicesModule } from 'src/shared/services/services.module';
import { DominiosModule } from 'src/shared/utils/dominios/dominios.module';

@Module({
  imports: [
    AuditoriaModule,
    EjecutorDependenciaModule,
    ServicesModule,
    DominiosModule,
  ],
  controllers: [FormulacionPlanesController],
  providers: [FormulacionPlanesService, FormulacionExternaService],
})
export class FormulacionPlanesModule {}
