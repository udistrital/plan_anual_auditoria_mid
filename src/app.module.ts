import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PlanAuditoriaModule } from './application/plan-auditoria/plan-auditoria.module';
import { AuditoriaModule } from './application/auditoria/auditoria.module';
import { AuditoriaPadreModule } from './application/auditoria-padre/auditoria-padre.module';
import { ActividadModule } from './application/actividad/actividad.module';
import { ConfigModule } from '@nestjs/config';
import { PlantillaModule } from './application/plantilla/plantilla.module';
import { CargueMasivoModule } from './application/cargue-masivo/cargue-masivo.module';
import { PlanMejoramientoAuditorModule } from './application/plan-mejoramiento-auditor/plan-mejoramiento-auditor.module';
import { PlanMejoramientoModule } from './application/plan-mejoramiento/plan-mejoramiento.module';
import { ResponsableAccionModule } from './application/responsable-accion/responsable-accion.module';
import { AccionMejoraModule } from './application/accion-mejora/accion-mejora.module';
import { AccionMejoraEstadoModule } from './application/accion-mejora-estado/accion-mejora-estado.module';
import { GestionAccionesModule } from './application/gestion-acciones/gestion-acciones.module';
import { TableroPlanMejoramientoModule } from './application/tablero-plan-mejoramiento/tablero-plan-mejoramiento.module';
import { FormulacionPlanesModule } from './application/formulacion-planes/formulacion-planes.module';
import { ComentarioAccionModule } from './application/comentario-accion/comentario-accion.module';
import { AuditoriaExternaModule } from './application/auditoria-externa/auditoria-externa.module';
import { EjecutorDependenciaModule } from './application/ejecutor-dependencia/ejecutor-dependencia.module';
import { PlanEstadoModule } from './application/plan-estado/plan-estado.module';
import { AuditorModule } from './application/auditor/auditor.module';
import { InformeModule } from './application/informe/informe.module';
import { AuditoriaEstadoModule } from './application/auditoria-estado/auditoria-estado.module';
import { AuditadoModule } from './application/auditado/auditado.module';
import { PlanMejoramientoEstadoModule } from './application/plan-mejoramiento-estado/plan-mejoramiento-estado.module';
import { HallazgoRemisionModule } from './application/hallazgo-remision/hallazgo-remision.module';
import { LoggerModule } from 'nestjs-pino';
import { env } from './config/configuration';
import { ServicesModule } from './shared/services/services.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [env],
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        transport: process.env.NODE_ENV === 'production' ? undefined : {
          target: 'pino-pretty',
          options: { colorize: true }
        },
        autoLogging: {
          ignore: (req) => {
            const ignoredPaths = ['/', '/swagger', '/favicon'];
            return ignoredPaths.some(path => req.url.includes(path));
          },
        }
      }
    }),
    ActividadModule,
    AuditoriaEstadoModule,
    AuditoriaModule,
    AuditoriaPadreModule,
    AuditorModule,
    CargueMasivoModule,
    PlanAuditoriaModule,
    PlanEstadoModule,
    PlantillaModule,
    InformeModule,
    AuditadoModule,
    PlanMejoramientoAuditorModule,
    PlanMejoramientoEstadoModule,
    HallazgoRemisionModule,
    PlanMejoramientoModule,
    ResponsableAccionModule,
    AccionMejoraModule,
    AccionMejoraEstadoModule,
    GestionAccionesModule,
    TableroPlanMejoramientoModule,
    FormulacionPlanesModule,
    ComentarioAccionModule,
    AuditoriaExternaModule,
    EjecutorDependenciaModule,
    ServicesModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
  ],
})
export class AppModule {}
