import {
  applyDecorators,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  Param,
  ParseIntPipe,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ParametrosConsulta,
  leerFiltros,
  leerFueraDePlazo,
  leerId,
  leerPaginacion,
  leerSegmento,
} from './tablero-plan-mejoramiento.consulta';
import { TableroPlanMejoramientoService } from './tablero-plan-mejoramiento.service';
import {
  AlcanceTablero,
  ESTADOS_EJECUCION,
  GRUPOS_ACCION,
  GRUPOS_PLAN,
  RANGOS_CALIFICACION,
  SEMAFOROS,
} from './tablero-plan-mejoramiento.tipos';

const opcional = (name: string, description: string) =>
  ApiQuery({ name, required: false, description });

const Respuestas = (summary: string) =>
  applyDecorators(
    ApiOperation({ summary }),
    ApiResponse({ status: 200, description: 'Consulta exitosa.' }),
    ApiResponse({ status: 400, description: 'Parámetros inválidos.' }),
  );

const Filtros = () =>
  applyDecorators(
    ApiQuery({
      name: 'vigencia-id',
      required: true,
      description: 'Vigencia del plan.',
    }),
    opcional('fuente-id', 'Fuentes del plan, separadas por coma.'),
    opcional('tipo-evaluacion-id', 'Tipos de evaluación, separados por coma.'),
    opcional(
      'dependencia-id',
      'Dependencias responsables, separadas por coma. Se ignora en el rol auditado.',
    ),
    opcional('incluir-apoyo', 'true: incluye las dependencias de apoyo.'),
    opcional('estado-plan', `Separados por coma: ${GRUPOS_PLAN.join(', ')}.`),
    opcional(
      'estado-accion',
      `Separados por coma: ${ESTADOS_EJECUCION.join(', ')}.`,
    ),
    opcional('auditor-id', 'Auditor del plan. Se ignora en el rol auditor.'),
    opcional('vence-desde', 'Fecha fin de la acción desde (AAAA-MM-DD).'),
    opcional('vence-hasta', 'Fecha fin de la acción hasta (AAAA-MM-DD).'),
  );

const Pagina = () =>
  applyDecorators(
    opcional('limit', 'De 1 a 100; por defecto 10.'),
    opcional('offset', 'Registros que se omiten; por defecto 0.'),
  );

const Resumen = () =>
  applyDecorators(
    Respuestas('Tarjetas, estado de planes y acciones, y semáforo.'),
    Filtros(),
  );

const Seguimiento = () =>
  applyDecorators(
    Respuestas(
      'Avance, vencimientos por mes, flujo de evidencias y calificaciones.',
    ),
    Filtros(),
  );

const Acciones = () =>
  applyDecorators(
    Respuestas('Acciones de un segmento del tablero, por vencimiento.'),
    Filtros(),
    opcional('semaforo', `Separados por coma: ${SEMAFOROS.join(', ')}.`),
    opcional('grupo', `Uno de: ${GRUPOS_ACCION.join(', ')}.`),
    opcional('dependencia-lider-id', '0: acciones sin dependencia líder.'),
    opcional('plan-id', 'Acciones de un solo plan.'),
    opcional('mes', 'Mes de la fecha fin (AAAA-MM) o SIN_FECHA.'),
    opcional(
      'rango-calificacion',
      `Uno de: ${RANGOS_CALIFICACION.join(', ')}.`,
    ),
    Pagina(),
  );

const Planes = () =>
  applyDecorators(
    Respuestas('Planes, primero los de plazo más próximo.'),
    Filtros(),
    opcional('fuera-de-plazo', 'true: solo los que tienen el plazo vencido.'),
    Pagina(),
  );

const Detalle = () =>
  applyDecorators(
    Respuestas('Detalle de un plan con sus acciones y su trazabilidad.'),
    ApiParam({ name: 'plan_id', description: 'ID del plan de mejoramiento.' }),
    ApiResponse({ status: 403, description: 'Plan fuera del alcance.' }),
    ApiResponse({ status: 404, description: 'El plan no existe.' }),
  );

const Persona = () =>
  ApiParam({ name: 'persona_id', description: 'ID de la persona (tercero).' });
