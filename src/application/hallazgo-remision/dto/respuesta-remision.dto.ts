import { ApiProperty } from '@nestjs/swagger';

export class RespuestaRemisionDto {
  @ApiProperty({
    description:
      'true acepta la remisión pendiente del hallazgo; false la rechaza y el hallazgo vuelve a quien lo remitió',
    example: true,
  })
  aceptada: boolean;

  @ApiProperty({
    required: false,
    description:
      'Motivo del rechazo (obligatorio si aceptada=false) u observación al aceptar (opcional). Máximo 1000 caracteres',
    example: 'El hallazgo no corresponde a los procesos de la dependencia',
  })
  observacion?: string;

  @ApiProperty({
    description: 'Id del tercero que responde',
    example: 93543,
  })
  usuario_id: number;

  @ApiProperty({
    description:
      'Código del rol (JEFE_DEPENDENCIA o ASISTENTE_DEPENDENCIA de la dependencia destino)',
    example: 'ASISTENTE_DEPENDENCIA',
  })
  usuario_rol: string;
}
