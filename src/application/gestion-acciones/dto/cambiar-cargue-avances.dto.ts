import { ApiProperty } from '@nestjs/swagger';

/** Bloqueo o habilitación masiva del cargue de avances de todas las acciones de Gestión de Acciones (#980). */
export class CambiarCargueAvancesDto {
  @ApiProperty({
    description:
      'true habilita el cargue de avances; false lo bloquea para revisar.',
    example: false,
  })
  habilitar: boolean;

  @ApiProperty({
    description: 'Id (tercero) de quien hace el cambio.',
    example: 1234,
  })
  usuario_id: number;

  @ApiProperty({
    description:
      'Rol con el que actúa. Solo JEFE_CONTROL_INTERNO y AUDITOR_EXPERTO pueden hacerlo de forma masiva.',
    example: 'JEFE_CONTROL_INTERNO',
  })
  usuario_rol: string;
}
