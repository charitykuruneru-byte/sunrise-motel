"use client";

import { FormEvent, useEffect, useState } from "react";
import { CheckCircle2, Loader2, Mail, MessageCircle, Phone, Send } from "lucide-react";
import SiteNav, { WHATSAPP_DEFAULT } from "@/components/site-nav";
import { DEFAULT_SITE_CONTENT } from "@/lib/site-content-defaults";

type ContactForm = {
  name: string;
  email: string;
  phone: string;
  enquiryType: "personal" | "company";
  companyName: string;
  message: string;
  website: string;
};

export default function ContactPage() {
  const [copy, setCopy] = useState(DEFAULT_SITE_CONTENT);
  const [form, setForm] = useState<ContactForm>({
    name: "",
    email: "",
    phone: "",
    enquiryType: "personal",
    companyName: "",
    message: "",
    website: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");

  useEffect(() => {
    let active = true;
    void fetch("/api/site-content", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load contact page copy.");
        const data = await response.json();
        if (active && data.content) setCopy((current) => ({ ...current, ...data.content }));
      })
      .catch((loadError) => console.error("Could not load contact page copy:", loadError));
    return () => { active = false; };
  }, []);

  const update = (key: keyof ContactForm, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError("");
    setReference("");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setReference("");
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (!response.ok) {
        setReference(typeof data.reference === "string" ? data.reference : "");
        throw new Error(data.error || "We couldn't send your message.");
      }
      setReference(data.reference);
      setForm((current) => ({ ...current, message: "", website: "" }));
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "We couldn't send your message. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <SiteNav active="Contact" />
      <main className="contact-page">
        <section className="contact-hero">
          <span className="contact-eyebrow">SUNRISE MOTEL · AREA 5, LILONGWE</span>
          <h1>{copy.contactTitle}</h1>
          <p>{copy.contactIntro}</p>
        </section>
        <div className="contact-layout">
          <section className="contact-card contact-options" aria-labelledby="contact-options-heading">
            <span className="contact-eyebrow">HERE TO HELP</span>
            <h2 id="contact-options-heading">Choose how to reach us</h2>
            <a className="contact-method" href="tel:+265998688332">
              <span><Phone size={19} /></span>
              <span><strong>Call the front desk</strong><small>+265 998 688 332</small></span>
            </a>
            <a className="contact-method" href={WHATSAPP_DEFAULT} target="_blank" rel="noreferrer">
              <span><MessageCircle size={19} /></span>
              <span><strong>Chat on WhatsApp</strong><small>Send a message to our team</small></span>
            </a>
            <div className="contact-note">
              <Mail size={17} />
              <p>Prefer email? Send us a message here. It goes to the motel team, and they can reply directly to the email address you provide.</p>
            </div>
            <p className="contact-location">Mzimba Road, behind Bwasila Secondary School, Area 5, Lilongwe</p>
          </section>

          <section className="contact-card contact-form-card" aria-labelledby="contact-form-heading">
            <span className="contact-eyebrow">SEND A MESSAGE</span>
            <h2 id="contact-form-heading">What can we help with?</h2>
            <form onSubmit={submit}>
              <fieldset disabled={submitting} className="contact-form-fields">
                <legend className="contact-visually-hidden">Your enquiry type</legend>
                <div className="contact-type-options">
                  <label><input type="radio" name="enquiryType" checked={form.enquiryType === "personal"} onChange={() => update("enquiryType", "personal")} /> Personal enquiry</label>
                  <label><input type="radio" name="enquiryType" checked={form.enquiryType === "company"} onChange={() => update("enquiryType", "company")} /> Company enquiry</label>
                </div>
                <label>Name <span aria-hidden="true">*</span><input required minLength={2} maxLength={120} autoComplete="name" value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="Your name" /></label>
                {form.enquiryType === "company" && <label>Company or organisation <span aria-hidden="true">*</span><input required minLength={2} maxLength={180} autoComplete="organization" value={form.companyName} onChange={(event) => update("companyName", event.target.value)} placeholder="Company name" /></label>}
                <div className="contact-form-grid">
                  <label>Email address <span aria-hidden="true">*</span><input required type="email" maxLength={180} autoComplete="email" value={form.email} onChange={(event) => update("email", event.target.value)} placeholder="you@example.com" /></label>
                  <label>Phone number <small>Optional</small><input type="tel" maxLength={40} autoComplete="tel" value={form.phone} onChange={(event) => update("phone", event.target.value)} placeholder="+265 ..." /></label>
                </div>
                <label>Your message <span aria-hidden="true">*</span><textarea required minLength={15} maxLength={4000} rows={6} value={form.message} onChange={(event) => update("message", event.target.value)} placeholder="Tell us what you need, and how we can help." /></label>
                <label className="contact-honeypot" aria-hidden="true" tabIndex={-1}>Leave this field empty<input autoComplete="off" tabIndex={-1} value={form.website} onChange={(event) => update("website", event.target.value)} /></label>
              </fieldset>
              {error && <p className="contact-feedback is-error" role="alert">{error}{reference ? ` Reference: ${reference}.` : ""}</p>}
              {!error && reference && <p className="contact-feedback is-success" role="status"><CheckCircle2 size={17} /> Your message was sent to our team. Reference: {reference}.</p>}
              <button type="submit" className="contact-submit" disabled={submitting}>
                {submitting ? <><Loader2 size={17} className="contact-spin" /> Sending…</> : <><Send size={16} /> Send your message</>}
              </button>
            </form>
          </section>
        </div>
      </main>
      <style jsx>{`
        .contact-page { min-height: 75vh; padding: 64px max(20px, calc((100vw - 1120px) / 2)) 90px; background: #f8f6f2; color: #25211e; }
        .contact-hero { max-width: 760px; margin: 0 auto 34px; text-align: center; }
        .contact-eyebrow { color: #9a5c23; font-size: 10px; font-weight: 800; letter-spacing: .14em; }
        .contact-hero h1 { margin: 12px 0 11px; font: 500 clamp(34px, 5vw, 52px)/1.08 Georgia, serif; }
        .contact-hero p { margin: 0; color: #6c635a; font-size: 15px; line-height: 1.65; }
        .contact-layout { display: grid; grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); gap: 20px; align-items: start; }
        .contact-card { padding: clamp(20px, 3vw, 32px); border: 1px solid #e8e1d8; border-radius: 17px; background: #fff; box-shadow: 0 12px 30px rgba(48, 37, 25, .05); }
        .contact-card h2 { margin: 8px 0 20px; font: 500 25px/1.2 Georgia, serif; }
        .contact-method { display: flex; align-items: center; gap: 13px; padding: 15px 0; border-top: 1px solid #eee9e3; color: #25211e; text-decoration: none; }
        .contact-method > span:first-child { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 12px; background: #f8eee2; color: #95581f; }
        .contact-method strong, .contact-method small { display: block; }
        .contact-method strong { font-size: 14px; }
        .contact-method small { margin-top: 4px; color: #756c64; font-size: 12px; }
        .contact-method:hover strong { color: #95581f; }
        .contact-note { display: flex; gap: 10px; margin-top: 15px; padding: 14px; border-radius: 11px; background: #f6f5f2; color: #5f574f; }
        .contact-note svg { flex: 0 0 auto; margin-top: 2px; color: #95581f; }
        .contact-note p, .contact-location { margin: 0; font-size: 12px; line-height: 1.6; }
        .contact-location { margin-top: 18px; color: #756c64; }
        .contact-form-fields { display: grid; gap: 15px; min-width: 0; border: 0; padding: 0; }
        .contact-type-options { display: flex; flex-wrap: wrap; gap: 9px; }
        .contact-type-options label { display: inline-flex; align-items: center; gap: 8px; padding: 10px 12px; border: 1px solid #e8e1d8; border-radius: 9px; color: #51483f; font-size: 12px; cursor: pointer; }
        .contact-type-options input { accent-color: #95581f; }
        .contact-form-fields > label { display: grid; gap: 7px; color: #51483f; font-size: 12px; font-weight: 700; }
        .contact-form-fields > label span { color: #9a5c23; }
        .contact-form-fields > label small { color: #756c64; font-size: 11px; font-weight: 500; }
        .contact-form-fields input:not([type="radio"]), .contact-form-fields textarea { width: 100%; padding: 11px 12px; border: 1px solid #ddd6ce; border-radius: 9px; outline: none; background: #fff; color: #25211e; font: inherit; font-size: 13px; }
        .contact-form-fields input:focus, .contact-form-fields textarea:focus { border-color: #a56a35; box-shadow: 0 0 0 3px rgba(165, 106, 53, .12); }
        .contact-form-fields textarea { resize: vertical; line-height: 1.55; }
        .contact-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .contact-honeypot { position: absolute !important; left: -10000px !important; width: 1px !important; height: 1px !important; overflow: hidden !important; }
        .contact-visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
        .contact-feedback { display: flex; align-items: flex-start; gap: 8px; margin: 15px 0 0; padding: 11px 12px; border-radius: 9px; font-size: 12px; line-height: 1.5; }
        .contact-feedback.is-success { background: #eef7ef; color: #286840; }
        .contact-feedback.is-error { background: #fcf1ee; color: #8c3d2c; }
        .contact-submit { display: inline-flex; align-items: center; justify-content: center; gap: 9px; width: 100%; min-height: 48px; margin-top: 17px; border: 0; border-radius: 10px; background: #9a5c23; color: #fff; font: inherit; font-size: 13px; font-weight: 750; cursor: pointer; }
        .contact-submit:disabled { opacity: .65; cursor: wait; }
        .contact-spin { animation: contact-spin 1s linear infinite; }
        @keyframes contact-spin { to { transform: rotate(360deg); } }
        @media (max-width: 760px) { .contact-layout { grid-template-columns: 1fr; } }
        @media (max-width: 520px) { .contact-page { padding: 42px 14px 70px; } .contact-form-grid { grid-template-columns: 1fr; } .contact-type-options label { flex: 1 1 135px; } }
      `}</style>
    </>
  );
}
