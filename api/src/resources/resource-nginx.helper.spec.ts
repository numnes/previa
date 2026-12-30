import { existsSync } from 'fs';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { ConfigService } from '@nestjs/config';
import {
  applyResourceLocation,
  renderResourceLocation,
  resourceLocationPath,
} from './resource-nginx.helper';

describe('resource-nginx.helper', () => {
  let dir: string;
  let config: ConfigService;
  const ok = async () => undefined;
  const fail = async () => {
    throw new Error('nginx -t failed');
  };
  const at = (host: string, hostPort = 9001, path = '/') => ({
    host,
    path,
    hostPort,
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'previa-loc-'));
    config = { get: () => dir } as unknown as ConfigService;
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('keeps each hostname in its own folder', () => {
    expect(resourceLocationPath(config, 'A.example.com', 'mqtt')).toBe(
      join(dir, 'resources', 'a.example.com', 'mqtt.location'),
    );
  });

  it('strips the path prefix without doubling the slash', () => {
    const out = renderResourceLocation({
      slug: 'mqtt',
      ...at('a.example.com', 9001, '/mqtt/'),
    });
    expect(out).toContain('location = /mqtt {');
    expect(out).toContain('location ^~ /mqtt/ {');
    expect(out.match(/proxy_pass http:\/\/127\.0\.0\.1:9001\/;/g)).toHaveLength(2);
  });

  it('removes the previous hostname file when the domain changes', async () => {
    await applyResourceLocation(
      config,
      { slug: 'mqtt', previousHost: null, next: at('a.example.com') },
      ok,
    );
    await applyResourceLocation(
      config,
      { slug: 'mqtt', previousHost: 'a.example.com', next: at('b.example.com') },
      ok,
    );
    expect(existsSync(resourceLocationPath(config, 'a.example.com', 'mqtt'))).toBe(false);
    expect(existsSync(resourceLocationPath(config, 'b.example.com', 'mqtt'))).toBe(true);
  });

  it('restores files and skips the commit when nginx fails', async () => {
    const file = resourceLocationPath(config, 'a.example.com', 'mqtt');
    await applyResourceLocation(
      config,
      { slug: 'mqtt', previousHost: null, next: at('a.example.com') },
      ok,
    );
    const before = await readFile(file, 'utf8');
    const commit = jest.fn(ok);

    await expect(
      applyResourceLocation(
        config,
        {
          slug: 'mqtt',
          previousHost: 'a.example.com',
          next: at('b.example.com', 9002),
          commit,
        },
        fail,
      ),
    ).rejects.toThrow('nginx -t failed');
    await expect(
      applyResourceLocation(
        config,
        { slug: 'mqtt', previousHost: 'a.example.com', next: null, commit },
        fail,
      ),
    ).rejects.toThrow('nginx -t failed');

    expect(commit).not.toHaveBeenCalled();
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(existsSync(resourceLocationPath(config, 'b.example.com', 'mqtt'))).toBe(false);
  });

  it('restores and reloads again when the commit fails', async () => {
    const reload = jest.fn(ok);
    await expect(
      applyResourceLocation(
        config,
        {
          slug: 'mqtt',
          previousHost: null,
          next: at('a.example.com'),
          commit: async () => {
            throw new Error('db down');
          },
        },
        reload,
      ),
    ).rejects.toThrow('db down');
    expect(reload).toHaveBeenCalledTimes(2);
    expect(existsSync(resourceLocationPath(config, 'a.example.com', 'mqtt'))).toBe(false);
  });
});
