"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Local model manager for the llama.cpp router.
 *
 * Deliberately separates loading a model from selecting one for a session.
 * The router's own UI conflates them: clicking a model there both loads it and
 * makes it the chat model. Those are two independent decisions, and conflating
 * them means you cannot warm a model without also switching to it. Selecting
 * the session model stays where it belongs, in pi's model picker.
 */

interface LocalModel {
  id: string;
  status: string;
  vision: boolean;
  mmproj: string | null;
  launch: {
    ctxSize: string | null;
    cacheTypeK: string | null;
    cacheTypeV: string | null;
    gpuLayers: string | null;
  };
}

const TRANSITIONAL = new Set(["loading", "downloading", "unloading"]);

function statusColor(status: string): string {
  if (status === "loaded") return "var(--success, #4ade80)";
  if (status === "sleeping") return "var(--warning, #fbbf24)";
  if (TRANSITIONAL.has(status)) return "var(--warning, #fbbf24)";
  return "var(--text-muted)";
}

export function LocalModels({ onClose }: { onClose: () => void }) {
  const [models, setModels] = useState<LocalModel[]>([]);
  const [baseUrl, setBaseUrl] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/llama", { cache: "no-store" });
      const body = await res.json() as { models?: LocalModel[]; baseUrl?: string; error?: string };
      setBaseUrl(body.baseUrl ?? "");
      if (!res.ok) {
        setError(body.error ?? `Router returned ${res.status}`);
        setModels(body.models ?? []);
      } else {
        setError(null);
        setModels(body.models ?? []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoaded(true);
    }
  }, []);

  // Load and unload are asynchronous on the router: it accepts immediately and
  // the model moves through loading -> loaded on its own. So poll while any
  // model is mid-transition, and stop once everything settles rather than
  // hammering the endpoint forever.
  useEffect(() => {
    void refresh();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [refresh]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (models.some((m) => TRANSITIONAL.has(m.status))) {
      timer.current = setTimeout(() => { void refresh(); }, 1500);
    }
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [models, refresh]);

  const act = async (model: string, action: "load" | "unload") => {
    setBusy(model);
    setError(null);
    try {
      const res = await fetch("/api/llama", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, model }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string; detail?: string };
        setError(body.detail || body.error || `Request failed (${res.status})`);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)",
        display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000,
      }}
    >
      <div
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
        style={{
          background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 10,
          width: "min(680px, 92vw)", maxHeight: "82vh", display: "flex", flexDirection: "column",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 16px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
            <strong style={{ fontSize: 15 }}>Local Models</strong>
            <span style={{ color: "var(--text-muted)", fontSize: 12, fontFamily: "monospace" }}>{baseUrl}</span>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 20, lineHeight: 1, padding: "2px 6px" }}>×</button>
        </div>

        <div style={{ padding: "12px 16px", overflowY: "auto", flex: 1 }}>
          {error && (
            <div style={{ marginBottom: 12, padding: "8px 10px", borderRadius: 6, border: "1px solid var(--border)", color: "var(--text-muted)", fontSize: 12.5 }}>
              {error}
              <div style={{ marginTop: 4, opacity: 0.8 }}>
                The llama.cpp router is not answering. Start it with <code>pi -RouterOnly</code>.
              </div>
            </div>
          )}

          {!loaded && <div style={{ color: "var(--text-muted)", fontSize: 13 }}>Checking router…</div>}
          {loaded && !error && models.length === 0 && (
            <div style={{ color: "var(--text-muted)", fontSize: 13 }}>The router reports no models.</div>
          )}

          {models.map((m) => {
            const isLoaded = m.status === "loaded" || m.status === "sleeping";
            const transitional = TRANSITIONAL.has(m.status);
            return (
              <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderBottom: "1px solid var(--border)" }}>
                <span title={m.status} style={{ width: 8, height: 8, borderRadius: "50%", background: statusColor(m.status), flexShrink: 0 }} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {m.id}
                    {m.vision && (
                      <span title={m.mmproj ? `projector: ${m.mmproj}` : "vision capable"} style={{ marginLeft: 8, fontSize: 10, padding: "1px 5px", borderRadius: 4, border: "1px solid var(--border)", color: "var(--text-muted)" }}>
                        vision
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 3 }}>
                    {m.status}
                    {isLoaded && m.launch.ctxSize && ` · ctx ${m.launch.ctxSize}`}
                    {isLoaded && m.launch.gpuLayers && ` · ${m.launch.gpuLayers} gpu layers`}
                    {isLoaded && m.launch.cacheTypeK && ` · kv ${m.launch.cacheTypeK}/${m.launch.cacheTypeV ?? m.launch.cacheTypeK}`}
                  </div>
                </div>
                <button
                  disabled={transitional || busy === m.id}
                  onClick={() => void act(m.id, isLoaded ? "unload" : "load")}
                  style={{
                    padding: "5px 12px", borderRadius: 6, fontSize: 12.5, minWidth: 78,
                    background: "none", border: "1px solid var(--border)",
                    color: transitional || busy === m.id ? "var(--text-muted)" : "var(--text)",
                    cursor: transitional || busy === m.id ? "default" : "pointer",
                    opacity: transitional || busy === m.id ? 0.5 : 1,
                  }}
                >
                  {transitional ? m.status : busy === m.id ? "…" : isLoaded ? "Unload" : "Load"}
                </button>
              </div>
            );
          })}

          <div style={{ marginTop: 14, fontSize: 11.5, color: "var(--text-muted)", lineHeight: 1.6 }}>
            Context size, GPU layers and KV cache type are fixed when a model process starts, so they
            cannot be changed while it is resident. Edit <code>llama-router-presets.ini</code> and
            reload the model to change them.
            <br />
            Loading a model here does not select it for this session. Pick the session model in pi&apos;s
            model selector.
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 16px", borderTop: "1px solid var(--border)" }}>
          <button onClick={() => void refresh()} style={{ padding: "6px 14px", background: "none", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}>
            Refresh
          </button>
          <button onClick={onClose} style={{ padding: "6px 14px", background: "none", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
