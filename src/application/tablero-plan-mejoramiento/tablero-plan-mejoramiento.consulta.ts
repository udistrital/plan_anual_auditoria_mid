import { BadRequestException } from '@nestjs/common';
import { environment } from 'src/config/configuration';
import {
  ESTADOS_EJECUCION,
  FiltrosTablero,
  GRUPOS_ACCION,
  GRUPOS_PLAN,
  Paginacion,
  RANGOS_CALIFICACION,
  SEMAFOROS,
  SIN_FECHA,
  SegmentoAcciones,
} from './tablero-plan-mejoramiento.tipos';

const { LIMITE_POR_DEFECTO, LIMITE_MAXIMO } =
  environment.TABLERO_PLAN_MEJORAMIENTO;

export type ParametrosConsulta = Record<string, unknown>;

/*
 * Lectura de los parámetros de consulta. Un valor inválido responde 400 sin consultar el CRUD:
 * ignorarlo devolvería más datos de los que se pidieron.
 */

function leer(q: ParametrosConsulta, clave: string): string | undefined {
  const valor = q?.[clave];
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor !== 'string') {
    throw new BadRequestException(`${clave} solo se puede enviar una vez`);
  }
  return valor.trim() || undefined;
}

const partes = (q: ParametrosConsulta, clave: string): string[] =>
  (leer(q, clave) ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

function entero(texto: string, clave: string, minimo = 1): number {
  const n = Number(texto);
  if (!/^\d+$/.test(texto) || !Number.isSafeInteger(n) || n < minimo) {
    throw new BadRequestException(
      `${clave} debe ser un entero mayor o igual a ${minimo}`,
    );
  }
  return n;
}

function enteroOpcional(
  q: ParametrosConsulta,
  clave: string,
  minimo = 1,
): number | undefined {
  const texto = leer(q, clave);
  return texto === undefined ? undefined : entero(texto, clave, minimo);
}

function unoDe<T extends string>(
  texto: string,
  validos: readonly T[],
  clave: string,
): T {
  if (!validos.includes(texto as T)) {
    throw new BadRequestException(
      `${clave} debe ser uno de: ${validos.join(', ')}`,
    );
  }
  return texto as T;
}

function booleano(q: ParametrosConsulta, clave: string): boolean {
  const texto = leer(q, clave);
  return (
    texto !== undefined && unoDe(texto, ['true', 'false'], clave) === 'true'
  );
}

function fecha(q: ParametrosConsulta, clave: string): string | undefined {
  const texto = leer(q, clave);
  if (texto === undefined) return undefined;
  const dia = new Date(`${texto}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(texto) ||
    Number.isNaN(dia.getTime()) ||
    dia.toISOString().substring(0, 10) !== texto
  ) {
    throw new BadRequestException(`${clave} debe ser una fecha AAAA-MM-DD`);
  }
  return texto;
}

export function leerId(texto: string, clave: string): string {
  if (!/^[a-f\d]{24}$/i.test(texto)) {
    throw new BadRequestException(`${clave} no es un id válido`);
  }
  return texto.toLowerCase();
}

export function leerFiltros(q: ParametrosConsulta): FiltrosTablero {
  const vigencia = enteroOpcional(q, 'vigencia-id');
  if (vigencia === undefined) {
    throw new BadRequestException('vigencia-id es obligatorio');
  }
  const enteros = (clave: string) =>
    partes(q, clave).map((v) => entero(v, clave));
  const filtros: FiltrosTablero = {
    vigencia_id: vigencia,
    fuente_ids: enteros('fuente-id'),
    tipo_evaluacion_ids: enteros('tipo-evaluacion-id'),
    dependencia_ids: enteros('dependencia-id'),
    incluir_apoyo: booleano(q, 'incluir-apoyo'),
    estados_plan: partes(q, 'estado-plan').map((v) =>
      unoDe(v, GRUPOS_PLAN, 'estado-plan'),
    ),
    estados_accion: partes(q, 'estado-accion').map((v) =>
      unoDe(v, ESTADOS_EJECUCION, 'estado-accion'),
    ),
    auditor_id: enteroOpcional(q, 'auditor-id'),
    vence_desde: fecha(q, 'vence-desde'),
    vence_hasta: fecha(q, 'vence-hasta'),
  };
  if (
    filtros.vence_desde &&
    filtros.vence_hasta &&
    filtros.vence_hasta < filtros.vence_desde
  ) {
    throw new BadRequestException(
      'vence-hasta debe ser igual o posterior a vence-desde',
    );
  }
  return filtros;
}

export function leerSegmento(q: ParametrosConsulta): SegmentoAcciones {
  const grupo = leer(q, 'grupo');
  const mes = leer(q, 'mes');
  const rango = leer(q, 'rango-calificacion');
  const plan = leer(q, 'plan-id');
  if (mes && mes !== SIN_FECHA && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
    throw new BadRequestException(`mes debe ser AAAA-MM o ${SIN_FECHA}`);
  }
  return {
    semaforos: partes(q, 'semaforo').map((v) =>
      unoDe(v, SEMAFOROS, 'semaforo'),
    ),
    grupo: grupo && unoDe(grupo, GRUPOS_ACCION, 'grupo'),
    // 0: acciones sin dependencia líder
    dependencia_lider_id: enteroOpcional(q, 'dependencia-lider-id', 0),
    plan_id: plan && leerId(plan, 'plan-id'),
    mes,
    rango_calificacion:
      rango && unoDe(rango, RANGOS_CALIFICACION, 'rango-calificacion'),
  } as SegmentoAcciones;
}

export const leerFueraDePlazo = (q: ParametrosConsulta): boolean =>
  booleano(q, 'fuera-de-plazo');

export function leerPaginacion(q: ParametrosConsulta): Paginacion {
  const limit = enteroOpcional(q, 'limit') ?? LIMITE_POR_DEFECTO;
  if (limit > LIMITE_MAXIMO) {
    throw new BadRequestException(
      `limit debe estar entre 1 y ${LIMITE_MAXIMO}`,
    );
  }
  return { limit, offset: enteroOpcional(q, 'offset', 0) ?? 0 };
}
