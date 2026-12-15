/**
 * Raspberry Pi USB-C hardware mode (Epic 4, Task 4.2).
 *
 * Pure types + parsers + thin client helpers for `POST /api/system/usb-mode`,
 * which invokes `scripts/usb-mode.sh` on Linux.
 */

export type UsbHardwareMode = 'device' | 'host';
export type UsbModeRequest = UsbHardwareMode | 'status';
export type UsbModeReported = UsbHardwareMode | 'unknown';

export const USB_HARDWARE_MODES: readonly UsbHardwareMode[] = ['device', 'host'];
export const USB_MODE_REQUESTS: readonly UsbModeRequest[] = ['device', 'host', 'status'];

export const USB_MODE_LABELS: Record<UsbHardwareMode, string> = {
  device: 'Device (computer/iPad)',
  host: 'Host (keys, drives, audio)',
};

/** Parsed status as reported by `scripts/usb-mode.sh status`. */
export interface UsbModeStatus {
  mode: UsbModeReported;
  gadgetBound: boolean;
  udc: string;
  role: string;
  platform: string;
}

/** Normalized response of `POST /api/system/usb-mode`. */
export interface UsbModeResponse {
  ok: boolean;
  mode: UsbModeRequest;
  message: string;
  unsupportedPlatform: boolean;
  status: UsbModeStatus | null;
}

export const USB_MODE_ENDPOINT = '/api/system/usb-mode';

export function isUsbHardwareMode(value: unknown): value is UsbHardwareMode {
  return value === 'device' || value === 'host';
}

export function isUsbModeRequest(value: unknown): value is UsbModeRequest {
  return value === 'device' || value === 'host' || value === 'status';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown, max = 200): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

/** Validate/sanitize a status object (already-parsed JSON). Returns null if invalid. */
export function sanitizeUsbModeStatus(raw: unknown): UsbModeStatus | null {
  if (!isRecord(raw)) return null;
  const mode = raw.mode;
  if (mode !== 'device' && mode !== 'host' && mode !== 'unknown') return null;
  return {
    mode,
    gadgetBound: raw.gadgetBound === true,
    udc: cleanString(raw.udc, 64),
    role: cleanString(raw.role, 32),
    platform: cleanString(raw.platform, 32) || 'linux',
  };
}

/**
 * Parse the stdout of `usb-mode.sh`. The status JSON is the last JSON-looking
 * line of output; log lines (stderr) may precede it.
 */
export function parseUsbModeStatusOutput(stdout: unknown): UsbModeStatus | null {
  if (typeof stdout !== 'string') return null;
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith('{')) continue;
    try {
      const status = sanitizeUsbModeStatus(JSON.parse(lines[i]));
      if (status) return status;
    } catch {
      /* try an earlier line */
    }
  }
  return null;
}

/**
 * Validate and normalize a server response body. Never throws; malformed
 * payloads yield `{ ok: false }` with an explanatory message.
 *
 * Accepted shapes: `{ ok, mode, message?, unsupportedPlatform?, status?, output?, error? }`.
 * `status` may be an object or the raw script JSON string; `output` is raw script stdout.
 */
export function parseUsbModeResponse(raw: unknown, fallbackMode: UsbModeRequest = 'status'): UsbModeResponse {
  if (!isRecord(raw)) {
    return { ok: false, mode: fallbackMode, message: 'Invalid USB mode response.', unsupportedPlatform: false, status: null };
  }
  const mode: UsbModeRequest = isUsbModeRequest(raw.mode) ? raw.mode : fallbackMode;
  const unsupportedPlatform = raw.unsupportedPlatform === true;

  let status: UsbModeStatus | null = null;
  if (isRecord(raw.status)) status = sanitizeUsbModeStatus(raw.status);
  else if (typeof raw.status === 'string') status = parseUsbModeStatusOutput(raw.status);
  if (!status && typeof raw.output === 'string') status = parseUsbModeStatusOutput(raw.output);

  const message =
    cleanString(raw.message, 300) ||
    cleanString(raw.error, 300) ||
    (unsupportedPlatform ? 'USB mode switching is only available on Raspberry Pi / Linux.' : '');

  const ok = raw.ok === true && !unsupportedPlatform;
  return { ok, mode, message, unsupportedPlatform, status };
}

type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status?: number;
  json: () => Promise<unknown>;
}>;

async function requestUsbMode(mode: UsbModeRequest, fetchImpl?: FetchLike): Promise<UsbModeResponse> {
  const doFetch: FetchLike | undefined =
    fetchImpl ?? (typeof fetch === 'function' ? (fetch as unknown as FetchLike) : undefined);
  if (!doFetch) {
    return { ok: false, mode, message: 'Network unavailable.', unsupportedPlatform: false, status: null };
  }
  try {
    const res = await doFetch(USB_MODE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!isRecord(body)) {
      return {
        ok: false,
        mode,
        message: `USB mode request failed${res.status ? ` (HTTP ${res.status})` : ''}.`,
        unsupportedPlatform: false,
        status: null,
      };
    }
    const parsed = parseUsbModeResponse(body, mode);
    if (!res.ok && parsed.ok) return { ...parsed, ok: false };
    if (!parsed.ok && !parsed.message) {
      return { ...parsed, message: `USB mode request failed${res.status ? ` (HTTP ${res.status})` : ''}.` };
    }
    return parsed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'request failed';
    return { ok: false, mode, message: `USB mode request failed: ${cleanString(msg, 150)}`, unsupportedPlatform: false, status: null };
  }
}

/** Query the current hardware USB mode (`status`). */
export function getUsbHardwareMode(fetchImpl?: FetchLike): Promise<UsbModeResponse> {
  return requestUsbMode('status', fetchImpl);
}

/** Switch the Raspberry Pi to `device` or `host` mode. Rejects invalid modes without a network call. */
export async function setUsbHardwareMode(mode: UsbHardwareMode, fetchImpl?: FetchLike): Promise<UsbModeResponse> {
  if (!isUsbHardwareMode(mode)) {
    return { ok: false, mode: 'status', message: 'Invalid USB mode.', unsupportedPlatform: false, status: null };
  }
  return requestUsbMode(mode, fetchImpl);
}
