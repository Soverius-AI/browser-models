/**
 * An in-memory stand-in for the Origin Private File System. Like OPFS, a created file is empty
 * until its writable stream closes.
 */
export function fakeOpfs(): {
  readonly files: Map<string, Blob>;
  readonly root: () => Promise<FileSystemDirectoryHandle>;
} {
  const files = new Map<string, Blob>();
  const folder = {
    async getDirectoryHandle() {
      return folder;
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!files.has(name)) {
        if (!options?.create)
          throw new DOMException('missing', 'NotFoundError');
        files.set(name, new Blob([]));
      }
      return {
        getFile: async () => new File([files.get(name) ?? new Blob([])], name),
        createWritable: async () => {
          const chunks: Uint8Array<ArrayBuffer>[] = [];
          return new WritableStream<Uint8Array<ArrayBuffer>>({
            write: (chunk) => void chunks.push(chunk),
            close: () => void files.set(name, new Blob(chunks)),
          });
        },
      };
    },
    async removeEntry(name: string) {
      if (!files.delete(name))
        throw new DOMException('missing', 'NotFoundError');
    },
  };
  return {
    files,
    root: async () => folder as unknown as FileSystemDirectoryHandle,
  };
}
