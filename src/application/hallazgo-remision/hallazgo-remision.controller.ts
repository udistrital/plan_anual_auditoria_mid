import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import { HallazgoRemisionService } from './hallazgo-remision.service';
import { RemisionHallazgoService } from './remision-hallazgo.service';
import { RemitirHallazgoDto } from './dto/remitir-hallazgo.dto';
import { FormulacionRemitidaDto } from './dto/formulacion-remitida.dto';
import { RespuestaRemisionDto } from './dto/respuesta-remision.dto';

@ApiTags('Hallazgo Remisión')
@Controller('hallazgo-remision')
export class HallazgoRemisionController {
  constructor(
    private readonly hallazgoRemisionService: HallazgoRemisionService,
    private readonly remisionHallazgoService: RemisionHallazgoService,
  ) {}

  @Post()
  @ApiOperation({
    summary:
      'Remite un hallazgo a otra dependencia: registra el histórico y deja a la dependencia destino como responsable de formularlo.',
  })
  @ApiBody({ type: RemitirHallazgoDto })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description:
      'Remisión registrada; Data: { remision, hallazgo: { _id, dependencia_responsable_id } }.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Body inválido (hallazgo, destino, observación, usuario o rol) o la dependencia destino ya es responsable.',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description:
      'El rol no remite (solo jefe o asistente de dependencia) o la persona no pertenece a una dependencia responsable.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'El hallazgo no existe o está inactivo.',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'El hallazgo tiene acciones de mejora o el plan no está en formulación.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_GATEWAY,
    description:
      'El CRUD no registró la remisión o no actualizó el hallazgo (la remisión se anula).',
  })
  async remitir(@Body() body: RemitirHallazgoDto) {
    return this.remisionHallazgoService.remitir(body);
  }

  @Put('formulacion/:hallazgo_id')
  @ApiOperation({
    summary:
      'Marca como terminada (terminada=true) o reabre (false) la formulación de un hallazgo remitido. Idempotente.',
  })
  @ApiParam({
    name: 'hallazgo_id',
    required: true,
    description: 'Id (ObjectId) del hallazgo remitido.',
  })
  @ApiBody({ type: FormulacionRemitidaDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description:
      'Data: { hallazgo_id, formulacion_terminada, fecha_formulacion_terminada, formulacion_terminada_por, notificar: boolean }. notificar es true solo cuando se marca y la dependencia responsable no es de la auditoría: el MF envía NOT-019 a las dependencias de la auditoría.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Id, terminada, usuario o rol inválidos.',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description:
      'El rol no es jefe o asistente de dependencia, o la persona no pertenece a la dependencia responsable.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'El hallazgo no existe o está inactivo.',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'El hallazgo no está remitido, el plan no está en formulación o no tiene acciones al marcar.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_GATEWAY,
    description: 'El CRUD no actualizó el hallazgo.',
  })
  async actualizarFormulacion(
    @Param('hallazgo_id') hallazgoId: string,
    @Body() body: FormulacionRemitidaDto,
  ) {
    return this.remisionHallazgoService.actualizarFormulacion(hallazgoId, body);
  }

  @Put('respuesta/:hallazgo_id')
  @ApiOperation({
    summary:
      'La dependencia destino acepta (aceptada=true) o rechaza (false, con motivo) la remisión pendiente del hallazgo. Al rechazar, el hallazgo vuelve a quien lo remitió.',
  })
  @ApiParam({
    name: 'hallazgo_id',
    required: true,
    description: 'Id (ObjectId) del hallazgo remitido.',
  })
  @ApiBody({ type: RespuestaRemisionDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description:
      "Data: { hallazgo_id, remision_id, estado: 'aceptada'|'rechazada', dependencia_responsable_id, dependencia_origen_id, notificar: boolean }. notificar es true solo al rechazar: el MF envía NOT-020 a dependencia_origen_id.",
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Id, aceptada, usuario o rol inválidos, o rechazo sin motivo (o motivo de más de 1000 caracteres).',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description:
      'El rol no es jefe o asistente de dependencia, o la persona no pertenece a la dependencia destino.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'El hallazgo no existe o está inactivo.',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'El hallazgo no está remitido, la remisión ya fue respondida o el plan no está en formulación.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_GATEWAY,
    description:
      'El CRUD no registró la respuesta o no devolvió el hallazgo (la remisión sigue pendiente).',
  })
  async responder(
    @Param('hallazgo_id') hallazgoId: string,
    @Body() body: RespuestaRemisionDto,
  ) {
    return this.remisionHallazgoService.responder(hallazgoId, body);
  }

  // Antes de @Get(':id'): si no, Nest tomaría «formulacion» como id
  @Get('formulacion')
  @ApiOperation({
    summary:
      'Estado de formulación de los hallazgos remitidos de un plan (terminada solo si se marcó después del último rechazo).',
  })
  @ApiQuery({
    name: 'plan_mejoramiento_id',
    required: true,
    description: 'Id (ObjectId) del plan de mejoramiento. Obligatorio.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description:
      "Data: [{ hallazgo_id, no_hallazgo, dependencia_responsable_id, dependencia_origen_id, estado_remision, acciones, formulacion_terminada, fecha_formulacion_terminada, formulacion_terminada_por }]; estado_remision: 'pendiente'|'aceptada'|'rechazada' de la remisión vigente (una pendiente nunca cuenta como terminada); [] si no hay remitidos.",
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Falta plan_mejoramiento_id o no es un id válido.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'El plan de mejoramiento no existe o está inactivo.',
  })
  async getFormulacion(@Query('plan_mejoramiento_id') planId: string) {
    return this.remisionHallazgoService.getFormulacion(planId);
  }

  @Get()
  @ApiOperation({ summary: 'Obtiene todas las remisiones de hallazgos.' })
  @ApiQuery({
    name: 'filter',
    required: false,
    description: 'Filtro opcional.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Lista obtenida con éxito.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'No se encontraron remisiones.',
  })
  async getAll(@Query() queryParams: any) {
    return this.hallazgoRemisionService.getAll(queryParams);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtiene una remisión de hallazgo por ID.' })
  @ApiParam({
    name: 'id',
    required: true,
    description: 'ID de la remisión del hallazgo.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Remisión obtenida con éxito.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'No se encontró la remisión.',
  })
  async getById(@Param('id') id: string) {
    return this.hallazgoRemisionService.getOne(id);
  }
}
