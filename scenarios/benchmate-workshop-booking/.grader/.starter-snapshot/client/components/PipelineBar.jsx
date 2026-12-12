import React, { useState } from 'react';

/**
 * Live API Pipeline Inspector Bar
 * Shows last request method, URL, HTTP status, elapsed latency (ms),
 * optional response headers, and expandable JSON payload + recent history.
 */
export default function PipelineBar({ history = [] }) {
  const [expanded, setExpanded] = useState(false);
  const latest = history[0];

  if (!latest) return null;

  const isErr = latest.status >= 400;

  return (
    <section className={`pipeline-bar ${isErr ? 'is-err' : 'is-ok'}`}>
      <div className="pipeline-summary">
        <span className={`status-pill ${isErr ? 'err' : 'ok'}`}>HTTP {latest.status}</span>
        <strong>
          {latest.method} {latest.url}
        </strong>
        <span className="latency-pill">{latest.elapsedMs} ms</span>
        {latest.meta && <span className="meta-pill">{latest.meta}</span>}
        {latest.body?.error && <code className="err-code">{JSON.stringify(latest.body)}</code>}
        <button
          type="button"
          className="btn btn-secondary btn-sm pipeline-toggle"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? 'Hide Log' : `API Log (${history.length})`}
        </button>
      </div>

      {expanded && (
        <div className="pipeline-log">
          {history.slice(0, 8).map((entry, idx) => (
            <div key={entry.id || idx} className="pipeline-log-row">
              <span className={`status-pill ${entry.status >= 400 ? 'err' : 'ok'}`}>
                {entry.status}
              </span>
              <code>
                {entry.method} {entry.url}
              </code>
              <span className="muted">{entry.elapsedMs} ms</span>
              <code className="payload-preview">
                {JSON.stringify(entry.body).slice(0, 140)}
              </code>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
