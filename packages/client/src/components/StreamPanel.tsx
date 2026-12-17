import { Show } from 'solid-js';
import { HttpExchange } from './HttpExchange.tsx';
import { NotificationList } from './NotificationList.tsx';
import { Statistics } from './Statistics.tsx';
import { Toggle } from './Toggle.tsx';
import type { CborLdMode } from '../lib/types.ts';
import type { StreamSession } from '../lib/session.ts';

export function StreamPanel(props: {
  title: string;
  mediaType: string;
  session: StreamSession;
  counterpartIds: Set<string>;
  tone: 'ndjson' | 'cbor' | 'jelly';
  inlineContext?: boolean;
  onToggleContext?: () => void;
  cborldMode?: CborLdMode;
  onToggleCborldMode?: () => void;
}) {
  return (
    <section class={`panel panel-${props.tone}`}>
      <header class="panel-header">
        <div>
          <h2>{props.title}</h2>
          <code class="media-type">{props.mediaType}</code>
        </div>
        <div class="panel-actions">
          {props.inlineContext !== undefined && props.onToggleContext ? (
            <Toggle
              checked={props.inlineContext}
              label="@context"
              onLabel="inline"
              offLabel="link only"
              title="Toggles @context and, while streams are running, restarts all three"
              onToggle={props.onToggleContext}
            />
          ) : null}
          {props.cborldMode !== undefined && props.onToggleCborldMode ? (
            <Toggle
              checked={props.cborldMode === 'custom'}
              label="custom table"
              onLabel="custom"
              offLabel="default"
              title="Toggles the CBOR-LD custom compression table and, while streams are running, restarts all three"
              onToggle={props.onToggleCborldMode}
            />
          ) : null}
          <span class="encoding-badge">{props.tone === 'ndjson' ? 'text' : 'binary'}</span>
        </div>
      </header>

      <Statistics stats={props.session.stats()} />

      <HttpExchange
        representation={props.session.representation}
        inlineContext={props.inlineContext ?? false}
        cborldMode={props.cborldMode}
      />

      <NotificationList
        items={props.session.items()}
        counterpartIds={props.counterpartIds}
        status={props.session.stats().status}
      />

      <Show when={props.session.stats().contextUrl}>
        {contextUrl => (
          <footer class="panel-footer">
            <span>JSON-LD context from Link</span>
            <a href={contextUrl()} target="_blank" rel="noreferrer">
              {contextUrl()}
            </a>
          </footer>
        )}
      </Show>
    </section>
  );
}
