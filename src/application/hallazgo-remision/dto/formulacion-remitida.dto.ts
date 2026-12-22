import { ApiProperty } from '@nestjs/swagger';

export class FormulacionRemitidaDto {
  @ApiProperty({
    description:
      'true marca la formulación del hallazgo remitido como terminada; false la reabre',
    example: true,
  })
  terminada: boolean;

  @ApiProperty({
    description: 'Id del tercero que marca o reabre',
    example: 93543,
  })
  usuario_id: number;

  @ApiProperty({
    description:
      'Código del rol (JEFE_DEPENDENCIA o ASISTENTE_DEPENDENCIA de la dependencia responsable)',
    example: 'JEFE_DEPENDENCIA',
  })
  usuario_rol: string;
}
