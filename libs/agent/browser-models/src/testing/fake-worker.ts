/**
 * The test environment has no Worker: a stand-in that records how engines create theirs.
 * With `serve`, it also runs the worker's code in this thread over a real message channel;
 * `serve` returns what ending the worker does. `onTerminate` sees every `terminate()`.
 */
export function fakeWorker(
  serve?: (port: MessagePort) => () => void,
  onTerminate: () => void = () => undefined,
) {
  return class FakeWorker {
    static readonly started: { url: string; options: WorkerOptions }[] = [];
    readonly #port: MessagePort | undefined;
    readonly #stop: (() => void) | undefined;
    onerror: ((event: ErrorEvent) => void) | null = null;

    constructor(url: URL, options: WorkerOptions) {
      FakeWorker.started.push({ url: url.href, options });
      if (!serve) return;
      const { port1, port2 } = new MessageChannel();
      this.#port = port1;
      this.#stop = serve(port2);
    }

    set onmessage(listener: ((event: MessageEvent) => void) | null) {
      if (this.#port) this.#port.onmessage = listener;
    }

    postMessage(message: unknown): void {
      this.#port?.postMessage(message);
    }

    terminate(): void {
      this.#port?.close();
      this.#stop?.();
      onTerminate();
    }
  };
}
