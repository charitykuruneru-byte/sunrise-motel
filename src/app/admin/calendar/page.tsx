"use client";

import { adminFetch as fetch } from "@/lib/admin-action-client";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Calendar, Loader2, RefreshCw, Shield, Trash2 } from "lucide-react";
import { AdminPageFrame } from "@/components/admin/admin-navigation";

/**
 * ROOM CALENDAR — 30 nights, one row per physical room.
 *
 * Four colours, each one a fact rather than a decoration:
 *   green  free for that night
 *   blue   a stay is assigned to that room (bookings.assigned_room_id)
 *   red    blocked — a dated hold, which is also the row that takes the room off sale
 *   yellow the room needs attention today (its `state`)
 *
 * Bookings that have not been assigned to a physical room appear in their own strip
 * rather than being painted onto a row nobody chose for them.
 */

type GridRoom = { id: string; roomNumber: string; floor: string | null; state: string; roomTypeId: string; roomType: string; isActive: boolean };
type Stay = { id: string; reference: string; guestName: string; assignedRoomId: string | null; checkIn: string; checkOut: string; status: string };
type Block = { id: string; roomNumber: string; startDate: string; endDate: string; reason: string; note: string | null };
type Unassigned = { id: string; reference: string; guestName: string; roomType: string; checkIn: string; checkOut: string; roomOptions: string[] };

const REASONS = ["maintenance", "hold", "ooo", "other"];

