// Connecting Lodestar to InfiniDysk and Prowlarr: used by the first-run setup and by
// Settings → Connections. Each form tests the details before saving them. Keys are never
// shown again once saved; leaving a key blank keeps the saved one.
import { useEffect, useId, useState, type FormEvent } from "react";
import { api, type ConnectionKind, type ConnectionTest, type Connections, type SavedKey } from "./api.ts";
import * as I from "./icons.tsx";

type Field = { name: string; label: string; hint: string; placeholder?: string; secret?: boolean; more?: boolean };

export const SERVICES: Record<ConnectionKind, { name: string; what: string; fields: Field[] }> = {
  infinidysk: {
    name: "InfiniDysk",
    what: "Where your music is kept and played from.",
    fields: [
      { name: "url", label: "Address", placeholder: "http://infinidysk:3000", hint: "As Lodestar's server sees it, for example the container name on the same network." },
      { name: "apiKey", label: "API key", secret: true, hint: "In InfiniDysk, open Settings, then Access, and copy the API key." },
      { name: "sabKey", label: "Download client key", secret: true, hint: "In InfiniDysk, open Settings, then Download client, and copy its API key." },
      { name: "mount", label: "Files folder", placeholder: "/mnt/infinidysk", hint: "Where InfiniDysk's files appear inside Lodestar's container. It has a content folder inside." },
      { name: "category", label: "Category", placeholder: "lodestar", hint: "Lodestar's own category in InfiniDysk, so other apps never see its music. Letters, numbers and dashes.", more: true },
    ],
  },
  prowlarr: {
    name: "Prowlarr",
    what: "Searches your indexers for the music you star.",
    fields: [
      { name: "url", label: "Address", placeholder: "http://prowlarr:9696", hint: "As Lodestar's server sees it, for example the container name on the same network." },
      { name: "key", label: "API key", secret: true, hint: "In Prowlarr, open Settings, then General, and copy the API Key." },
    ],
  },
};

function startValues(kind: ConnectionKind, data: Connections | null): Record<string, string> {
  if (!data) return {};
  if (kind === "prowlarr") return { url: data.prowlarr.url, key: "" };
  const d = data.infinidysk;
  return { url: d.url, apiKey: "", sabKey: "", mount: d.mount, category: d.category };
}

function savedKey(kind: ConnectionKind, data: Connections | null, field: string): SavedKey | null {
  if (!data) return null;
  const group = data[kind] as unknown as Record<string, unknown>;
  const value = group[field];
  return value && typeof value === "object" && "saved" in value ? value as SavedKey : null;
}

