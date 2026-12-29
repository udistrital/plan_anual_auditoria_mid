import { Test, TestingModule } from '@nestjs/testing';
import { HallazgoRemisionController } from './hallazgo-remision.controller';
import { HallazgoRemisionService } from './hallazgo-remision.service';
import { RemisionHallazgoService } from './remision-hallazgo.service';

describe('Controlador HallazgoRemision', () => {
  let controller: HallazgoRemisionController;
  let service: HallazgoRemisionService;
  let remision: RemisionHallazgoService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HallazgoRemisionController],
      providers: [
        {
          provide: HallazgoRemisionService,
          useValue: {
            getAll: jest.fn().mockResolvedValue({ Data: [] }),
            getOne: jest.fn().mockResolvedValue({ Data: [] }),
          },
        },
        {
          provide: RemisionHallazgoService,
          useValue: {
            remitir: jest.fn().mockResolvedValue({ Status: 201 }),
          },
        },
      ],
    }).compile();

    controller = module.get<HallazgoRemisionController>(
      HallazgoRemisionController,
    );
    service = module.get<HallazgoRemisionService>(HallazgoRemisionService);
    remision = module.get<RemisionHallazgoService>(RemisionHallazgoService);
  });

  it('remitir delega en RemisionHallazgoService con el body (#987)', async () => {
    const body = {
      hallazgo_id: '6a25babec5406015a57e555d',
      dependencia_destino_id: [22],
      observacion: 'Corresponde a Sistemas',
      usuario_id: 93543,
      usuario_rol: 'JEFE_DEPENDENCIA',
    };
    await controller.remitir(body);
    expect(remision.remitir).toHaveBeenCalledWith(body);
  });

  it('debería estar definido', () => {
    expect(controller).toBeDefined();
  });

  it('getAll debe llamar a service.getAll con los parámetros de consulta', async () => {
    const queryParams = { filter: 'test' };
    await controller.getAll(queryParams);
    expect(service.getAll).toHaveBeenCalledWith(queryParams);
  });

  it('getById debe llamar a service.getOne con el id', async () => {
    const id = '123';
    await controller.getById(id);
    expect(service.getOne).toHaveBeenCalledWith(id);
  });
});
