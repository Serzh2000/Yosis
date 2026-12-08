import type { Project, SimulationConfig, SimulationResult } from '../../shared/types';
import { request, requestVoid } from './api';
import { pollJob } from './job-client';
import { t } from './i18n';

export class SimulationCompileError extends Error {}

function pause(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException(t('Операция отменена'), 'AbortError'));
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(new DOMException(t('Операция отменена'), 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 300);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function runSimulation(
  project: Project,
  config: SimulationConfig,
  signal: AbortSignal,
  onProgress?: (result: SimulationResult) => void,
): Promise<SimulationResult> {
  if (signal.aborted) throw new DOMException(t('Операция отменена'), 'AbortError');
  // Keep the submission response so cancellation can retrieve and cancel its job id.
  // Aborting this POST after the server queued the job would lose that id.
  let result = await request<SimulationResult>('/api/simulations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, config }),
  });
  const id = result.id;
  const cancel = () => {
    void requestVoid(`/api/simulations/${id}/cancel`, { method: 'POST' }).catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) {
    cancel();
    throw new DOMException(t('Операция отменена'), 'AbortError');
  }
  try {
    onProgress?.(result);
    while (result.status === 'queued' || result.status === 'running') {
      await pause(signal);
      if (signal.aborted) throw new DOMException(t('Операция отменена'), 'AbortError');
      result = await pollJob(`/api/simulations/${id}`, result, signal);
      onProgress?.(result);
    }
    if (result.status !== 'success' || !result.vcd) {
      const Failure = result.failureKind === 'compile' ? SimulationCompileError : Error;
      throw new Failure(
        result.error ||
          (result.status === 'cancelled'
            ? t('Симуляция отменена.')
            : t('Симулятор не вернул VCD.')),
      );
    }
    return result;
  } catch (failure) {
    if (!signal.aborted && (result.status === 'queued' || result.status === 'running')) cancel();
    throw failure;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
