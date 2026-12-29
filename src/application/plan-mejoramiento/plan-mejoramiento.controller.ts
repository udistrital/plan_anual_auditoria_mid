import { Body, Controller, Get, HttpStatus, Param, Post, Put, Res, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery, ApiParam, ApiBody } from '@nestjs/swagger';
import { PlanMejoramientoService } from './plan-mejoramiento.service';
import { ActualizarFechaAperturaDto } from './dto/actualizar-fecha-apertura.dto';
import { FirmaPlanService } from './firma-plan.service';

const PLAN_ID = {
  name: 'plan_mejoramiento_id',
  required: true,
  description: 'ID del plan de mejoramiento.',
};
const USUARIO = {
  usuario_id: { type: 'number' },
  usuario_rol: { type: 'string' },
};
const CONFLICTO = {
  status: HttpStatus.CONFLICT,
  description:
    'La condición no se cumplió (estado, turno ocupado o documento cambiado); `detalle.motivo` dice cuál.',
};

@ApiTags('Plan Mejoramiento')
@Controller('plan-mejoramiento')
export class PlanMejoramientoController {
  constructor(
    private readonly planMejoramientoService: PlanMejoramientoService,
    private readonly firmaPlanService: FirmaPlanService,
  ) {}

  // ─── Confirmación y firma del plan (#979) ─────────────────────────────────────

