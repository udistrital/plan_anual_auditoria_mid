import { Body, Controller, Get, HttpStatus, Param, Post, Put, Res, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery, ApiParam, ApiBody } from '@nestjs/swagger';
import { PlanMejoramientoService } from './plan-mejoramiento.service';
import { ActualizarFechaAperturaDto } from './dto/actualizar-fecha-apertura.dto';

@ApiTags('Plan Mejoramiento')
@Controller('plan-mejoramiento')
export class PlanMejoramientoController {
  constructor(private readonly planMejoramientoService: PlanMejoramientoService) {}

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
