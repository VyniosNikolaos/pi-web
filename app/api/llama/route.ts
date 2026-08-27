import { NextResponse } from "next/server";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";

// The llama.cpp router base URL comes from the environment only, never from the
// request body. Taking it from the client would turn this route into an open
// SSRF proxy against anything reachable from the server.
function routerBaseUrl(): string {
  const raw = process.env.LLAMA_BASE_URL?.trim() || "http://127.0.0.1:8080";
  return raw.replace(/\/+$/, "");
}

const ROUTER_TIMEOUT_MS = 15000;

export interface LocalModelInfo {
  id: string;
  status: string;
  /** true when the model was launched with a multimodal projector. */
  vision: boolean;
  /** Projector file the router paired with this model, if any. */
  mmproj: string | null;
  /** Launch flags that cannot be changed without reloading the model. */
  launch: {
    ctxSize: string | null;
    cacheTypeK: string | null;
    cacheTypeV: string | null;
    gpuLayers: string | null;
  };
}

/**
 * Pull a flag's value out of the router's recorded argv.
 *
 * These are launch-time flags, not request parameters. KV cache type, context
 * size and GPU layer count are fixed when the model process starts, which is
 * why the UI surfaces them read-only and offers a reload rather than a live
 * edit.
 */
function argValue(args: string[] | undefined, flag: string): string | null {
  if (!args) return null;
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}

interface RouterModel {
  id?: string;
  status?: { value?: string; args?: string[] };
  architecture?: { input_modalities?: string[] };
}

function normalize(model: RouterModel): LocalModelInfo {
  const args = model.status?.args;
  const mmproj = argValue(args, "--mmproj");
  return {
    id: model.id ?? "",
    status: model.status?.value ?? "unknown",
    vision: Boolean(mmproj) || Boolean(model.architecture?.input_modalities?.includes("image")),
    mmproj,
    launch: {
      ctxSize: argValue(args, "--ctx-size"),
      cacheTypeK: argValue(args, "--cache-type-k"),
      cacheTypeV: argValue(args, "--cache-type-v"),
      gpuLayers: argValue(args, "--n-gpu-layers"),
    },
  };
}

// GET /api/llama -> every model the router knows about, with live status.
export async function GET(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  const base = routerBaseUrl();
  try {
    const res = await fetch(`${base}/models`, { signal: AbortSignal.timeout(ROUTER_TIMEOUT_MS) });
    if (!res.ok) {
      return NextResponse.json({ error: `Router returned ${res.status}`, baseUrl: base }, { status: 502 });
    }
    const body = await res.json() as { data?: RouterModel[] };
    return NextResponse.json({
      baseUrl: base,
      models: (body.data ?? []).map(normalize).filter((m) => m.id),
    });
  } catch (error) {
    // A dead router is an ordinary state here: it may simply not be started.
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error), baseUrl: base, models: [] },
      { status: 503 },
    );
  }
}

// POST /api/llama body: { action: "load" | "unload", model: string }
//
// The router answers a load request immediately and then loads asynchronously,
// so a 200 here means "accepted", not "resident". The client polls GET for the
// status to move through loading -> loaded.
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }

  let body: { action?: string; model?: string };
  try {
    body = await req.json() as { action?: string; model?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { action, model } = body;
  if (action !== "load" && action !== "unload") {
    return NextResponse.json({ error: 'action must be "load" or "unload"' }, { status: 400 });
  }
  if (!model || typeof model !== "string") {
    return NextResponse.json({ error: "model required" }, { status: 400 });
  }

  const base = routerBaseUrl();
  try {
    const res = await fetch(`${base}/models/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(ROUTER_TIMEOUT_MS),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return NextResponse.json({ error: `Router returned ${res.status}`, detail }, { status: 502 });
    }
    return NextResponse.json({ ok: true, action, model });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 503 },
    );
  }
}