export function ConnectionForm({ kind, data, submitLabel, onSaved, onCancel }: {
  kind: ConnectionKind; data: Connections | null; submitLabel: string;
  onSaved: (next: Connections, result: ConnectionTest) => void; onCancel?: () => void;
}) {
  const service = SERVICES[kind];
  const [values, setValues] = useState<Record<string, string>>(() => startValues(kind, data));
  const [result, setResult] = useState<ConnectionTest | null>(null);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [more, setMore] = useState(false);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const id = useId();

  // Fill in what's already set once it arrives (from the .env file, say).
  useEffect(() => { if (data) setValues((v) => (Object.keys(v).length ? v : startValues(kind, data))); }, [data, kind]);

  const set = (name: string, value: string) => { setValues((v) => ({ ...v, [name]: value })); if (result?.field === name) setResult(null); };

  async function run(mode: "test" | "save") {
    setBusy(mode);
    setResult(null);
    try {
      if (mode === "test") setResult(await api.testConnection(kind, values));
      else {
        const saved = await api.saveConnection(kind, values);
        setResult(saved.result);
        if (saved.saved) {
          setValues(startValues(kind, saved));
          onSaved(saved, saved.result);
        }
      }
    } catch (e) {
      setResult({ ok: false, problem: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }
  const submit = (event: FormEvent) => { event.preventDefault(); void run("save"); };

  const fields = service.fields.filter((f) => !f.more || more || result?.field === f.name);
  const hasMore = service.fields.some((f) => f.more);

  return (
    <form className="connect-form" onSubmit={submit} noValidate>
      {fields.map((f) => {
        const key = f.secret ? savedKey(kind, data, f.name) : null;
        const wrong = result && !result.ok && result.field === f.name;
        const inputId = `${id}-${f.name}`;
        return (
          <div key={f.name} className={`field ${wrong ? "wrong" : ""}`}>
            <span className="field-top"><label htmlFor={inputId}>{f.label}</label>{key?.saved && <em className="saved-key"><I.Tick size={11} />Saved, ends in {key.ends}</em>}</span>
            <span className={f.secret ? "with-button" : "field-input"}>
              <input id={inputId} name={f.name} value={values[f.name] ?? ""} onChange={(e) => set(f.name, e.target.value)}
                type={f.secret && !shown[f.name] ? "password" : "text"} autoComplete="off" autoCapitalize="none" spellCheck={false}
                placeholder={key?.saved ? "Leave blank to keep the saved key" : f.placeholder}
                aria-invalid={wrong || undefined} aria-describedby={`${inputId}-hint`} />
              {f.secret && (
                <button type="button" className="reveal" aria-pressed={Boolean(shown[f.name])}
                  onClick={() => setShown((s) => ({ ...s, [f.name]: !s[f.name] }))}>{shown[f.name] ? "Hide" : "Show"}</button>
              )}
            </span>
            <span id={`${inputId}-hint`} className={`hint-line ${wrong ? "is-wrong" : ""}`} role={wrong ? "alert" : undefined}>
              {wrong ? result.problem : f.hint}
            </span>
          </div>
        );
      })}
      {hasMore && !more && result?.field !== "category" && (
        <button type="button" className="text-button" onClick={() => setMore(true)}>More options</button>
      )}

      {result && !result.field && !result.ok && <p className="connect-result bad" role="alert">{result.problem}</p>}
      {result?.ok && (
        <p className="connect-result good" role="status">
          <span className="tick-dot" aria-hidden><I.Tick size={12} /></span>
          <span>{result.detail}{result.warning && <><br /><span className="connect-warn">{result.warning}</span></>}</span>
        </p>
      )}

      <div className="connect-actions">
        <button type="submit" className="play-big small" disabled={busy !== null}>
          {busy === "save" ? <><span className="pulse" aria-hidden />Connecting</> : submitLabel}
        </button>
        <button type="button" className="ghost small" disabled={busy !== null} onClick={() => void run("test")}>
          {busy === "test" ? <><span className="pulse" aria-hidden />Testing</> : "Test only"}
        </button>
        {onCancel && <button type="button" className="ghost small quiet" disabled={busy !== null} onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

// Settings → Connections: each service's state, checked when the page opens, and its form.
export function ConnectionsSettings() {
  const [data, setData] = useState<Connections | null>(null);
  const [status, setStatus] = useState<Partial<Record<ConnectionKind, ConnectionTest | "checking">>>({});
  const [editing, setEditing] = useState<ConnectionKind | null>(null);

  useEffect(() => {
    let live = true;
    void api.connections().then((d) => {
      if (!live) return;
      setData(d);
      for (const kind of ["infinidysk", "prowlarr"] as ConnectionKind[]) {
        if (!d.ready[kind]) { setStatus((s) => ({ ...s, [kind]: { ok: false, problem: "Not set up yet" } })); continue; }
        setStatus((s) => ({ ...s, [kind]: "checking" }));
        void api.testConnection(kind, {}).then((r) => { if (live) setStatus((s) => ({ ...s, [kind]: r })); },
          (e) => { if (live) setStatus((s) => ({ ...s, [kind]: { ok: false, problem: (e as Error).message } })); });
      }
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  return (
    <>
      {(["infinidysk", "prowlarr"] as ConnectionKind[]).map((kind) => {
        const s = status[kind];
        const service = SERVICES[kind];
        return (
          <div key={kind} className={`connection ${editing === kind ? "open" : ""}`}>
            <div className="set-row">
              <div className="set-row-text">
                <span className="set-row-title">{service.name}</span>
                <span className={`set-row-detail conn-state ${s && s !== "checking" ? (s.ok ? "good" : "bad") : ""}`}>
                  {s === "checking" || !s ? <><span className="pulse" aria-hidden />Checking</>
                    : s.ok ? <><span className="state-dot" aria-hidden />{s.detail}</>
                    : <><span className="state-dot" aria-hidden />{s.problem}</>}
                </span>
                {s && s !== "checking" && s.ok && s.warning && <span className="set-row-detail connect-warn">{s.warning}</span>}
              </div>
              {editing !== kind && (
                <div className="set-row-control">
                  <button type="button" className="ghost small" onClick={() => setEditing(kind)}>{data?.ready[kind] ? "Change" : "Set up"}</button>
                </div>
              )}
            </div>
            {editing === kind && (
              <div className="connection-edit">
                <p className="set-note">{service.what}</p>
                <ConnectionForm kind={kind} data={data} submitLabel="Save" onCancel={() => setEditing(null)}
                  onSaved={(next, result) => { setData(next); setStatus((st) => ({ ...st, [kind]: result })); setEditing(null); }} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
