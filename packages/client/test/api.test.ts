import { describe, expect, it } from 'vitest';
import { notificationsUrl, parseContextLink } from '../src/api.ts';

const base = 'https://demo.example/notifications';
const rel = 'http://www.w3.org/ns/json-ld#context';

describe('Link header context parsing', () => {
  it('extracts the JSON-LD context target', () => {
    expect(
      parseContextLink(
        `</contexts/lws-notifications-v1.jsonld>; rel="${rel}"; type="application/ld+json"`,
        base,
      ),
    ).toBe('https://demo.example/contexts/lws-notifications-v1.jsonld');
  });

  it('resolves relative context targets against the response URL', () => {
    expect(
      parseContextLink(`<../contexts/lws-notifications-v1.jsonld>; rel="${rel}"`, base),
    ).toBe('https://demo.example/contexts/lws-notifications-v1.jsonld');
  });

  it('finds the context link among unrelated links', () => {
    const header = [
      '<https://demo.example/help>; rel="help"',
      `<https://demo.example/contexts/lws-notifications-v1.jsonld>; rel="alternate ${rel}"`,
      '<https://demo.example/next>; rel="next"',
    ].join(', ');
    expect(parseContextLink(header, base)).toBe(
      'https://demo.example/contexts/lws-notifications-v1.jsonld',
    );
  });

  it('returns null when the header has no context link', () => {
    expect(parseContextLink(null, base)).toBeNull();
    expect(parseContextLink('<https://demo.example/next>; rel="next"', base)).toBeNull();
  });

  it('rejects ambiguous context links', () => {
    const header = [
      `<https://one.example/contexts/lws-notifications-v1.jsonld>; rel="${rel}"`,
      `<https://two.example/contexts/lws-notifications-v1.jsonld>; rel="${rel}"`,
    ].join(', ');
    expect(() => parseContextLink(header, base)).toThrow(/more than one/i);
  });

  it('handles quoted commas in parameters', () => {
    const header = `<https://demo.example/contexts/lws-notifications-v1.jsonld>; rel="${rel}"; title="a,b"`;
    expect(parseContextLink(header, base)).toBe(
      'https://demo.example/contexts/lws-notifications-v1.jsonld',
    );
  });
});

describe('notification URLs', () => {
  it('always includes the context mode', () => {
    expect(
      notificationsUrl({ intervalMs: 250, inlineContext: false }),
    ).toBe('/notifications?interval=250&context=link');
    expect(
      notificationsUrl({ intervalMs: 250, inlineContext: true }),
    ).toBe('/notifications?interval=250&context=inline');
    expect(
      notificationsUrl({
        intervalMs: 250,
        inlineContext: true,
        representation: 'jelly',
        jellyVersion: '1.2',
      }),
    ).toBe('/notifications?interval=250&jellyVersion=1.2');
  });

  it('requests the Jelly version supported by the selected backend', () => {
    expect(
      notificationsUrl({
        baseUrl: 'https://lws-http-stream.apps.golem.cloud',
        intervalMs: 500,
        inlineContext: false,
        representation: 'jelly',
        jellyVersion: '1.1',
      }),
    ).toBe(
      'https://lws-http-stream.apps.golem.cloud/notifications?interval=500&jellyVersion=1.1',
    );
    expect(
      notificationsUrl({
        intervalMs: 250,
        inlineContext: false,
        representation: 'jelly',
        jellyVersion: '1.2',
      }),
    ).toBe('/notifications?interval=250&jellyVersion=1.2');
  });

  it('adds the CBOR-LD registry mode for cbor-seq requests', () => {
    expect(
      notificationsUrl({
        intervalMs: 250,
        inlineContext: true,
        representation: 'cbor-seq',
        cborldMode: 'custom',
      }),
    ).toBe('/notifications?interval=250&context=inline&cborld=custom');
    expect(
      notificationsUrl({
        intervalMs: 250,
        inlineContext: true,
        representation: 'cbor-seq',
        cborldMode: 'default',
      }),
    ).toBe('/notifications?interval=250&context=inline&cborld=default');
    expect(
      notificationsUrl({
        intervalMs: 250,
        inlineContext: false,
        representation: 'ndjson',
        cborldMode: 'custom',
      }),
    ).toBe('/notifications?interval=250&context=link');
  });

  it('prefixes the selected deployment base URL', () => {
    expect(
      notificationsUrl({
        baseUrl: 'https://lws-http-stream.apps.golem.cloud',
        intervalMs: 500,
        inlineContext: true,
        representation: 'cbor-seq',
      }),
    ).toBe(
      'https://lws-http-stream.apps.golem.cloud/notifications?interval=500&context=inline',
    );
    expect(
      notificationsUrl({
        baseUrl: 'https://lws-http-stream.vercel.app/',
        intervalMs: 0,
        inlineContext: false,
        representation: 'ndjson',
      }),
    ).toBe('https://lws-http-stream.vercel.app/notifications?interval=0&context=link');
  });
});
