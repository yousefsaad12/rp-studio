import React, { useEffect, useState } from 'react';
import PipelineBar from './components/PipelineBar.jsx';

export default function App() {
  const [tools, setTools] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [category, setCategory] = useState('');
  const [userId, setUserId] = useState('1');
  const [toolId, setToolId] = useState('');
  const [startDate, setStartDate] = useState('2026-12-15');
  const [endDate, setEndDate] = useState('2026-12-16');
  const [history, setHistory] = useState([]);
  const [notice, setNotice] = useState('');

  async function request(url, options = {}) {
    const started = performance.now();
    const response = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', 'X-User-Id': userId, ...options.headers },
    });
    const body = await response.json();
    setHistory((previous) => [{
      id: `${Date.now()}-${previous.length}`,
      method: options.method || 'GET',
      url,
      status: response.status,
      elapsedMs: Math.round(performance.now() - started),
      body,
    }, ...previous].slice(0, 20));
    return { response, body };
  }

  async function loadData() {
    const [toolResult, reservationResult] = await Promise.all([
      request(`/api/tools${category ? `?category=${encodeURIComponent(category)}` : ''}`),
      request('/api/reservations'),
    ]);
    setTools(toolResult.body.items || []);
    setReservations(reservationResult.body.items || []);
  }

  useEffect(() => {
    loadData();
  }, [category, userId]);

  async function submitReservation(event) {
    event.preventDefault();
    const { response, body } = await request('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({ toolId: Number(toolId), startDate, endDate }),
    });
    setNotice(response.ok ? 'Reservation created.' : body.error);
    if (response.ok) loadData();
  }

  async function cancelReservation(id) {
    const { response, body } = await request(`/api/reservations/${id}/cancel`, { method: 'PATCH' });
    setNotice(response.ok ? 'Reservation cancelled.' : body.error);
    loadData();
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <h1>BenchMate</h1>
          <p className="subtitle">Community workshop · shared tools, better projects</p>
        </div>
        <label className="controls-row">
          Member
          <select value={userId} onChange={(event) => setUserId(event.target.value)}>
            <option value="1">Maya Chen</option>
            <option value="2">Leo Park</option>
          </select>
        </label>
      </header>
      <PipelineBar history={history} />
      <section className="stat-row">
        <div className="stat-card"><span className="muted">Tools listed</span><div className="stat-value">{tools.length}</div></div>
        <div className="stat-card"><span className="muted">Reservations</span><div className="stat-value">{reservations.length}</div></div>
        <div className="stat-card"><span className="muted">Workshop status</span><div className="stat-value">Open</div></div>
      </section>
      <div className="layout-split">
        <section>
          <div className="row-between">
            <div><h2>Tool library</h2><p className="muted">Find the right tool for your next build.</p></div>
            <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Filter by category">
              <option value="">All categories</option>
              <option value="woodworking">Woodworking</option>
              <option value="metalworking">Metalworking</option>
              <option value="electronics">Electronics</option>
            </select>
          </div>
          <div className="grid-cards">
            {tools.map((tool) => (
              <article key={tool.id} className={`card card-interactive ${String(tool.id) === toolId ? 'selected' : ''}`} onClick={() => setToolId(String(tool.id))}>
                <span className="badge">{tool.category}</span>
                <h3>{tool.name}</h3>
                <p className="muted">{tool.location} · {tool.condition} condition</p>
                <button type="button" className="btn-secondary btn-sm">Select tool</button>
              </article>
            ))}
          </div>
        </section>
        <aside className="stack">
          <form className="panel stack" onSubmit={submitReservation}>
            <h2>Reserve a tool</h2>
            <label>Selected tool
              <select value={toolId} onChange={(event) => setToolId(event.target.value)} required>
                <option value="">Choose a tool</option>
                {tools.map((tool) => <option key={tool.id} value={tool.id}>{tool.name}</option>)}
              </select>
            </label>
            <label>Start date<input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} required /></label>
            <label>End date<input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} required /></label>
            <button type="submit">Create reservation</button>
            {notice && <span className="muted" role="status">{notice}</span>}
          </form>
          <section className="panel">
            <h2>Reservation desk</h2>
            {reservations.length === 0 ? <p className="muted">No reservations yet.</p> : (
              <table className="data-table">
                <thead><tr><th>Tool</th><th>Member</th><th>Status</th><th /></tr></thead>
                <tbody>{reservations.map((item) => (
                  <tr key={item.id}>
                    <td>{item.toolName}</td><td>{item.userName}</td><td>{item.status}</td>
                    <td>{item.status === 'active' && <button className="btn-danger btn-sm" onClick={() => cancelReservation(item.id)}>Cancel</button>}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
