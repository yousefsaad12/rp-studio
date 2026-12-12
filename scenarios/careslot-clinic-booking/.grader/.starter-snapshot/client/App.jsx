import React, { useEffect, useState } from 'react';
import PipelineBar from './components/PipelineBar.jsx';

export default function App() {
  const [doctors, setDoctors] = useState([]);
  const [slots, setSlots] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [patientId, setPatientId] = useState('1');
  const [selectedSlot, setSelectedSlot] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('care-slot-retry-101');
  const [history, setHistory] = useState([]);

  async function api(method, url, body, headers = {}) {
    const started = performance.now();
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json();
    setHistory((old) => [{
      id: `${Date.now()}-${old.length}`,
      method,
      url,
      status: response.status,
      elapsedMs: Math.round(performance.now() - started),
      body: payload,
    }, ...old]);
    return payload;
  }

  async function loadData() {
    const doctorsResult = await api('GET', '/api/doctors');
    setDoctors(doctorsResult.items || []);
    const slotsResult = await api('GET', '/api/slots');
    setSlots(slotsResult.items || []);
  }

  async function loadAppointments() {
    const result = await api('GET', '/api/appointments', undefined, { 'X-Patient-Id': patientId });
    setAppointments(result.items || []);
  }

  useEffect(() => { loadData(); }, []);

  async function bookAppointment(event) {
    event.preventDefault();
    if (!selectedSlot) return;
    await api('POST', '/api/appointments',
      { slotId: Number(selectedSlot) },
      { 'X-Patient-Id': patientId, 'Idempotency-Key': idempotencyKey });
    await loadAppointments();
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <span className="eyebrow">CareSlot Clinic</span>
          <h1>Appointment desk</h1>
        </div>
        <PipelineBar history={history} />
      </header>
      <section className="layout-split">
        <aside className="panel booking-panel">
          <h2>Book a visit</h2>
          <label>Patient
            <select value={patientId} onChange={(e) => setPatientId(e.target.value)}>
              <option value="1">Amina Rahman</option>
              <option value="2">Lucas Chen</option>
            </select>
          </label>
          <label>Idempotency key
            <input value={idempotencyKey} onChange={(e) => setIdempotencyKey(e.target.value)} />
          </label>
          <label>Time slot
            <select value={selectedSlot} onChange={(e) => setSelectedSlot(e.target.value)}>
              <option value="">Choose a slot</option>
              {slots.map((slot) => (
                <option key={slot.id} value={slot.id} disabled={slot.status === 'booked'}>
                  Slot {slot.id} - {slot.status} - {new Date(slot.startsAt).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" onClick={bookAppointment}>Reserve appointment</button>
        </aside>
        <section className="panel">
          <div className="section-heading">
            <h2>Doctors & availability</h2>
            <button className="btn btn-secondary" onClick={loadAppointments}>Load my appointments</button>
          </div>
          <div className="grid-cards">
            {doctors.map((doctor) => (
              <article className="card" key={doctor.id}>
                <span className="badge">{doctor.specialty}</span>
                <h3>{doctor.name}</h3>
                <p>{slots.filter((slot) => slot.doctorId === doctor.id).length} slots</p>
              </article>
            ))}
          </div>
          <h3>Appointments</h3>
          <div className="data-table">
            {appointments.map((item) => (
              <div className="table-row" key={item.id}>
                <span>#{item.id}</span><strong>Slot {item.slotId}</strong><span>{item.status}</span>
              </div>
            ))}
            {appointments.length === 0 && <p className="muted">No appointments loaded.</p>}
          </div>
        </section>
      </section>
    </main>
  );
}