const Cargo = () =>
  ApiParam({ name: 'cargo_id', description: 'ID del cargo (312 o 320).' });
const Usuario = () =>
  ApiParam({ name: 'usuario_id', description: 'ID del tercero ejecutor.' });

/**
 * Tablero de Control del Plan de Mejoramiento (#985). Una ruta por rol, con los parámetros de ruta
 * al final. Como en los demás módulos, la identidad llega en la ruta y la valida el gateway.
 */
@ApiTags('Tablero Plan de Mejoramiento')
@Controller('tablero-plan-mejoramiento')
export class TableroPlanMejoramientoController {
  private readonly logger = new Logger(TableroPlanMejoramientoController.name);

  constructor(private readonly service: TableroPlanMejoramientoService) {}

  // ── Jefe OCI, Administrador, Secretario y Auditor Experto ──

  @Get('general/resumen')
  @Resumen()
  resumenGeneral(@Res() res: any, @Query() q: ParametrosConsulta) {
    return this.resumen(res, { tipo: 'general' }, q);
  }

  @Get('general/seguimiento')
  @Seguimiento()
  seguimientoGeneral(@Res() res: any, @Query() q: ParametrosConsulta) {
    return this.seguimiento(res, { tipo: 'general' }, q);
  }

  @Get('general/acciones')
  @Acciones()
  accionesGeneral(@Res() res: any, @Query() q: ParametrosConsulta) {
    return this.acciones(res, { tipo: 'general' }, q);
  }

  @Get('general/planes')
  @Planes()
  planesGeneral(@Res() res: any, @Query() q: ParametrosConsulta) {
    return this.planes(res, { tipo: 'general' }, q);
  }

  @Get('general/detalle-plan/:plan_id')
  @Detalle()
  detalleGeneral(@Res() res: any, @Param('plan_id') planId: string) {
    return this.detalle(res, { tipo: 'general' }, planId);
  }

  // ── Auditor y Auditor Asistente ───────────────────────────

  @Get('auditor/resumen/:persona_id')
  @Resumen()
  @Persona()
  resumenAuditor(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.resumen(res, { tipo: 'auditor', personaId }, q);
  }

  @Get('auditor/seguimiento/:persona_id')
  @Seguimiento()
  @Persona()
  seguimientoAuditor(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.seguimiento(res, { tipo: 'auditor', personaId }, q);
  }

  @Get('auditor/acciones/:persona_id')
  @Acciones()
  @Persona()
  accionesAuditor(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.acciones(res, { tipo: 'auditor', personaId }, q);
  }

  @Get('auditor/planes/:persona_id')
  @Planes()
  @Persona()
  planesAuditor(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.planes(res, { tipo: 'auditor', personaId }, q);
  }

  @Get('auditor/detalle-plan/:persona_id/:plan_id')
  @Detalle()
  @Persona()
  detalleAuditor(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Param('plan_id') planId: string,
  ) {
    return this.detalle(res, { tipo: 'auditor', personaId }, planId);
  }

  // ── Jefe y asistente de dependencia ───────────────────────

  @Get('auditado/resumen/:persona_id/:cargo_id')
  @Resumen()
  @Persona()
  @Cargo()
  resumenAuditado(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Param('cargo_id', ParseIntPipe) cargoId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.resumen(res, { tipo: 'auditado', personaId, cargoId }, q);
  }

  @Get('auditado/seguimiento/:persona_id/:cargo_id')
  @Seguimiento()
  @Persona()
  @Cargo()
  seguimientoAuditado(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Param('cargo_id', ParseIntPipe) cargoId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.seguimiento(res, { tipo: 'auditado', personaId, cargoId }, q);
  }

  @Get('auditado/acciones/:persona_id/:cargo_id')
  @Acciones()
  @Persona()
  @Cargo()
  accionesAuditado(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Param('cargo_id', ParseIntPipe) cargoId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.acciones(res, { tipo: 'auditado', personaId, cargoId }, q);
  }

