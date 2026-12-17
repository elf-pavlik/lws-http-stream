import { encodePlainCborNotification } from './cbor.ts';
import { encodeCborLdNotification } from './cborld.ts';
import type { CborLdMode } from './cborld-registry.ts';
import { createJellyNotificationEncoder } from './jelly.ts';
import type { JellyVersion } from './jelly.ts';
import { withInlineContext } from './context.ts';
import type { LwsNotification } from './notifications.ts';
import { encodeNdjsonNotification } from './ndjson.ts';
import type { Representation } from './negotiation.ts';

export interface ChunkEvent {
  index: number;
  notification: LwsNotification;
  bytes: Uint8Array;
}

export interface NotificationStreamOptions {
  notifications: readonly LwsNotification[];
  representation: Representation;
  inlineContext: boolean;
  /** CBOR-LD registry mode; only used for inline-context CBOR. */
  cborldMode?: CborLdMode;
  intervalMs: number;
  /** Jelly-RDF protocol version. Defaults to 1.2 in the encoder. */
  jellyVersion?: JellyVersion;
  /** Number of notifications to emit. Omit to cycle the input forever. */
  count?: number;
  signal?: AbortSignal;
  onChunk?: (event: ChunkEvent) => void;
}

/**
 * Produce one notification per chunk and keep only the current item in memory.
 * The first item is enqueued immediately; later items are spaced by
 * `intervalMs`. Cancellation and request abort both stop the producer.
 */
export function createNotificationStream(
  options: NotificationStreamOptions,
): ReadableStream<Uint8Array> {
  const {
    notifications,
    representation,
    inlineContext,
    cborldMode,
    intervalMs,
    jellyVersion,
    signal,
    onChunk,
  } = options;
  const count = options.count ?? notifications.length;

  if (notifications.length === 0) {
    throw new RangeError('notifications must not be empty');
  }
  if (
    count !== Number.POSITIVE_INFINITY &&
    (!Number.isInteger(count) || count < 1)
  ) {
    throw new RangeError('count must be a positive integer or Infinity');
  }

  let cancelled = signal?.aborted ?? false;
  let consumerCancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  let signalListener: (() => void) | undefined;

  const interrupt = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    const resolve = wake;
    wake = undefined;
    resolve?.();
  };

  const stop = (): void => {
    if (cancelled) {
      return;
    }
    cancelled = true;
    interrupt();
  };

  const delay = (milliseconds: number): Promise<void> =>
    new Promise(resolve => {
      wake = resolve;
      timer = setTimeout(() => {
        timer = undefined;
        wake = undefined;
        resolve();
      }, milliseconds);
    });

  if (signal) {
    signalListener = stop;
    signal.addEventListener('abort', signalListener, { once: true });
  }

  const removeSignalListener = (): void => {
    if (signal && signalListener) {
      signal.removeEventListener('abort', signalListener);
      signalListener = undefined;
    }
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const jellyEncoder =
        representation === 'jelly'
          ? createJellyNotificationEncoder(jellyVersion)
          : undefined;

      try {
        for (let index = 0; index < count; index += 1) {
          if (cancelled) {
            break;
          }

          if (index > 0) {
            // Always yield between chunks, including interval=0, so an infinite
            // stream cannot monopolize the event loop or outrun its reader.
            await delay(intervalMs);
          }

          if (cancelled) {
            break;
          }

          const notification = notifications[index % notifications.length]!;
          const encodedChunks: Uint8Array[] =
            representation === 'jelly'
              ? jellyEncoder!.addNotification(notification)
              : [
                  representation === 'ndjson'
                    ? encodeNdjsonNotification(
                        inlineContext ? withInlineContext(notification) : notification,
                      )
                    : inlineContext
                      ? await encodeCborLdNotification(notification, cborldMode)
                      : encodePlainCborNotification(notification),
                ];

          if (cancelled) {
            break;
          }

          try {
            for (const bytes of encodedChunks) {
              controller.enqueue(bytes);
            }
          } catch (error) {
            if (cancelled) {
              break;
            }
            throw error;
          }

          onChunk?.({
            index,
            notification,
            bytes: encodedChunks.at(-1) ?? new Uint8Array(),
          });
        }

        if (!consumerCancelled) {
          if (jellyEncoder) {
            for (const bytes of jellyEncoder.finish()) {
              controller.enqueue(bytes);
            }
          }
          controller.close();
        }
      } catch (error) {
        if (!cancelled) {
          try {
            controller.error(error);
          } catch {
            // The consumer may already have cancelled the stream.
          }
        }
      } finally {
        removeSignalListener();
      }
    },

    cancel() {
      consumerCancelled = true;
      stop();
      removeSignalListener();
    },
  });
}
