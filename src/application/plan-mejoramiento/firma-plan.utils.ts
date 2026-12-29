/** Lógica pura de la confirmación y firma del plan (#979), sin acceso a servicios */

/** Etapas del servicio de firma: la primera, las intermedias y la última (firma criptográfica y QR) */
export const ETAPA_FIRMA = { PRIMERA: 1, INTERMEDIA: 2, FINAL: 3 } as const;

export interface ResponsableAccion {
  accion_mejora_id: any;
  dependencia_id: number;
  dependencia_lider?: boolean;
}

export interface ParticipacionDependencia {
  dependencia_id: number;
  acciones_lider: number;
  acciones_apoyo: number;
}

/**
 * Cuántas acciones lidera y apoya cada dependencia auditada. Cuenta acciones, no responsables: una
 * dependencia registrada dos veces en la misma acción cuenta una vez, como líder si alguna fila lo dice.
 */
export function participacionPorDependencia(
  auditadas: number[],
  responsables: ResponsableAccion[],
): ParticipacionDependencia[] {
  const idAccion = (valor: any) => String(valor?._id ?? valor ?? '');
  return [...new Set(auditadas.map(Number))].map((dependenciaId) => {
    const rolPorAccion = new Map<string, boolean>();
    for (const r of responsables) {
      if (Number(r.dependencia_id) !== dependenciaId) continue;
      const accion = idAccion(r.accion_mejora_id);
      rolPorAccion.set(
        accion,
        (rolPorAccion.get(accion) ?? false) || !!r.dependencia_lider,
      );
    }
    const roles = [...rolPorAccion.values()];
    return {
      dependencia_id: dependenciaId,
      acciones_lider: roles.filter(Boolean).length,
      acciones_apoyo: roles.filter((lider) => !lider).length,
    };
  });
}

/** Confirman y firman las dependencias auditadas que lideran al menos una acción */
export function dependenciasRequeridas(
  participacion: ParticipacionDependencia[],
): number[] {
  return participacion
    .filter((p) => p.acciones_lider > 0)
    .map((p) => p.dependencia_id);
}

/**
 * Etapa de la siguiente firma. La última lleva la firma criptográfica y el QR; con un solo firmante la
 * primera es también la última.
 */
export function etapaFirma(
  firmasHechas: number,
  totalFirmantes: number,
): number {
  if (totalFirmantes <= 1 || firmasHechas >= totalFirmantes - 1)
    return ETAPA_FIRMA.FINAL;
  return firmasHechas === 0 ? ETAPA_FIRMA.PRIMERA : ETAPA_FIRMA.INTERMEDIA;
}

/** Firmantes que aún no han firmado, en el orden en que se generó el documento */
export function firmantesPendientes(
  firmantes: number[],
  firmas: { dependencia_id: number }[],
): number[] {
  const firmadas = new Set(
    (firmas ?? []).map((f) => Number(f?.dependencia_id)),
  );
  return (firmantes ?? []).map(Number).filter((d) => !firmadas.has(d));
}

/** true si las dos listas tienen las mismas dependencias, sin importar el orden */
export function mismasDependencias(a: number[], b: number[]): boolean {
  const x = new Set(a.map(Number));
  const y = new Set(b.map(Number));
  return x.size === y.size && [...x].every((d) => y.has(d));
}
