"use client";

import { FormEvent, useEffect, useState } from "react";
import { CheckCircle2, Loader2, RotateCcw, Save } from "lucide-react";
import { DEFAULT_SITE_CONTENT, SITE_CONTENT_FIELDS, type SiteContent } from "@/lib/site-content-defaults";

export function SiteContentEditor() {
  const [content, setContent] = useState<SiteContent>(DEFAULT_SITE_CONTENT);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch("/api/admin/site-content", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load website content.");
        if (active) {
          setContent({ ...DEFAULT_SITE_CONTENT, ...data.content });
          setLoaded(true);
        }
      })
      .catch((loadError) => {
        console.error("Could not load website content editor:", loadError);
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load website content.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const persist = async (next: SiteContent) => {
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch("/api/admin/site-content", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: next }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save website content.");
      setContent({ ...DEFAULT_SITE_CONTENT, ...data.content });
      setSaved(true);
    } catch (saveError) {
      console.error("Could not save website content:", saveError);
      setError(saveError instanceof Error ? saveError.message : "Could not save website content.");
    } finally {
      setSaving(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void persist(content);
  };

  const reset = () => {
    const defaults = { ...DEFAULT_SITE_CONTENT };
    setContent(defaults);
    void persist(defaults);
  };

  const navigationFields = SITE_CONTENT_FIELDS.filter((field) => field.field.startsWith("nav"));
  const galleryFields = SITE_CONTENT_FIELDS.filter((field) => field.field.startsWith("gallery"));
  const contactFields = SITE_CONTENT_FIELDS.filter((field) => field.field.startsWith("contact"));

  const renderField = (field: (typeof SITE_CONTENT_FIELDS)[number]) => {
    const multiline = field.field.endsWith("Intro");
    return (
      <label className={multiline ? "site-copy-field site-copy-field-wide" : "site-copy-field"} key={field.field}>
        <span>{field.label}</span>
        {multiline ? (
          <textarea
            maxLength={field.maxLength}
            rows={3}
            value={content[field.field]}
            onChange={(event) => {
              setContent((current) => ({ ...current, [field.field]: event.target.value }));
              setError("");
              setSaved(false);
            }}
            placeholder="Leave blank to remove this supporting text."
          />
        ) : (
          <input
            required={field.required}
            maxLength={field.maxLength}
            value={content[field.field]}
            onChange={(event) => {
              setContent((current) => ({ ...current, [field.field]: event.target.value }));
              setError("");
              setSaved(false);
            }}
          />
        )}
        <small>{field.required ? "Required" : "Optional — clear this field to remove the paragraph."} · Up to {field.maxLength} characters</small>
      </label>
    );
  };

  return (
    <section className="admin-content-section site-content-editor">
      <div className="section-toolbar">
        <div className="toolbar-info">
          <h2>Website content</h2>
          <p>Update the public navigation, gallery introduction and contact page without changing code.</p>
        </div>
      </div>
      {error && <div className="booking-error-banner" role="alert">{error}</div>}
      {loading ? (
        <div className="empty-state" role="status"><Loader2 size={20} className="spin" /> Loading website content…</div>
      ) : !loaded ? (
        <div className="empty-state" role="alert">Website content could not be loaded. Refresh before making changes.</div>
      ) : (
        <form className="site-copy-form" onSubmit={submit}>
          <fieldset className="site-copy-fieldset" disabled={saving}>
            <legend>Public navigation</legend>
            <p className="site-copy-section-description">Short labels shown in the website menu.</p>
            <div className="site-copy-grid">{navigationFields.map(renderField)}</div>
          </fieldset>
          <fieldset className="site-copy-fieldset" disabled={saving}>
            <legend>Explore the motel</legend>
            <p className="site-copy-section-description">The heading and introduction displayed above your public photo gallery.</p>
            <div className="site-copy-grid">{galleryFields.map(renderField)}</div>
            <p className="site-copy-help">Photo titles, stories and ordering are managed separately under Pictures.</p>
          </fieldset>
          <fieldset className="site-copy-fieldset" disabled={saving}>
            <legend>Contact page</legend>
            <p className="site-copy-section-description">The heading and welcome message guests see when they contact the motel.</p>
            <div className="site-copy-grid">{contactFields.map(renderField)}</div>
          </fieldset>
          <div className="site-copy-actions">
            {saved && <span className="site-copy-saved" role="status"><CheckCircle2 size={16} /> Saved and visible on the public site.</span>}
            <button type="button" className="admin-btn admin-btn-secondary" onClick={reset} disabled={saving}><RotateCcw size={14} /> Restore default wording</button>
            <button type="submit" className="admin-btn admin-btn-primary" disabled={saving}>
              {saving ? <><Loader2 size={14} className="spin" /> Saving…</> : <><Save size={14} /> Save changes</>}
            </button>
          </div>
        </form>
      )}
      <style jsx global>{`
        .site-content-editor .site-copy-form { display: grid; gap: 16px; }
        .site-content-editor .site-copy-fieldset { display: grid; gap: 12px; min-width: 0; margin: 0; padding: 18px; border: 1px solid var(--line); border-radius: 14px; background: #fff; }
        .site-content-editor .site-copy-fieldset legend { padding: 0 7px; color: var(--ink); font-size: 14px; font-weight: 800; }
        .site-content-editor .site-copy-section-description { margin: -7px 0 2px; color: var(--muted); font-size: 12px; line-height: 1.5; }
        .site-content-editor .site-copy-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 14px 16px; }
        .site-content-editor .site-copy-field { display: grid; align-content: start; gap: 6px; min-width: 0; color: var(--ink); font-size: 12px; font-weight: 700; }
        .site-content-editor .site-copy-field input, .site-content-editor .site-copy-field textarea { width: 100%; min-width: 0; padding: 10px 11px; border: 1px solid var(--line); border-radius: 8px; background: #fffdfa; color: var(--ink); font: inherit; font-size: 13px; font-weight: 500; }
        .site-content-editor .site-copy-field input:focus, .site-content-editor .site-copy-field textarea:focus { outline: 2px solid #d6a15f; outline-offset: 1px; border-color: #b77832; }
        .site-content-editor .site-copy-field textarea { resize: vertical; line-height: 1.5; }
        .site-content-editor .site-copy-field small { color: var(--muted); font-size: 10px; font-weight: 500; line-height: 1.45; }
        .site-content-editor .site-copy-field-wide { grid-column: 1 / -1; }
        .site-content-editor .site-copy-help { margin: 0; padding: 10px 12px; border-radius: 8px; background: #f7f4ed; color: var(--muted); font-size: 11px; line-height: 1.5; }
        .site-content-editor .site-copy-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 9px; padding-top: 14px; border-top: 1px solid var(--line); }
        .site-content-editor .site-copy-saved { display: inline-flex; align-items: center; gap: 6px; margin-right: auto; color: #267044; font-size: 12px; font-weight: 700; }
        .site-content-editor .site-copy-fieldset:disabled { opacity: 0.72; }
        @media (max-width: 620px) {
          .site-content-editor .site-copy-fieldset { padding: 15px; }
          .site-content-editor .site-copy-field-wide { grid-column: 1; }
          .site-content-editor .site-copy-actions { justify-content: stretch; }
          .site-content-editor .site-copy-actions > button { flex: 1; justify-content: center; }
          .site-content-editor .site-copy-saved { flex-basis: 100%; }
        }
      `}</style>
    </section>
  );
}
