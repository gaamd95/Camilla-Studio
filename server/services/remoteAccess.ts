import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import os from "node:os";
import { isLanExposed } from "../wsProxy.ts";
import type { StateStore, StudioState } from "./stateStore.ts";

export type RemoteMode = "local" | "lan" | "allowlist";
export const REMOTE_MODES: readonly RemoteMode[] = ["local", "lan", "allowlist"];

export class RemoteAccessError extends Error {}

export const AUTH_COOKIE = "studio_auth";

/** Toglie il prefisso IPv4-mapped (`::ffff:192.168.1.5`) e le parentesi/zone. */
export function normalizeIp(address: string | undefined): string {
  let ip = (address ?? "").trim().toLowerCase();
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  const zone = ip.indexOf("%");
  if (zone >= 0) ip = ip.slice(0, zone);
  if (ip.startsWith("::ffff:") && ip.includes(".")) ip = ip.slice(7);
  return ip;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

export function isLoopback(address: string | undefined): boolean {
  const ip = normalizeIp(address);
  if (ip === "::1") return true;
  const n = ipv4ToInt(ip);
  return n !== null && Math.floor(n / 2 ** 24) === 127;
}

/** Voce della lista consentiti: IPv4 singolo, IPv4/CIDR o IPv6 singolo. Restituisce la forma normalizzata. */
export function parseAllowEntry(raw: string): string {
  const text = normalizeIp(raw.trim());
  const [addr, bits, extra] = text.split("/");
  if (extra !== undefined) throw new RemoteAccessError(`"${raw}" non è un indirizzo valido`);
  if (ipv4ToInt(addr) !== null) {
    if (bits === undefined) return addr;
    const b = Number(bits);
    if (!/^\d{1,2}$/.test(bits) || b > 32) throw new RemoteAccessError(`"${raw}": prefisso di rete non valido (0-32)`);
    return `${addr}/${b}`;
  }
  if (bits === undefined && /^[0-9a-f:]+$/.test(addr) && addr.includes(":") && addr.length <= 39) return addr;
  throw new RemoteAccessError(`"${raw}" non è un indirizzo IP o una rete valida (es. 192.168.1.50 o 192.168.1.0/24)`);
}

export function matchesEntry(address: string, entry: string): boolean {
  const ip = normalizeIp(address);
  const [addr, bits] = entry.split("/");
  const target = ipv4ToInt(ip);
  const base = ipv4ToInt(addr);
  if (base === null || target === null) return bits === undefined && ip === addr;
  const prefix = bits === undefined ? 32 : Number(bits);
  if (prefix === 0) return true;
  const size = 2 ** (32 - prefix);
  return Math.floor(target / size) === Math.floor(base / size);
}

function hashPin(pin: string, salt: string): string {
  return scryptSync(pin, salt, 32).toString("hex");
}

export function makePinRecord(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${hashPin(pin, salt)}`;
}

export function checkPinRecord(pin: string, record: string): boolean {
  const [salt, hash] = record.split(":");
  if (!salt || !hash) return false;
  const a = Buffer.from(hashPin(pin, salt), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface RemoteSettingsInput {
  mode: RemoteMode;
  allowed_ips: string[];
  /** undefined: invariato; null: rimuove il PIN. */
  pin?: string | null;
}

/** Validazione della richiesta. */
export function validateRemoteInput(body: unknown): RemoteSettingsInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RemoteAccessError("corpo JSON mancante");
  const { mode, allowed_ips, pin } = body as Record<string, unknown>;
  if (typeof mode !== "string" || !REMOTE_MODES.includes(mode as RemoteMode)) {
    throw new RemoteAccessError("modalità non valida");
  }
  const list = allowed_ips === undefined ? [] : allowed_ips;
  if (!Array.isArray(list) || list.length > 100 || list.some((e) => typeof e !== "string")) {
    throw new RemoteAccessError("lista di indirizzi non valida");
  }
  const entries = [...new Set((list as string[]).map(parseAllowEntry))];
  if (mode === "allowlist" && entries.length === 0) {
    throw new RemoteAccessError("aggiungi almeno un indirizzo consentito");
  }
  let newPin: string | null | undefined;
  if (pin === undefined) newPin = undefined;
  else if (pin === null || pin === "") newPin = null;
  else if (typeof pin === "string" && /^\d{4,12}$/.test(pin)) newPin = pin;
  else throw new RemoteAccessError("il PIN deve essere di 4-12 cifre");
  return { mode: mode as RemoteMode, allowed_ips: entries, pin: newPin };
}

/**
 * Accesso da altri dispositivi: modalità, lista IP consentiti e PIN opzionale. Lo stato
 * (data/state.json) ha la precedenza su bind_address di studio.yml.
 */
export class RemoteAccess {
  private readonly state: StateStore;
  private readonly ymlBindAddress: string;
  constructor(state: StateStore, ymlBindAddress: string) {
    this.state = state;
    this.ymlBindAddress = ymlBindAddress;
  }

  get mode(): RemoteMode {
    const saved = this.state.get().remote_access;
    if (saved && REMOTE_MODES.includes(saved.mode)) return saved.mode;
    return isLanExposed(this.ymlBindAddress) ? "lan" : "local";
  }

  get allowedIps(): string[] {
    return this.state.get().remote_access?.allowed_ips ?? [];
  }

  get pinSet(): boolean {
    return Boolean(this.state.get().remote_access?.pin);
  }

  /** Indirizzo su cui ascoltare. Senza impostazione salvata vale bind_address di studio.yml. */
  get bindAddress(): string {
    if (!this.state.get().remote_access) return this.ymlBindAddress;
    return this.mode === "local" ? "127.0.0.1" : "0.0.0.0";
  }

  get exposed(): boolean {
    return isLanExposed(this.bindAddress);
  }

  isAllowedIp(address: string | undefined): boolean {
    if (isLoopback(address)) return true;
    const mode = this.mode;
    if (mode === "local") return false;
    if (mode === "lan") return true;
    return this.allowedIps.some((entry) => matchesEntry(address ?? "", entry));
  }

  apply(input: RemoteSettingsInput): void {
    const prev = this.state.get().remote_access;
    let pin = prev?.pin;
    if (input.pin === null) pin = undefined;
    else if (input.pin !== undefined) pin = makePinRecord(input.pin);
    this.state.update({
      remote_access: {
        mode: input.mode,
        allowed_ips: input.allowed_ips,
        ...(pin ? { pin } : {}),
      },
    });
  }

  /** Copia dello stato salvato, per tornare indietro se il re-bind fallisce. */
  snapshotState(): StudioState["remote_access"] {
    const saved = this.state.get().remote_access;
    return saved ? structuredClone(saved) : undefined;
  }

  restoreState(saved: StudioState["remote_access"]): void {
    this.state.update({ remote_access: saved });
  }

  verifyPin(pin: string): boolean {
    const record = this.state.get().remote_access?.pin;
    return record ? checkPinRecord(pin, record) : true;
  }

  /** Valore del cookie di accesso: HMAC legato al PIN attuale (cambiare PIN lo invalida). */
  authToken(): string | null {
    const record = this.state.get().remote_access?.pin;
    return record ? createHmac("sha256", record).update("camilla-studio-auth-v1").digest("hex") : null;
  }

  /** true se il client può usare le API: locale, oppure senza PIN, oppure cookie valido. */
  isAuthenticated(address: string | undefined, cookieHeader: string | undefined): boolean {
    if (isLoopback(address)) return true;
    const token = this.authToken();
    if (!token) return true;
    for (const part of (cookieHeader ?? "").split(";")) {
      const [k, ...v] = part.trim().split("=");
      if (k === AUTH_COOKIE) {
        const given = Buffer.from(v.join("="));
        const want = Buffer.from(token);
        return given.length === want.length && timingSafeEqual(given, want);
      }
    }
    return false;
  }
}

/** Schede di rete virtuali (WSL, macchine virtuali, VPN): i loro indirizzi vanno in fondo. */
const VIRTUAL_IFACE = /vethernet|virtualbox|vmware|vmnet|wsl|hyper-v|docker|^br-|^veth|tailscale|zerotier|^u?tun\d|^tap|npcap|loopback/i;

/** Ordine di probabilità che un indirizzo sia quello della rete di casa: più basso = prima. */
function lanRank(address: string, iface: string): number {
  const [a, b] = address.split(".").map(Number);
  let rank: number;
  if (a === 192 && b === 168) rank = 0;
  else if (a === 10) rank = 1;
  else if (a === 172 && b >= 16 && b <= 31) rank = 2;
  else rank = 3;
  return VIRTUAL_IFACE.test(iface) ? rank + 10 : rank;
}

/**
 * Indirizzi IPv4 della LAN (per mostrare gli URL da aprire dal telefono). Esclude gli indirizzi
 * link-local 169.254.x.x (scheda senza DHCP, irraggiungibili dal telefono) e mette prima quelli
 * più probabilmente della rete di casa, in fondo quelli delle schede virtuali.
 */
export function lanIPv4(interfaces: () => ReturnType<typeof os.networkInterfaces> = os.networkInterfaces): string[] {
  const found: Array<{ address: string; rank: number; order: number }> = [];
  for (const [iface, list] of Object.entries(interfaces())) {
    for (const info of list ?? []) {
      if (info.family !== "IPv4" || info.internal || info.address.startsWith("169.254.")) continue;
      if (found.some((f) => f.address === info.address)) continue;
      found.push({ address: info.address, rank: lanRank(info.address, iface), order: found.length });
    }
  }
  return found.sort((x, y) => x.rank - y.rank || x.order - y.order).map((f) => f.address);
}

/** Rallenta i tentativi di PIN: massimo 5 errori per indirizzo ogni minuto. */
export class PinThrottle {
  private readonly fails = new Map<string, number[]>();
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }
  blocked(ip: string): boolean {
    const recent = (this.fails.get(ip) ?? []).filter((t) => this.now() - t < 60_000);
    this.fails.set(ip, recent);
    return recent.length >= 5;
  }
  fail(ip: string): void {
    this.fails.set(ip, [...(this.fails.get(ip) ?? []), this.now()]);
  }
  reset(ip: string): void {
    this.fails.delete(ip);
  }
}
