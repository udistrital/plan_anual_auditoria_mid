import { Test } from '@nestjs/testing';
import { of } from 'rxjs';
import { HallazgoRemisionService } from './hallazgo-remision.service';
import { AuditoriaCrudService } from 'src/shared/services/auditoria-crud.service';
import { TercerosHelperService } from 'src/shared/services/terceros-helper.service';
import { DominiosService } from 'src/shared/utils/dominios/dominios.service';
import { environment } from 'src/config/configuration';
import { HALLAZGO_ID } from '../../../test/fixtures/hallazgo-remision';

const { ETIQUETAS_ROL } = environment;

/** Histórico con la respuesta de la dependencia destino (#987, decisión 23). */
async function escenario(remisiones: any[], terceroFalla = false) {
  const crud = { traerDataCrud: jest.fn(async () => ({ Data: remisiones })) };
  const terceros = {
    getTerceroById: jest.fn(async (id: number) => {
      if (terceroFalla) throw new Error('Terceros caído');
      return { Id: id, NombreCompleto: `persona ${id}` };
    }),
  };
  const dominios = {
    getDependencias: jest.fn(() =>
      of({ parametros: [{ Id: 14, Nombre: 'Rectoría' }] }),
    ),
  };
  const modulo = await Test.createTestingModule({
    providers: [
      HallazgoRemisionService,
      { provide: AuditoriaCrudService, useValue: crud },
      { provide: TercerosHelperService, useValue: terceros },
      { provide: DominiosService, useValue: dominios },
    ],
  }).compile();
  return { service: modulo.get(HallazgoRemisionService), terceros };
}

describe('HallazgoRemisionService: respuesta en el histórico', () => {
  it('reemplaza respondida_por por { id, nombre } y etiqueta el rol', async () => {
    const { service, terceros } = await escenario([
      {
        hallazgo_id: HALLAZGO_ID,
        usuario_id: 10,
        dependencia_origen_id: 14,
        estado: 'rechazada',
        respuesta_observacion: 'No corresponde',
        respondida_por: 20,
        respondida_por_rol: 'ASISTENTE_DEPENDENCIA',
      },
    ]);

    const r = await service.getAll({ query: `hallazgo_id:${HALLAZGO_ID}` });

    expect(terceros.getTerceroById).toHaveBeenCalledWith(20);
    expect(r.Data[0].respondida_por).toEqual({
      id: 20,
      nombre: 'Persona 20',
    });
    expect(r.Data[0].respondida_por_rol).toBe(
      ETIQUETAS_ROL.ASISTENTE_DEPENDENCIA ?? 'ASISTENTE_DEPENDENCIA',
    );
    expect(r.Data[0].usuario).toEqual({ id: 10, nombre: 'Persona 10' });
  });

  it('sin respuesta: respondida_por sigue en null y no consulta Terceros por él', async () => {
    const { service, terceros } = await escenario([
      {
        hallazgo_id: HALLAZGO_ID,
        usuario_id: 10,
        estado: 'pendiente',
        respondida_por: null,
      },
    ]);

    const r = await service.getAll({ query: `hallazgo_id:${HALLAZGO_ID}` });

    expect(r.Data[0].respondida_por).toBeNull();
    expect(terceros.getTerceroById).toHaveBeenCalledTimes(1);
  });

  it('si Terceros falla, deja el id con nombre null', async () => {
    const { service } = await escenario(
      [{ hallazgo_id: HALLAZGO_ID, respondida_por: 20 }],
      true,
    );

    const r = await service.getAll({ query: `hallazgo_id:${HALLAZGO_ID}` });

    expect(r.Data[0].respondida_por).toEqual({ id: 20, nombre: null });
  });
});
