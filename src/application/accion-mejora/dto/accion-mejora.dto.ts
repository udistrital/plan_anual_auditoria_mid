import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Cuerpo para crear o editar una acción de mejora (mismos campos que el CRUD). El MID valida
 * `fecha_fin` (entre el inicio del plan y 12 meses después), fija `fecha_inicio` con la apertura del plan y,
 * al crear, el estado inicial y `activo`. Los campos que no aparecen aquí se descartan.
 */
export class AccionMejoraDto {
  @ApiPropertyOptional({
    description: 'Id del plan de mejoramiento (obligatorio al crear).',
  })
  plan_mejoramiento_id?: string;

  @ApiPropertyOptional({
    description: 'Id del hallazgo (obligatorio al crear).',
  })
  hallazgo_id?: string;

  @ApiPropertyOptional() causa?: string;
  @ApiPropertyOptional() descripcion?: string;
  @ApiPropertyOptional() tipo_id?: number;
  @ApiPropertyOptional() nombre_indicador?: string;
  @ApiPropertyOptional() formula_indicador?: string;
  @ApiPropertyOptional() meta?: string;

  @ApiPropertyOptional({
    description: 'Se ignora y se reemplaza por la apertura del plan.',
  })
  fecha_inicio?: string;

  @ApiPropertyOptional({
    description:
      'Fecha límite de ejecución (ISO 8601): entre la apertura del plan y 12 meses después. Obligatoria al crear.',
  })
  fecha_fin?: string;

  @ApiPropertyOptional() en_revision?: boolean;
  @ApiPropertyOptional() creado_por_id?: number;
  @ApiPropertyOptional() creado_por_rol?: string;
  @ApiPropertyOptional() modificado_por_id?: number;
  @ApiPropertyOptional() modificado_por_rol?: string;
}
