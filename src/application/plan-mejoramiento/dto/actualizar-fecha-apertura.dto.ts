import { ApiProperty } from '@nestjs/swagger';

/** Cambio de la fecha de inicio (apertura) del plan por la Jefa de Control Interno (#959). */
export class ActualizarFechaAperturaDto {
  @ApiProperty({
    description:
      'Nueva fecha de apertura/inicio del plan (ISO 8601). Debe ser un día hábil.',
    example: '2026-12-01T05:00:00.000Z',
  })
  fecha_apertura: string;

  @ApiProperty({
    description: 'Id (tercero) de quien hace el cambio.',
    example: 1234,
  })
  usuario_id: number;

  @ApiProperty({
    description:
      'Rol con el que actúa. Solo JEFE_CONTROL_INTERNO puede cambiar la fecha.',
    example: 'JEFE_CONTROL_INTERNO',
  })
  usuario_rol: string;
}
