/**
 * Isolated concurrency scheduler & per-customer serializer for the Social Bot Engine
 * (WhatsApp / Instagram / Facebook / Web Simulator).
 *
 * Ensures:
 * - Storefront HTTP requests are never blocked when 100+ customers message the bot simultaneously.
 * - Bot replies are smoothly staggered with a fair FIFO queue (max concurrent workers).
 * - Rapid double-taps from the same customer are serialized so cart/orders never collide or duplicate.
 */

interface QueueTask<T> {
  execute: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

const MAX_CONCURRENT_BOT_WORKERS = 8;
const MAX_QUEUE_LENGTH = 500;
const STAGGER_DELAY_MS = 25; // smoothly spreads spikes of 100 simultaneous messages

let activeWorkers = 0;
const pendingQueue: Array<QueueTask<unknown>> = [];
const customerLocks = new Map<string, Promise<unknown>>();

function pumpQueue(): void {
  while (activeWorkers < MAX_CONCURRENT_BOT_WORKERS && pendingQueue.length > 0) {
    const task = pendingQueue.shift();
    if (!task) break;
    activeWorkers += 1;

    const run = async () => {
      try {
        if (pendingQueue.length > 10) {
          await new Promise((r) => setTimeout(r, STAGGER_DELAY_MS));
        }
        const result = await task.execute();
        task.resolve(result);
      } catch (err) {
        task.reject(err);
      } finally {
        activeWorkers -= 1;
        pumpQueue();
      }
    };

    void run();
  }
}

export function enqueueBotTask<T>(customerKey: string, execute: () => Promise<T>): Promise<T> {
  if (pendingQueue.length >= MAX_QUEUE_LENGTH) {
    return Promise.reject(new Error('البوت مشغول حالياً بعدد كبير من الرسائل، يرجى المحاولة بعد لحظة'));
  }

  // Serialize tasks for the SAME customer so double-clicks never corrupt cart/order state
  const prevLock = customerLocks.get(customerKey) || Promise.resolve();

  const chainedPromise = prevLock
    .catch(() => undefined)
    .then(
      () =>
        new Promise<T>((resolve, reject) => {
          pendingQueue.push({
            execute,
            resolve: resolve as (v: unknown) => void,
            reject,
          });
          pumpQueue();
        }),
    );

  customerLocks.set(customerKey, chainedPromise);
  chainedPromise.finally(() => {
    if (customerLocks.get(customerKey) === chainedPromise) {
      customerLocks.delete(customerKey);
    }
  });

  return chainedPromise;
}

export function getBotQueueStats() {
  return {
    activeWorkers,
    queuedTasks: pendingQueue.length,
    activeCustomerSessions: customerLocks.size,
  };
}