function nextCalendarDay(value: string) {
  const date = new Date(`${value}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function nightsInRange(start: string, end: string) {
  if (!start || !end) return 0;
  const startMs = Date.parse(`${start}T12:00:00.000Z`);
  const endMs = Date.parse(`${end}T12:00:00.000Z`);
  return Math.max(0, Math.round((endMs - startMs) / 86_400_000));
}

export default function CalendarPage() {
  return (
    <Suspense fallback={<AdminPageFrame><main className="manager-tool-page">Loading room operations…</main></AdminPageFrame>}>
      <CalendarPageContent />
    </Suspense>
  );
}

function CalendarPageContent() {
  const searchParams = useSearchParams();
  const requestedView = searchParams.get("view");
  const view = requestedView === "unassigned" || requestedView === "room-blocks" ? requestedView : "availability";
  const [days, setDays] = useState<string[]>([]);
  const [rooms, setRooms] = useState<GridRoom[]>([]);
  const [stays, setStays] = useState<Stay[]>([]);
  const [unassigned, setUnassigned] = useState<Unassigned[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [today, setToday] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ roomNumber: "", startDate: "", endDate: "", reason: "maintenance", note: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/calendar", { cache: "no-store" });
      const data = (await response.json()) as {
        days?: string[];
        rooms?: GridRoom[];
        stays?: Stay[];
        unassigned?: Unassigned[];
        blocks?: Block[];
        today?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error ?? "Could not load the calendar.");
      setDays(data.days ?? []);
      setRooms(data.rooms ?? []);
      setStays(data.stays ?? []);
      setUnassigned(data.unassigned ?? []);
      setBlocks(data.blocks ?? []);
      setToday(data.today ?? "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load().catch((caught) => setError(caught instanceof Error ? caught.message : "Could not load the calendar."));
  }, [load]);

  const block = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/room-blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await response.json()) as { block?: Block; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not block that room.");
      setNotice(`Room ${data.block?.roomNumber} held from ${data.block?.startDate} to ${data.block?.endDate}. Those nights are off sale.`);
      setForm({ ...form, note: "" });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not block that room.");
    } finally {
      setBusy(false);
    }
  };

  const release = async (row: Block) => {
    if (!window.confirm(`Release room ${row.roomNumber} for ${row.startDate} → ${row.endDate}?`)) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/room-blocks?id=${encodeURIComponent(row.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not release those dates.");
      setNotice(`Room ${row.roomNumber} is sellable again for those nights.`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not release those dates.");
    } finally {
      setBusy(false);
    }
  };

  const assign = async (booking: Unassigned, roomId: string) => {
    if (!roomId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: booking.id, roomId }),
      });
      const data = (await response.json()) as { roomNumber?: string; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not assign that room.");
      setNotice(`${booking.guestName} (${booking.reference}) is now in room ${data.roomNumber}. Those nights show blue in the grid.`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not assign that room.");
    } finally {
      setBusy(false);
    }
  };

  const stayFor = (roomId: string, night: string) =>
    stays.find((stay) => stay.assignedRoomId === roomId && stay.checkIn <= night && stay.checkOut > night);
  const blockFor = (roomNumber: string, night: string) =>
    blocks.find((row) => row.roomNumber === roomNumber && row.startDate <= night && row.endDate > night);

  const cellTone = (room: GridRoom, night: string) => {
    const hit = blockFor(room.roomNumber, night);
    if (hit) return { background: "#f6c9c9", title: `Blocked: ${hit.reason.replace(/_/g, " ")}` };
    const stay = stayFor(room.id, night);
    if (stay) return { background: "#c9dcf6", title: `${stay.guestName} (${stay.reference})` };
    if (night === today && (room.state === "dirty" || room.state === "out_of_order")) {
      return { background: room.state === "out_of_order" ? "#f6c9c9" : "#f7e6b8", title: `Today: ${room.state.replace(/_/g, " ")}` };
    }
    return { background: "#d7efd9", title: "Free" };
  };

  const selectNight = (room: GridRoom, night: string) => {
    setForm((current) => ({
      ...current,
      roomNumber: room.roomNumber,
      startDate: night,
      endDate: nextCalendarDay(night),
    }));
  };

  return (
    <AdminPageFrame managementSubsection={view}>
    <div className="sunrise-app-root">
      <main className="manager-tool-page" style={{ maxWidth: 1100, margin: "0 auto", padding: "32px 16px 96px" }}>
        <div className="calendar-page-heading">
          <div>
            <Link href="/admin" className="calendar-back-link"><ArrowLeft size={14} /> Manager dashboard</Link>
            <span className="eyebrow"><span className="eyebrow-line" /> ROOM OPERATIONS</span>
            <h1 className="hero-headline" style={{ marginTop: 8 }}>{view === "unassigned" ? "Unassigned stays" : view === "room-blocks" ? "Room blocks" : "Room availability"}</h1>
            <p className="hero-description">{view === "unassigned" ? "Assign each confirmed stay to a physical room that is available for its dates." : view === "room-blocks" ? "Take rooms off sale for maintenance or operational holds, and release them when ready." : "Review thirty nights across physical rooms, spot open inventory and resolve room assignments."}</p>
          </div>
          <div className="calendar-date-summary"><Calendar size={16} /><span>Today</span><strong>{today || "Loading…"}</strong></div>
        </div>

        {view !== "unassigned" ? <form onSubmit={block} className="form-fields-group calendar-block-form" style={{ marginTop: 20 }}>
          <div className="calendar-form-heading"><div><span className="user-section-kicker">INVENTORY CONTROL</span><h2>Block room nights</h2><p>Blocked dates are removed from public availability.</p></div></div>
          <div className="form-grid-2">
            <label className="form-input-label"><span>Room</span>
              <select value={form.roomNumber} onChange={(e) => setForm({ ...form, roomNumber: e.target.value })} required>
                <option value="">Choose a room…</option>
                {rooms.map((room) => <option key={room.id} value={room.roomNumber}>{room.roomNumber} — {room.roomType}</option>)}
              </select>
            </label>
            <label className="form-input-label"><span>Reason</span>
              <select value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}>
                {REASONS.map((reason) => <option key={reason} value={reason}>{reason.replace(/_/g, " ")}</option>)}
              </select>
            </label>
          </div>
          <div className="form-grid-2">
            <label className="form-input-label"><span>First night blocked</span><input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></label>
            <label className="form-input-label"><span>Sellable again from</span><input type="date" required value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></label>
          </div>
          <label className="form-input-label"><span>Note</span><input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="e.g. plumber booked for the 3rd" /></label>
          {form.roomNumber && form.startDate && form.endDate ? <div className="calendar-selection-summary"><Calendar size={15} /><span><strong>Room {form.roomNumber}</strong> · {form.startDate} to {form.endDate}</span><small>{nightsInRange(form.startDate, form.endDate)} night(s)</small></div> : null}
          <button type="submit" className="admin-btn admin-btn-primary" disabled={busy}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Calendar size={14} />} Block those nights
          </button>
        </form> : null}

        {error ? <div className="booking-error-banner" style={{ marginTop: 16 }}><Shield size={14} /><span>{error}</span></div> : null}
        {notice ? <div className="booking-error-banner" style={{ marginTop: 16, borderColor: "var(--sage)" }}><span>{notice}</span></div> : null}

        {view === "availability" ? <>
        <div className="section-toolbar calendar-grid-toolbar" style={{ marginTop: 24 }}>
          <div className="toolbar-info"><h2>Room × night</h2><p>Stay dates are shown per physical room; unassigned bookings are listed below.</p></div>
          <button className="admin-btn" type="button" disabled={busy} onClick={() => void load()}><RefreshCw size={14} /> Refresh</button>
        </div>
        <div className="calendar-legend" aria-label="Calendar legend">
          <span><i className="calendar-swatch calendar-swatch-free" /> Free</span>
          <span><i className="calendar-swatch calendar-swatch-stay" /> Assigned stay</span>
          <span><i className="calendar-swatch calendar-swatch-block" /> Blocked</span>
          <span><i className="calendar-swatch calendar-swatch-attention" /> Room needs attention</span>
          <span><i className="calendar-swatch calendar-swatch-today" /> Today</span>
        </div>
        <div className="calendar-grid-scroll" role="region" aria-label="Room availability by night. Scroll horizontally to see all dates." tabIndex={0} aria-busy={loading}>
          {loading ? <div className="calendar-grid-loading"><Loader2 size={18} className="animate-spin" /> Loading room calendar…</div> : rooms.length === 0 ? <div className="calendar-grid-loading">No physical rooms are available to display.</div> : <table className="calendar-grid-table">
            <thead>
              <tr>
                <th className="calendar-room-heading" scope="col">Room</th>
                {days.map((day) => (
                  <th key={day} className={day === today ? "calendar-today-heading" : ""} scope="col" aria-label={day}>
                    <small>{new Date(`${day}T12:00:00`).toLocaleDateString("en", { weekday: "short" })}</small><strong>{day.slice(8)}</strong><small>{day.slice(5, 7)}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rooms.map((room) => (
                <tr key={room.id}>
                  <th className="calendar-room-heading calendar-room-row-heading" scope="row"><strong>{room.roomNumber}</strong><small>{room.roomType}</small></th>
                  {days.map((day) => {
                    const tone = cellTone(room, day);
                    return (
                      <td
                        key={day}
                        className={`calendar-cell ${day === today ? "is-today" : ""} ${form.roomNumber === room.roomNumber && form.startDate === day ? "is-selected" : ""}`}
                        role="button"
                        tabIndex={0}
                        aria-pressed={form.roomNumber === room.roomNumber && form.startDate === day}
                        aria-label={`${room.roomNumber}, ${day}: ${tone.title}. Select to block this night.`}
                        title={`${room.roomNumber} · ${day} · ${tone.title}`}
                        onClick={() => selectNight(room, day)}
                        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectNight(room, day); } }}
                        style={{ background: tone.background }}
                      />
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>}
        </div>
        </> : null}


        {view !== "room-blocks" && (unassigned.length > 0 || view === "unassigned") ? (
          <div style={{ marginTop: 16 }}>
            <div className="toolbar-info" style={{ fontSize: 13 }}>
              <strong>{unassigned.length} booking(s) with no room chosen yet</strong> — they hold a room <em>type</em>, not a room, so they sit in no row
              of the grid and housekeeping cannot see them. Assign one here and its nights turn blue.
            </div>
            <div className="invoice-list" style={{ marginTop: 8 }}>
              {unassigned.map((row) => (
                <div className="invoice-row" key={row.id}>
                  <div><strong>{row.guestName}</strong><small>{row.reference} · {row.roomType} · {row.checkIn} → {row.checkOut}</small></div>
                  <div className="invoice-actions">
                    {row.roomOptions.length > 0 ? (
                      <select defaultValue="" disabled={busy} onChange={(event) => void assign(row, event.target.value)} aria-label={`Assign a room to ${row.guestName}`}>
                        <option value="">Choose a room…</option>
                        {row.roomOptions.map((roomId) => {
                          const room = rooms.find((candidate) => candidate.id === roomId);
                          return <option key={roomId} value={roomId}>{room?.roomNumber ?? roomId}{room?.state === "occupied" ? " (occupied until they leave)" : ""}</option>;
                        })}
                      </select>
                    ) : (
                      <small>No room of that type is free for those nights.</small>
                    )}
                  </div>
                </div>
              ))}
              {unassigned.length === 0 ? <p className="empty-state">No confirmed stays need a room assignment.</p> : null}
            </div>
          </div>
        ) : null}

        {view !== "unassigned" ? <>
        <div className="section-toolbar" style={{ marginTop: 28 }}>
          <div className="toolbar-info"><h2>Blocks holding rooms back</h2><p>Nothing here means every room is on sale for every night.</p></div>
        </div>
        <div className="invoice-list">
          {blocks.map((row) => (
            <div className="invoice-row" key={row.id}>
              <div><strong>Room {row.roomNumber}</strong><small>{row.startDate} → {row.endDate} · {row.reason.replace(/_/g, " ")}{row.note ? ` · ${row.note}` : ""}</small></div>
              <div>
                <button className="btn-action btn-danger-text" type="button" disabled={busy} onClick={() => void release(row)}><Trash2 size={14} /> Release</button>
              </div>
            </div>
          ))}
          {blocks.length === 0 ? <p className="empty-state">No blocks — every room is sellable.</p> : null}
        </div>
        </> : null}
      </main>
    </div>
    </AdminPageFrame>
  );
}

