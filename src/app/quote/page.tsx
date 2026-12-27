"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Building2, CalendarDays, Loader2, Plus, Send, Trash2 } from "lucide-react";
import SiteNav from "@/components/site-nav";

type QuoteRoom = { roomTypeId: string; roomType: string; quantity: number; guestsPerRoom: number };
type RoomOption = { id: string; name: string; rate: number; sleeps: number; availableCount: number };
type QuoteResult = {
  quoteNumber: string;
  totalAmount: number;
  subtotal: number;
  taxAmount: number;
  availabilityNote: string;
  validUntil: string;
  roomLinesJson: string;
};

const money = (amount: number) => `MWK ${Math.round(amount).toLocaleString("en-US")}`;

function malawiDay(daysFromNow: number) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Blantyre",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const today = `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
  const date = new Date(`${today}T12:00:00+02:00`);
  date.setUTCDate(date.getUTCDate() + daysFromNow);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Blantyre", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export default function GroupQuotePage() {
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [roomLines, setRoomLines] = useState<QuoteRoom[]>([]);
  const [checkIn, setCheckIn] = useState(() => malawiDay(7));
  const [checkOut, setCheckOut] = useState(() => malawiDay(9));
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<QuoteResult | null>(null);

  useEffect(() => {
    let active = true;
    void fetch(`/api/availability?checkIn=${malawiDay(7)}&checkOut=${malawiDay(8)}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load room options.");
        if (active) setRooms((data.rooms ?? []).map((room: RoomOption) => ({
          id: room.id,
          name: room.name,
          rate: room.rate,
          sleeps: room.sleeps,
          availableCount: room.availableCount,
        })));
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load room options.");
      })
      .finally(() => { if (active) setLoadingRooms(false); });
    return () => { active = false; };
  }, []);

  const selectedRooms = useMemo(() => roomLines.reduce((total, line) => total + line.quantity, 0), [roomLines]);

  const addRoomLine = () => {
    const room = rooms.find((option) => !roomLines.some((line) => line.roomTypeId === option.id));
    if (!room) {
      setError(rooms.length ? "Each room type can be added once. Update its room count or remove a line." : "Room options are not available yet.");
      return;
    }
    setError("");
    setRoomLines((lines) => [...lines, { roomTypeId: room.id, roomType: room.name, quantity: 1, guestsPerRoom: 1 }]);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setSuccess(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyName, contactName, contactEmail, contactPhone, checkIn, checkOut, rooms: roomLines, notes }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not submit the quote request.");
      setSuccess(data.quote as QuoteResult);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not submit the quote request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <SiteNav />
      <main className="quote-page">
        <section className="quote-hero">
          <span className="quote-eyebrow"><Building2 size={15} /> GROUP &amp; COMPANY STAYS</span>
          <h1>Plan your team&apos;s stay.</h1>
          <p>Tell us who is travelling and when. We&apos;ll prepare a room-by-room estimate for your company or group.</p>
          <div className="quote-promise"><CalendarDays size={17} /><span>Estimate only — this request does not reserve rooms or require payment.</span></div>
        </section>

        <div className="quote-layout">
          <form className="quote-form" onSubmit={submit}>
            <fieldset className="quote-fields" disabled={Boolean(success)}>
            <section className="quote-form-section">
              <h2>1. Contact details</h2>
              <div className="quote-grid">
                <label>Company or organisation <span>Optional</span><input maxLength={180} value={companyName} onChange={(event) => setCompanyName(event.target.value)} placeholder="Company name" /></label>
                <label>Contact person<input required maxLength={160} value={contactName} onChange={(event) => setContactName(event.target.value)} placeholder="Full name" /></label>
                <label>Email address <span>Provide email or phone</span><input type="email" maxLength={180} value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} placeholder="name@company.com" /></label>
                <label>Phone number<input type="tel" maxLength={40} value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} placeholder="+265 ..." /></label>
              </div>
            </section>

            <section className="quote-form-section">
              <h2>2. Dates and rooms</h2>
              <div className="quote-grid quote-dates">
                <label>Arrival<input required type="date" min={malawiDay(0)} value={checkIn} onChange={(event) => setCheckIn(event.target.value)} /></label>
                <label>Departure<input required type="date" min={checkIn} value={checkOut} onChange={(event) => setCheckOut(event.target.value)} /></label>
              </div>
              {roomLines.map((line, index) => (
                <div className="quote-room-line" key={line.roomTypeId}>
                  <label>Room type
                    <select value={line.roomTypeId} onChange={(event) => {
                      const room = rooms.find((option) => option.id === event.target.value);
                      setRoomLines((lines) => lines.map((item, itemIndex) => itemIndex === index
                        ? { ...item, roomTypeId: event.target.value, roomType: room?.name ?? "" }
                        : item));
                    }}>
                      {rooms.filter((room) => room.id === line.roomTypeId || !roomLines.some((item) => item.roomTypeId === room.id)).map((room) => <option key={room.id} value={room.id}>{room.name} · {room.sleeps}</option>)}
                    </select>
                  </label>
                  <label>Rooms<input type="number" min="1" max="40" value={line.quantity} onChange={(event) => setRoomLines((lines) => lines.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: Number(event.target.value) } : item))} /></label>
                  <label>Guests per room<input type="number" min="1" max="20" value={line.guestsPerRoom} onChange={(event) => setRoomLines((lines) => lines.map((item, itemIndex) => itemIndex === index ? { ...item, guestsPerRoom: Number(event.target.value) } : item))} /></label>
                  <button className="quote-remove" type="button" onClick={() => setRoomLines((lines) => lines.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove ${line.roomType}`}><Trash2 size={16} /></button>
                </div>
              ))}
              <button className="quote-add" type="button" disabled={loadingRooms || rooms.length === 0 || roomLines.length >= rooms.length} onClick={addRoomLine}>
                {loadingRooms ? <Loader2 size={16} className="quote-spin" /> : <Plus size={16} />} Add room type
              </button>
              {rooms.length > 0 && <small className="quote-availability-note">Room options are indicative. Current availability may change before a manager confirms.</small>}
            </section>

            <section className="quote-form-section">
              <h2>3. Anything else?</h2>
              <label>Special requirements <span>Optional</span><textarea maxLength={2000} rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Meeting space, arrival times, accessibility needs, or other requests" /></label>
            </section>
            </fieldset>

            {error && <p className="quote-error" role="alert">{error}</p>}
            <button className="quote-submit" type="submit" disabled={submitting || loadingRooms || roomLines.length === 0 || Boolean(success)}>
              {success ? "Request received" : submitting ? <><Loader2 size={17} className="quote-spin" /> Preparing estimate…</> : <>Request group estimate <ArrowRight size={17} /></>}
            </button>
          </form>

          <aside className="quote-aside">
            {success ? (
              <div className="quote-result" role="status">
                <span className="quote-result-check">✓</span>
                <span className="quote-eyebrow">REQUEST RECEIVED</span>
                <h2>Your estimate is ready.</h2>
                <p className="quote-reference">{success.quoteNumber}</p>
                <dl>
                  <div><dt>Estimated stay total</dt><dd>{money(success.totalAmount)}</dd></div>
                  <div><dt>Before tax</dt><dd>{money(success.subtotal)}</dd></div>
                  <div><dt>VAT included / calculated</dt><dd>{money(success.taxAmount)}</dd></div>
                  <div><dt>Rooms requested</dt><dd>{selectedRooms}</dd></div>
                </dl>
                <p className="quote-caveat">{success.availabilityNote}</p>
                <p className="quote-validity">Your estimate is valid until {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Africa/Blantyre" }).format(new Date(success.validUntil))}.</p>
                <button type="button" className="quote-reset" onClick={() => { setSuccess(null); setCompanyName(""); setContactName(""); setContactEmail(""); setContactPhone(""); setNotes(""); setRoomLines([]); }}>Start another inquiry</button>
              </div>
            ) : (
              <div className="quote-aside-card">
                <span className="quote-eyebrow">WHAT HAPPENS NEXT</span>
                <h2>A clear estimate, then a human confirmation.</h2>
                <ol>
                  <li><span>1</span><div><strong>We calculate the stay</strong><p>Room rates are estimated using the motel&apos;s current pricing rules.</p></div></li>
                  <li><span>2</span><div><strong>A manager reviews availability</strong><p>No rooms are held while an inquiry is being reviewed.</p></div></li>
                  <li><span>3</span><div><strong>We contact your group</strong><p>We&apos;ll follow up using the contact details you provide.</p></div></li>
                </ol>
                <Link href="/stay" className="quote-contact">Explore rooms <ArrowRight size={15} /></Link>
              </div>
            )}
          </aside>
        </div>
      </main>
      <style jsx>{`
        .quote-page { min-height: 80vh; padding: 64px max(20px, calc((100vw - 1120px) / 2)) 90px; background: #f8f6f2; color: #25211e; }
        .quote-hero { max-width: 800px; margin: 0 auto 38px; text-align: center; }
        .quote-eyebrow { display: inline-flex; align-items: center; gap: 8px; color: #9a5b21; font-size: 11px; font-weight: 800; letter-spacing: .14em; }
        .quote-hero h1 { margin: 12px 0; font: 600 clamp(36px, 6vw, 58px)/1.05 Georgia, serif; letter-spacing: -.04em; }
        .quote-hero > p { max-width: 580px; margin: 0 auto; color: #6f6861; font-size: 16px; line-height: 1.7; }
        .quote-promise { display: inline-flex; align-items: center; gap: 9px; margin-top: 22px; padding: 10px 14px; border: 1px solid #e5ded4; border-radius: 99px; background: #fff; color: #5d554e; font-size: 13px; }
        .quote-layout { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(280px, .85fr); gap: 24px; max-width: 1120px; margin: 0 auto; align-items: start; }
        .quote-form, .quote-aside-card, .quote-result { border: 1px solid #e9e3dc; border-radius: 20px; background: #fff; box-shadow: 0 14px 45px #3327190d; }
        .quote-form { padding: clamp(20px, 4vw, 34px); }
        .quote-fields { min-width: 0; margin: 0; padding: 0; border: 0; }
        .quote-form-section + .quote-form-section { margin-top: 28px; padding-top: 25px; border-top: 1px solid #eee9e3; }
        .quote-form-section h2 { margin: 0 0 16px; font: 600 21px Georgia, serif; }
        .quote-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 15px; }
        .quote-form label { display: grid; gap: 7px; color: #39332e; font-size: 13px; font-weight: 700; }
        .quote-form label span { color: #8b8278; font-size: 11px; font-weight: 500; }
        .quote-form input, .quote-form select, .quote-form textarea { box-sizing: border-box; width: 100%; min-height: 45px; padding: 11px 12px; border: 1px solid #ded7ce; border-radius: 10px; background: #fff; color: #27221d; font: inherit; font-weight: 400; }
        .quote-form textarea { resize: vertical; }
        .quote-room-line { display: grid; grid-template-columns: minmax(130px, 1.5fr) minmax(75px, .55fr) minmax(105px, .8fr) 34px; gap: 10px; align-items: end; margin-top: 14px; }
        .quote-remove { display: grid; place-items: center; width: 34px; height: 44px; border: 1px solid #eadbd7; border-radius: 9px; background: #fff; color: #8d493a; cursor: pointer; }
        .quote-add, .quote-reset { display: inline-flex; align-items: center; gap: 7px; margin-top: 15px; border: 0; background: transparent; color: #96591e; font: inherit; font-size: 13px; font-weight: 750; cursor: pointer; }
        .quote-add:disabled { color: #9c948b; cursor: not-allowed; }
        .quote-availability-note { display: block; margin-top: 8px; color: #827970; line-height: 1.5; }
        .quote-submit { display: flex; justify-content: center; align-items: center; gap: 10px; width: 100%; min-height: 52px; margin-top: 24px; border: 0; border-radius: 11px; background: #a15f24; color: white; font: inherit; font-weight: 750; cursor: pointer; }
        .quote-submit:disabled { opacity: .6; cursor: not-allowed; }
        .quote-error { padding: 12px; border: 1px solid #edc9c0; border-radius: 10px; background: #fff6f4; color: #8c2d20; font-size: 13px; line-height: 1.5; }
        .quote-aside { position: sticky; top: 110px; }
        .quote-aside-card, .quote-result { padding: 26px; }
        .quote-aside-card h2, .quote-result h2 { margin: 11px 0 21px; font: 600 25px/1.2 Georgia, serif; }
        .quote-aside-card ol { display: grid; gap: 18px; margin: 0; padding: 0; list-style: none; }
        .quote-aside-card li { display: flex; gap: 12px; align-items: flex-start; }
        .quote-aside-card li > span { display: grid; place-items: center; flex: 0 0 26px; height: 26px; border-radius: 50%; background: #f8eee2; color: #97591f; font-weight: 800; }
        .quote-aside-card strong { font-size: 13px; }
        .quote-aside-card li p { margin: 5px 0 0; color: #766e65; font-size: 12px; line-height: 1.55; }
        .quote-contact { display: inline-flex; align-items: center; gap: 7px; margin-top: 25px; color: #97591f; font-size: 13px; font-weight: 750; text-decoration: none; }
        .quote-result-check { display: grid; place-items: center; width: 36px; height: 36px; margin-bottom: 14px; border-radius: 50%; background: #e9f5ec; color: #287544; font-size: 22px; font-weight: 800; }
        .quote-reference { margin: -10px 0 17px; color: #8a8178; font-size: 12px; font-weight: 700; letter-spacing: .08em; }
        .quote-result dl { display: grid; gap: 11px; margin: 0; }
        .quote-result dl div { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; }
        .quote-result dt { color: #726a61; }
        .quote-result dd { margin: 0; color: #29231e; font-weight: 750; text-align: right; }
        .quote-result dl div:first-child { padding-bottom: 12px; border-bottom: 1px solid #eee9e3; }
        .quote-result dl div:first-child dd { color: #96591e; font-size: 17px; }
        .quote-caveat { margin: 18px 0 0; padding: 12px; border-radius: 10px; background: #fbf5ec; color: #645747; font-size: 12px; line-height: 1.55; }
        .quote-validity { color: #766e65; font-size: 12px; }
        .quote-reset { padding: 0; }
        .quote-spin { animation: quote-spin 1s linear infinite; }
        @keyframes quote-spin { to { transform: rotate(360deg); } }
        @media (max-width: 800px) { .quote-layout { grid-template-columns: 1fr; } .quote-aside { position: static; } }
        @media (max-width: 560px) { .quote-page { padding: 42px 14px 60px; } .quote-grid { grid-template-columns: 1fr; } .quote-room-line { grid-template-columns: 1fr 1fr; } .quote-room-line label:first-child { grid-column: 1 / -1; } .quote-remove { justify-self: end; } .quote-promise { align-items: flex-start; border-radius: 12px; text-align: left; line-height: 1.45; } }
      `}</style>
    </>
  );
}
