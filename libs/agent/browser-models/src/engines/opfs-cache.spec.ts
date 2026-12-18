import { fakeOpfs } from '../testing/fake-opfs.ts';
import { opfsCache } from './opfs-cache.ts';

describe('opfsCache', () => {
  it('stores, finds and deletes files by URL', async () => {
    const { files, root } = fakeOpfs();
    const cache = opfsCache('test', root);
    const url = 'https://huggingface.co/model/resolve/main/config.json';

    expect(await cache.match(url)).toBeUndefined();
    await cache.put(url, new Response('{"a":1}'));
    expect(files.size).toBe(1);
    expect(await (await cache.match(url))?.text()).toBe('{"a":1}');
    expect((await cache.file(url))?.size).toBe(7);

    expect(await cache.delete(url)).toBe(true);
    expect(await cache.match(url)).toBeUndefined();
    expect(await cache.delete(url)).toBe(false);
  });

  it('hands out a stored file with its size, which transformers.js needs to read it in one go', async () => {
    const { root } = fakeOpfs();
    const cache = opfsCache('test', root);
    await cache.put('model', new Response('weights'));

    const stored = await cache.match('model');
    expect(stored?.headers.get('Content-Length')).toBe('7');
  });

  it('removes a file whose download failed', async () => {
    const { files, root } = fakeOpfs();
    const cache = opfsCache('test', root);
    const body = new ReadableStream({
      pull: (controller) => controller.error(new Error('offline')),
    });

    await expect(cache.put('model', new Response(body))).rejects.toThrow(
      'offline',
    );
    expect(files.size).toBe(0);
  });

  it('treats an empty file, left by a download cut off by a closed tab, as missing', async () => {
    const { files, root } = fakeOpfs();
    const cache = opfsCache('test', root);
    await cache.put('model', new Response('weights'));
    for (const name of files.keys()) files.set(name, new Blob([]));

    expect(await cache.file('model')).toBeUndefined();
    expect(await cache.match('model')).toBeUndefined();
  });
});