  @Get('auditado/planes/:persona_id/:cargo_id')
  @Planes()
  @Persona()
  @Cargo()
  planesAuditado(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Param('cargo_id', ParseIntPipe) cargoId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.planes(res, { tipo: 'auditado', personaId, cargoId }, q);
  }

  @Get('auditado/detalle-plan/:persona_id/:cargo_id/:plan_id')
  @Detalle()
  @Persona()
  @Cargo()
  detalleAuditado(
    @Res() res: any,
    @Param('persona_id', ParseIntPipe) personaId: number,
    @Param('cargo_id', ParseIntPipe) cargoId: number,
    @Param('plan_id') planId: string,
  ) {
    return this.detalle(res, { tipo: 'auditado', personaId, cargoId }, planId);
  }

  // ── Ejecutor ──────────────────────────────────────────────

  @Get('ejecutor/resumen/:usuario_id')
  @Resumen()
  @Usuario()
  resumenEjecutor(
    @Res() res: any,
    @Param('usuario_id', ParseIntPipe) usuarioId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.resumen(res, { tipo: 'ejecutor', usuarioId }, q);
  }

  @Get('ejecutor/seguimiento/:usuario_id')
  @Seguimiento()
  @Usuario()
  seguimientoEjecutor(
    @Res() res: any,
    @Param('usuario_id', ParseIntPipe) usuarioId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.seguimiento(res, { tipo: 'ejecutor', usuarioId }, q);
  }

  @Get('ejecutor/acciones/:usuario_id')
  @Acciones()
  @Usuario()
  accionesEjecutor(
    @Res() res: any,
    @Param('usuario_id', ParseIntPipe) usuarioId: number,
    @Query() q: ParametrosConsulta,
  ) {
    return this.acciones(res, { tipo: 'ejecutor', usuarioId }, q);
  }

  @Get('ejecutor/detalle-plan/:usuario_id/:plan_id')
  @Detalle()
  @Usuario()
  detalleEjecutor(
    @Res() res: any,
    @Param('usuario_id', ParseIntPipe) usuarioId: number,
    @Param('plan_id') planId: string,
  ) {
    return this.detalle(res, { tipo: 'ejecutor', usuarioId }, planId);
  }

  // ── Comunes ───────────────────────────────────────────────

  private resumen(res: any, alcance: AlcanceTablero, q: ParametrosConsulta) {
    return this.responder(res, () =>
      this.service.getResumen(alcance, leerFiltros(q)),
    );
  }

  private seguimiento(
    res: any,
    alcance: AlcanceTablero,
    q: ParametrosConsulta,
  ) {
    return this.responder(res, () =>
      this.service.getSeguimiento(alcance, leerFiltros(q)),
    );
  }

  private acciones(res: any, alcance: AlcanceTablero, q: ParametrosConsulta) {
    return this.responder(res, () =>
      this.service.getAcciones(
        alcance,
        leerFiltros(q),
        leerSegmento(q),
        leerPaginacion(q),
      ),
    );
  }

  private planes(res: any, alcance: AlcanceTablero, q: ParametrosConsulta) {
    return this.responder(res, () =>
      this.service.getPlanes(
        alcance,
        leerFiltros(q),
        leerFueraDePlazo(q),
        leerPaginacion(q),
      ),
    );
  }

  private detalle(res: any, alcance: AlcanceTablero, planId: string) {
    return this.responder(res, () =>
      this.service.getDetallePlan(alcance, leerId(planId, 'plan_id')),
    );
  }

  private async responder(res: any, consulta: () => Promise<unknown>) {
    try {
      const data = await consulta();
      res.status(HttpStatus.OK).json({
        Success: true,
        Status: HttpStatus.OK,
        Message: 'Consulta exitosa.',
        Data: data,
      });
    } catch (error: any) {
      const estado =
        error instanceof HttpException
          ? error.getStatus()
          : HttpStatus.INTERNAL_SERVER_ERROR;
      if (estado >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.error(`Falló el tablero: ${error?.message}`, error?.stack);
      }
      res.status(estado).json({
        Success: false,
        Status: estado,
        Message: 'Error al consultar el tablero del plan de mejoramiento.',
        Data: error?.message,
      });
    }
  }
}
