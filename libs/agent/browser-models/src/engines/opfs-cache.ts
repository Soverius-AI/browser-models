/**
 * A transformers.js cache (`env.customCache`) that stores model files in the Origin Private
 * File System instead of the Cache API. Files are named by the SHA-256 of their URL and
 * streamed to disk, so large weights never sit in memory.
 */
export interface FileCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
}

/** A `FileCache` that also hands out the stored file itself, without reading it. */
export interface OpfsCache extends FileCache {
  file(key: string): Promise<File | undefined>;
}

export function opfsCache(
  directoryName = 'soverius-transformers',
  root: () => Promise<FileSystemDirectoryHandle> = () =>
    navigator.storage.getDirectory(),
): OpfsCache {
  const directory = async () =>
    (await root()).getDirectoryHandle(directoryName, { create: true });

  async function file(key: string): Promise<File | undefined> {
    try {
      const handle = await (
        await directory()
      ).getFileHandle(await fileName(key));
      const stored = await handle.getFile();
      // A write commits on close: a download cut off by a closed tab leaves an empty file.
      return stored.size > 0 ? stored : undefined;
    } catch {
      return undefined;
    }
  }

  return {
    file,

    async match(key) {
      const stored = await file(key);
      // With its size: transformers.js reads a response of unknown length into a buffer that
      // it copies anew for every chunk, which takes minutes for a model of some gigabytes.
      return (
        stored &&
        new Response(stored, {
          headers: { 'Content-Length': String(stored.size) },
        })
      );
    },

    async put(key, response) {
      if (!response.body) return;
      const name = await fileName(key);
      const folder = await directory();
      const handle = await folder.getFileHandle(name, { create: true });
      try {
        await response.body.pipeTo(await handle.createWritable());
      } catch (error) {
        // Never leave a half-written file that would look cached.
        await folder.removeEntry(name).catch(() => undefined);
        throw error;
      }
    },

    async delete(key) {
      try {
        await (await directory()).removeEntry(await fileName(key));
        return true;
      } catch {
        return false;
      }
    },
  };
}

async function fileName(key: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
