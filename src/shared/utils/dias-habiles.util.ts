import Holidays from 'date-holidays';

/**
 * Calendario hábil colombiano (fines de semana y festivos públicos de Colombia).
 *
 * Todas las fechas se interpretan y se devuelven como día calendario de Bogotá (UTC-5, sin horario de
 * verano). Así un evento que ocurre en la noche (p. ej. 23:30 de un viernes, que ya es sábado en UTC) cuenta
 * como el viernes y el plazo no se corre un día según la zona horaria del servidor.
 *
 * Misma regla que `src/app/shared/utils/dias-habiles.util.ts` del MF: el día base NO cuenta, el conteo
 * empieza el día siguiente.
 */
const ZONA_HORARIA = 'America/Bogota';
const DESFASE_BOGOTA = '-05:00';

const calendario = new Holidays('CO');
const festivosPorAnio = new Map<number, Set<string>>();

const formateador = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HORARIA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function festivosDelAnio(anio: number): Set<string> {
  let festivos = festivosPorAnio.get(anio);
  if (!festivos) {
    festivos = new Set(
      calendario
        .getHolidays(anio)
        .filter((f) => f.type === 'public')
        .map((f) => f.date.substring(0, 10)),
    );
    festivosPorAnio.set(anio, festivos);
  }
  return festivos;
}

/** Día calendario (`AAAA-MM-DD`) de Bogotá al que corresponde la fecha. */
export function fechaBogota(fecha: Date | string): string {
  const instante = typeof fecha === 'string' ? new Date(fecha) : fecha;
  if (Number.isNaN(instante.getTime())) {
    throw new RangeError('Fecha inválida');
  }
  return formateador.format(instante);
}

/** Medianoche de Bogotá del día calendario `AAAA-MM-DD`. */
function aFecha(dia: string): Date {
  return new Date(`${dia}T00:00:00${DESFASE_BOGOTA}`);
}

/** Suma `dias` días calendario a un `AAAA-MM-DD` (sin zonas horarias de por medio). */
function sumarDiasCalendario(dia: string, dias: number): string {
  const [anio, mes, diaMes] = dia.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, diaMes + dias));
  return fecha.toISOString().substring(0, 10);
}

function esHabil(dia: string): boolean {
  const [anio, mes, diaMes] = dia.split('-').map(Number);
  const diaSemana = new Date(Date.UTC(anio, mes - 1, diaMes)).getUTCDay();
  if (diaSemana === 0 || diaSemana === 6) return false;
  return !festivosDelAnio(anio).has(dia);
}

/** ¿El día (de Bogotá) de la fecha es hábil? No es sábado, domingo ni festivo público colombiano. */
export function esDiaHabil(fecha: Date | string): boolean {
  return esHabil(fechaBogota(fecha));
}

/**
 * Suma `dias` días hábiles. El día de la fecha base no cuenta; el conteo empieza el día siguiente.
 * Devuelve la medianoche de Bogotá del día resultante.
 */
export function sumarDiasHabiles(fecha: Date | string, dias: number): Date {
  if (!Number.isInteger(dias) || dias < 0) {
    throw new RangeError(
      'Los días hábiles a sumar deben ser un entero mayor o igual a 0',
    );
  }
  let dia = fechaBogota(fecha);
  let contados = 0;
  while (contados < dias) {
    dia = sumarDiasCalendario(dia, 1);
    if (esHabil(dia)) contados++;
  }
  return aFecha(dia);
}

/** Primer día hábil posterior a la fecha (el día del evento no cuenta aunque sea hábil). */
export function primerDiaHabilPosterior(fecha: Date | string): Date {
  return sumarDiasHabiles(fecha, 1);
}

/**
 * Suma `meses` meses calendario. Si el día no existe en el mes resultante se usa el último
 * (31/01 + 1 mes = 28/02; 29/02/2028 + 12 meses = 28/02/2029). Devuelve la medianoche de Bogotá.
 */
export function sumarMeses(fecha: Date | string, meses: number): Date {
  const [anio, mes, diaMes] = fechaBogota(fecha).split('-').map(Number);
  const indice = mes - 1 + meses;
  const anioDestino = anio + Math.floor(indice / 12);
  const mesDestino = ((indice % 12) + 12) % 12;
  const ultimoDia = new Date(
    Date.UTC(anioDestino, mesDestino + 1, 0),
  ).getUTCDate();
  const dia = Math.min(diaMes, ultimoDia);
  const texto = `${anioDestino}-${String(mesDestino + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  return aFecha(texto);
}
