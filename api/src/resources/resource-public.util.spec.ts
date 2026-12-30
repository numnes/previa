import {
  isValidPublicHost,
  isValidPublicPath,
  normalizePublicPath,
  publicUrlFor,
} from './resource-public.util';

describe('resource-public.util', () => {
  it('accepts hostnames and localhost', () => {
    expect(isValidPublicHost('mqtt.example.com')).toBe(true);
    expect(isValidPublicHost('MQTT.Example.COM')).toBe(true);
    expect(isValidPublicHost('localhost')).toBe(true);
    expect(isValidPublicHost('https://mqtt.example.com')).toBe(false);
    expect(isValidPublicHost('mqtt.example.com/path')).toBe(false);
    expect(isValidPublicHost('')).toBe(false);
  });

  it('normalizes nginx paths', () => {
    expect(normalizePublicPath(undefined)).toBe('/');
    expect(normalizePublicPath('mqtt')).toBe('/mqtt');
    expect(normalizePublicPath('/mqtt/')).toBe('/mqtt');
    expect(isValidPublicPath('/')).toBe(true);
    expect(isValidPublicPath('/resources/mqtt')).toBe(true);
    expect(isValidPublicPath('/../etc')).toBe(false);
  });

  it('builds the public URL', () => {
    expect(publicUrlFor('mqtt.example.com', '/')).toBe('https://mqtt.example.com/');
    expect(publicUrlFor('mqtt.example.com', '/mqtt')).toBe(
      'https://mqtt.example.com/mqtt',
    );
  });
});
