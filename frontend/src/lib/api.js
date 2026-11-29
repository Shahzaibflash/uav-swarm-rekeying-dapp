import { OFFCHAIN_URL } from "./chain";

/** Returns {ok,data} | {ok:false,error:{code,message}}; never throws, so the UI can always render a state. */
export async function api(path, method = "GET", body) {
  try {
    const res = await fetch(OFFCHAIN_URL + path, {
      method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    if (!res.ok) return { ok: false, error: json.error || { code: "HTTP_" + res.status, message: "Request failed" } };
    return { ok: true, data: json };
  } catch {
    return { ok: false, error: { code: "OFFCHAIN_DOWN", message: `Off-chain service unreachable at ${OFFCHAIN_URL}. Run "npm run offchain".` } };
  }
}
