import { ApiProperty } from '@nestjs/swagger';

export class RemitirHallazgoDto {
  @ApiProperty({
    description: 'Id (ObjectId) del hallazgo que se remite',
    example: '6a25babec5406015a57e555d',
  })
  hallazgo_id: string;

  @ApiProperty({
    description:
      'Dependencia (Oikos) a la que se remite el hallazgo. Se envía como lista con una sola dependencia',
    type: [Number],
    example: [22],
  })
  dependencia_destino_id: number[];

  @ApiProperty({
    description: 'Motivo de la remisión (1 a 1000 caracteres)',
    example:
      'El proceso auditado está a cargo de la Oficina Asesora de Sistemas.',
  })
  observacion: string;

  @ApiProperty({ description: 'Id del tercero que remite', example: 93543 })
  usuario_id: number;

  @ApiProperty({
    description:
      'Código del rol con que remite (JEFE_DEPENDENCIA o ASISTENTE_DEPENDENCIA)',
    example: 'JEFE_DEPENDENCIA',
  })
  usuario_rol: string;
}
