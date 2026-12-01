import { Body, Controller, Get, HttpStatus, Param, Post, Put, Res, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery, ApiParam, ApiBody } from '@nestjs/swagger';
import { AccionMejoraService } from './accion-mejora.service';
import { AccionMejoraDto } from './dto/accion-mejora.dto';

@ApiTags('Acción Mejora')
@Controller('accion-mejora')
export class AccionMejoraController {
  constructor(private readonly accionMejoraService: AccionMejoraService) {}

  @Get()
  @ApiOperation({ summary: 'Obtiene acciones de mejora con estado resuelto.' })
  @ApiQuery({ name: 'query', required: false, description: 'Filtro opcional.' })
  @ApiResponse({ status: 200, description: 'Lista obtenida con éxito.' })
  @ApiResponse({ status: 404, description: 'No se encontraron registros.' })
  async getAll(@Res() res: any, @Query() queryParams: any) {
    try {
      const data = await this.accionMejoraService.getAll(queryParams);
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

  @Post()
  @ApiOperation({
    summary:
      'Crea una acción de mejora validando su fecha límite de ejecución (máximo 12 meses desde el inicio del plan).',
  })
  @ApiBody({ type: AccionMejoraDto })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Acción creada.' })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'Plan inválido, o fecha límite fuera de rango.' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Plan de mejoramiento no encontrado.' })
  @ApiResponse({ status: HttpStatus.BAD_GATEWAY, description: 'Falló el servicio CRUD.' })
  async crear(@Body() body: AccionMejoraDto) {
    return this.accionMejoraService.crear(body);
  }

  @Put(':id')
  @ApiOperation({
    summary:
      'Edita una acción de mejora; si cambia la fecha límite de ejecución se valida el rango de 12 meses.',
  })
  @ApiParam({ name: 'id', required: true, description: 'ID de la acción de mejora.' })
  @ApiBody({ type: AccionMejoraDto })
  @ApiResponse({ status: HttpStatus.OK, description: 'Acción actualizada.' })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'Id inválido o fecha límite fuera de rango.' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Acción o plan no encontrado.' })
  @ApiResponse({ status: HttpStatus.BAD_GATEWAY, description: 'Falló el servicio CRUD.' })
  async actualizar(@Param('id') id: string, @Body() body: AccionMejoraDto) {
    return this.accionMejoraService.actualizar(id, body);
  }
}
