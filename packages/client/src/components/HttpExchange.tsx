import type { CborLdMode, JellyVersion, Representation } from '../lib/types.ts';

const LINK_PATH = 'https://your-host/contexts/lws-notifications-v1.jsonld';

interface StaticExchange {
  request: string;
  response: string;
}

const NDJSON_EXCHANGES: Record<'link' | 'inline', StaticExchange> = {
  link: {
    request: `GET /notifications?interval=250&context=link HTTP/1.1
Accept: application/x-ndjson`,
    response: `HTTP/1.1 200 OK
Content-Type: application/x-ndjson
Link: <${LINK_PATH}>; rel="http://www.w3.org/ns/json-ld#context"; type="application/ld+json"
Cache-Control: no-store
Vary: Accept
Transfer-Encoding: chunked`,
  },
  inline: {
    request: `GET /notifications?interval=250&context=inline HTTP/1.1
Accept: application/x-ndjson`,
    response: `HTTP/1.1 200 OK
Content-Type: application/x-ndjson
Cache-Control: no-store
Vary: Accept
Transfer-Encoding: chunked`,
  },
};

const CBOR_EXCHANGES: Record<'plain' | CborLdMode, StaticExchange> = {
  plain: {
    request: `GET /notifications?interval=250&context=link HTTP/1.1
Accept: application/cbor-seq`,
    response: `HTTP/1.1 200 OK
Content-Type: application/cbor-seq
Link: <${LINK_PATH}>; rel="http://www.w3.org/ns/json-ld#context"; type="application/ld+json"
Cache-Control: no-store
Vary: Accept
Transfer-Encoding: chunked`,
  },
  default: {
    request: `GET /notifications?interval=250&context=inline&cborld=default HTTP/1.1
Accept: application/cbor-seq`,
    response: `HTTP/1.1 200 OK
Content-Type: application/cbor-seq
Cache-Control: no-store
Vary: Accept
Transfer-Encoding: chunked`,
  },
  custom: {
    request: `GET /notifications?interval=250&context=inline&cborld=custom HTTP/1.1
Accept: application/cbor-seq`,
    response: `HTTP/1.1 200 OK
Content-Type: application/cbor-seq
Cache-Control: no-store
Vary: Accept
Transfer-Encoding: chunked`,
  },
};

function jellyExchange(version: JellyVersion): StaticExchange {
  return {
    request: `GET /notifications?interval=250&jellyVersion=${version} HTTP/1.1
Accept: application/x-jelly-rdf`,
    response: `HTTP/1.1 200 OK
Content-Type: application/x-jelly-rdf
Cache-Control: no-store
Vary: Accept
Transfer-Encoding: chunked`,
  };
}

function selectExchange(props: {
  representation: Representation;
  inlineContext: boolean;
  cborldMode?: CborLdMode;
  jellyVersion?: JellyVersion;
}): { exchange: StaticExchange; label: string } {
  if (props.representation === 'jelly') {
    const version = props.jellyVersion ?? '1.2';
    return {
      exchange: jellyExchange(version),
      label: `static example · Jelly-RDF ${version}`,
    };
  }
  if (props.representation === 'ndjson') {
    const mode = props.inlineContext ? 'inline' : 'link';
    return {
      exchange: NDJSON_EXCHANGES[mode],
      label: `static example · ${props.inlineContext ? 'inline context' : 'link-only'}`,
    };
  }
  if (!props.inlineContext) {
    return {
      exchange: CBOR_EXCHANGES.plain,
      label: 'static example · plain CBOR · link-only',
    };
  }
  const mode = props.cborldMode ?? 'default';
  return {
    exchange: CBOR_EXCHANGES[mode],
    label: `static example · CBOR-LD · ${mode === 'custom' ? 'custom' : 'default'} compression table`,
  };
}

export function HttpExchange(props: {
  representation: Representation;
  inlineContext: boolean;
  cborldMode?: CborLdMode;
  jellyVersion?: JellyVersion;
}) {
  const selected = () => selectExchange(props);

  return (
    <section class="http-exchange" aria-label="Illustrative HTTP exchange">
      <div class="http-exchange-heading">
        <span>Illustrative HTTP exchange</span>
        <span>{selected().label}</span>
      </div>
      <div class="http-exchange-grid">
        <div>
          <span class="http-label">Request</span>
          <pre><code>{selected().exchange.request}</code></pre>
        </div>
        <div>
          <span class="http-label">Response headers</span>
          <pre><code>{selected().exchange.response}</code></pre>
        </div>
      </div>
    </section>
  );
}
