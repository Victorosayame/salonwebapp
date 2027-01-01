import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PaymentProvider } from './payment.provider';
import { PaymentsService } from './payments.service';
import { PaymentsWorker } from './payments.worker';

describe('dedicated payment worker lifecycle', () => {
  afterEach(() => jest.useRealTimers());
  async function worker(enabled: boolean, task: () => Promise<void>) {
    const module = await Test.createTestingModule({
      providers: [
        PaymentsWorker,
        {
          provide: ConfigService,
          useValue: new ConfigService({
            PAYMENT_CONFIG: { workerEnabled: enabled },
          }),
        },
        { provide: PaymentProvider, useValue: { enabled: true } },
        { provide: PaymentsService, useValue: { processBatch: task } },
      ],
    }).compile();
    await module.init();
    return module;
  }
  it('does no work when disabled', async () => {
    jest.useFakeTimers();
    const task = jest.fn<() => Promise<void>>().mockResolvedValue();
    const module = await worker(false, task);
    await jest.advanceTimersByTimeAsync(15000);
    expect(task).not.toHaveBeenCalled();
    await module.close();
  });
  it('does not overlap batches and drains in flight work on shutdown', async () => {
    jest.useFakeTimers();
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const task = jest.fn<() => Promise<void>>().mockReturnValue(gate);
    const module = await worker(true, task);
    await jest.advanceTimersByTimeAsync(20000);
    expect(task).toHaveBeenCalledTimes(1);
    let stopped = false;
    const closing = module.close().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    finish();
    await closing;
    await jest.advanceTimersByTimeAsync(20000);
    expect(task).toHaveBeenCalledTimes(1);
  });
});