  @Get('firmas/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Dependencias que confirman y firman, sus checks y firmas, el turno vigente y lo que falta para generar el documento.',
  })
  @ApiParam(PLAN_ID)
  async resumenFirma(@Param('plan_mejoramiento_id') id: string) {
    return this.firmaPlanService.resumen(id);
  }

  @Post('confirmaciones/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'La dependencia confirma sus acciones (jefe, asistente o ejecutor). Con el último check se genera el documento.',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: { dependencia_id: { type: 'number' }, ...USUARIO },
    },
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'El usuario no pertenece a la dependencia.',
  })
  @ApiResponse(CONFLICTO)
  async confirmar(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.confirmar(id, body);
  }

  @Put('confirmaciones-retiro/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'La dependencia quita su check mientras el plan está en formulación.',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: { dependencia_id: { type: 'number' }, ...USUARIO },
    },
  })
  @ApiResponse(CONFLICTO)
  async retirarConfirmacion(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.retirarConfirmacion(id, body);
  }

  @Post('ediciones/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Antes de eliminar una acción o cambiar sus responsables: comprueba que el plan se pueda editar y quita el check de las dependencias afectadas.',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        accion_mejora_id: { type: 'string' },
        dependencia_ids: { type: 'array', items: { type: 'number' } },
      },
    },
  })
  @ApiResponse(CONFLICTO)
  async prepararEdicion(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.prepararEdicion(id, body);
  }

  @Put('fechas-fin/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Fecha fin del plan: cualquier día hasta 12 meses después del inicio, y no antes de ninguna acción.',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: { fecha_fin: { type: 'string' }, ...USUARIO },
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Fecha fuera de rango o anterior a alguna acción.',
  })
  @ApiResponse(CONFLICTO)
  async actualizarFechaFin(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.actualizarFechaFin(id, body);
  }

  @Post('documentos/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Genera el PDF del plan con todos los checks y lo pasa a firma de dependencias (reintento manual).',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: { dependencia_id: { type: 'number' }, ...USUARIO },
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Falta la fecha fin, el auditor o hay acciones fuera de rango.',
  })
  @ApiResponse(CONFLICTO)
  async generarDocumento(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.generarDocumento(id, body);
  }

  @Post('envios/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Auditorías externas: con todas las dependencias confirmadas, envía el plan al auditor (reintento manual).',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: { dependencia_id: { type: 'number' }, ...USUARIO },
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Hallazgos sin acciones, acciones no conformes, sin auditor o sin fecha fin.',
  })
  @ApiResponse(CONFLICTO)
  async enviarAlAuditor(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.enviarAlAuditor(id, body);
  }

  @Post('turnos-firma/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Entrega el turno de firma al jefe de una dependencia firmante, con el PDF vigente y la etapa de firma.',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        dependencia_id: { type: 'number' },
        usuario_id: { type: 'number' },
        fecha_generacion: { type: 'string' },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'No es el jefe de una dependencia firmante.',
  })
  @ApiResponse(CONFLICTO)
  async tomarTurnoFirma(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.tomarTurnoFirma(id, body);
  }

  @Put('turnos-firma-liberacion/:plan_mejoramiento_id')
  @ApiOperation({
    summary: 'Libera el turno de firma (cancelación o fallo de la firma).',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: { type: 'object', properties: { token: { type: 'string' } } },
  })
  async liberarTurno(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.liberarTurno(id, body);
  }

  @Put('firmas/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Guarda el PDF firmado si se conserva el turno y el documento no cambió. Con la última firma el plan pasa al auditor.',
  })
  @ApiParam(PLAN_ID)
  @ApiResponse(CONFLICTO)
  async guardarFirma(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.guardarFirma(id, body);
  }

  @Post('reaperturas/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'El jefe de una dependencia firmante reabre el plan con una observación. Solo su dependencia repite el check.',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        dependencia_id: { type: 'number' },
        observacion: { type: 'string' },
        ...USUARIO,
      },
    },
  })
  @ApiResponse(CONFLICTO)
  async reabrir(@Param('plan_mejoramiento_id') id: string, @Body() body: any) {
    return this.firmaPlanService.reabrir(id, body);
  }

  @Post('devoluciones-accion/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Auditorías externas: una acción no conforme devuelve el plan y quita el check de las dependencias de su hallazgo.',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        accion_mejora_id: { type: 'string' },
        observacion: { type: 'string' },
        ...USUARIO,
      },
    },
  })
  @ApiResponse(CONFLICTO)
  async devolverPorAccion(
    @Param('plan_mejoramiento_id') id: string,
    @Body() body: any,
  ) {
    return this.firmaPlanService.devolverPorAccion(id, body);
  }

  @Post('devoluciones/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'El auditor devuelve el plan: se quitan todos los checks y el PDF firmado deja de estar vigente.',
  })
  @ApiParam(PLAN_ID)
  @ApiBody({
    schema: {
      type: 'object',
      properties: { observacion: { type: 'string' }, ...USUARIO },
    },
  })
  @ApiResponse(CONFLICTO)
  async devolver(@Param('plan_mejoramiento_id') id: string, @Body() body: any) {
    return this.firmaPlanService.devolver(id, body);
  }

  @Get()
  @ApiOperation({ summary: 'Obtiene planes de mejoramiento con estado resuelto.' })
  @ApiQuery({ name: 'filter', required: false, description: 'Filtro opcional.' })
  @ApiResponse({ status: 200, description: 'Lista obtenida con éxito.' })
  @ApiResponse({ status: 404, description: 'No se encontraron registros.' })
  async getAll(@Res() res: any, @Query() queryParams: any) {
    try {
      const data = await this.planMejoramientoService.getAll(queryParams);
      res.status(HttpStatus.OK).json(data);
    } catch (error) {
      res.status(HttpStatus.NOT_FOUND).json({
        Success: false,
        Status: HttpStatus.NOT_FOUND,
        Message: 'Error en servicio GetAll.',
        Data: error.message,
      });
    }
  }

  @Get('alcance/auditado/:plan_mejoramiento_id/:persona_id/:cargo_id')
  @ApiOperation({
    summary:
      'Alcance del auditado en un plan: sus dependencias, las auditadas y si alguna de las suyas es auditada (si no, ve solo los hallazgos remitidos).',
  })
  @ApiParam({ name: 'plan_mejoramiento_id', required: true, description: 'ID del plan de mejoramiento.' })
  @ApiParam({ name: 'persona_id', required: true, description: 'Id del tercero.' })
  @ApiParam({ name: 'cargo_id', required: true, description: 'Cargo de la vinculación (jefe o asistente de dependencia).' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Data: { dependencia_ids, dependencias_auditoria, es_dependencia_auditoria }.',
  })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'Id de plan, persona o cargo inválido.' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Plan de mejoramiento no encontrado.' })
  async getAlcanceAuditado(
    @Param('plan_mejoramiento_id') planId: string,
    @Param('persona_id') personaId: string,
    @Param('cargo_id') cargoId: string,
  ) {
    return this.planMejoramientoService.getAlcanceAuditado(planId, personaId, cargoId);
  }

  @Put(':id')
  @ApiOperation({
    summary:
      'La Jefatura de Control Interno modifica la fecha de inicio (apertura) del plan mientras no esté aprobado.',
  })
  @ApiParam({ name: 'id', required: true, description: 'ID del plan de mejoramiento.' })
  @ApiBody({ type: ActualizarFechaAperturaDto })
  @ApiResponse({ status: HttpStatus.OK, description: 'Fecha de inicio actualizada.' })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Fecha inválida, no hábil, o alguna fecha límite de ejecución queda fuera de rango.',
  })
  @ApiResponse({ status: HttpStatus.FORBIDDEN, description: 'El usuario no es la Jefatura de Control Interno.' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Plan de mejoramiento no encontrado.' })
  @ApiResponse({ status: HttpStatus.CONFLICT, description: 'El plan ya está aprobado.' })
  @ApiResponse({ status: HttpStatus.BAD_GATEWAY, description: 'Falló el servicio CRUD; se revirtió lo ya cambiado.' })
  async actualizarFechaApertura(@Param('id') id: string, @Body() body: ActualizarFechaAperturaDto) {
    return this.planMejoramientoService.actualizarFechaApertura(id, body);
  }

  @Post('numeracion-acciones/:plan_mejoramiento_id')
  @ApiOperation({
    summary:
      'Asigna no_accion a las acciones de un plan aprobado o finalizado que aún no lo tienen.',
  })
  @ApiParam({ name: 'plan_mejoramiento_id', required: true, description: 'ID del plan de mejoramiento.' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Números de acción del plan.' })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'Plan no aprobado, sin acciones o con numeración parcial.' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Plan de mejoramiento no encontrado.' })
  async numerarPlanAprobado(@Param('plan_mejoramiento_id') id: string) {
    return this.planMejoramientoService.numerarPlanAprobado(id);
  }

  @Post('aprobaciones/:plan_mejoramiento_id')
  @ApiOperation({
    summary: 'Aprueba el plan de mejoramiento y genera el no_accion de sus acciones.',
  })
  @ApiParam({ name: 'plan_mejoramiento_id', required: true, description: 'ID del plan de mejoramiento.' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        usuario_id: { type: 'number' },
        usuario_rol: { type: 'string' },
        observacion: { type: 'string' },
        fase_id: { type: 'number' },
        fecha_ejecucion_estado: { type: 'string' },
        activo: { type: 'boolean' },
      },
    },
  })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Plan aprobado y acciones numeradas.' })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'El plan no está en revisión o faltan datos para numerar.' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Plan de mejoramiento no encontrado.' })
  async aprobar(@Param('plan_mejoramiento_id') id: string, @Body() body: any) {
    return this.planMejoramientoService.aprobar(id, body);
  }
}
