import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getUsbHardwareMode,
  isUsbHardwareMode,
  isUsbModeRequest,
  parseUsbModeResponse,
  parseUsbModeStatusOutput,
  sanitizeUsbModeStatus,
  setUsbHardwareMode,
  USB_MODE_ENDPOINT,
} from './usbMode';

const statusJson = '{"mode":"device","gadgetBound":true,"udc":"fe980000.usb","role":"device","platform":"linux"}';

test('mode guards', () => {
  assert.equal(isUsbHardwareMode('device'), true);
  assert.equal(isUsbHardwareMode('host'), true);
  assert.equal(isUsbHardwareMode('status'), false);
  assert.equal(isUsbModeRequest('status'), true);
  assert.equal(isUsbModeRequest('rm -rf'), false);
  assert.equal(isUsbModeRequest(undefined), false);
});

test('sanitizeUsbModeStatus validates and strips control chars', () => {
  assert.equal(sanitizeUsbModeStatus(null), null);
  assert.equal(sanitizeUsbModeStatus({ mode: 'bogus' }), null);
  const s = sanitizeUsbModeStatus({ mode: 'host', gadgetBound: 'yes', udc: 'a\nb', role: 'host' });
  assert.deepEqual(s, { mode: 'host', gadgetBound: false, udc: 'a b', role: 'host', platform: 'linux' });
});

test('parseUsbModeStatusOutput takes the last valid JSON line', () => {
  const out = `usb-mode: device mode active\n${statusJson}\n`;
  const s = parseUsbModeStatusOutput(out);
  assert.equal(s?.mode, 'device');
  assert.equal(s?.gadgetBound, true);
  assert.equal(s?.udc, 'fe980000.usb');
  assert.equal(parseUsbModeStatusOutput('garbage'), null);
  assert.equal(parseUsbModeStatusOutput('{broken'), null);
  assert.equal(parseUsbModeStatusOutput(42), null);
});

test('parseUsbModeResponse normalizes shapes', () => {
  const ok = parseUsbModeResponse({ ok: true, mode: 'device', message: 'Done', output: statusJson });
  assert.equal(ok.ok, true);
  assert.equal(ok.mode, 'device');
  assert.equal(ok.status?.mode, 'device');

  const unsupported = parseUsbModeResponse({ ok: false, unsupportedPlatform: true, mode: 'host' });
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.unsupportedPlatform, true);
  assert.match(unsupported.message, /Linux/);

  const forcedFalse = parseUsbModeResponse({ ok: true, unsupportedPlatform: true, mode: 'host' });
  assert.equal(forcedFalse.ok, false);

  const bad = parseUsbModeResponse('nope', 'host');
  assert.equal(bad.ok, false);
  assert.equal(bad.mode, 'host');

  const badMode = parseUsbModeResponse({ ok: true, mode: 'evil' }, 'status');
  assert.equal(badMode.mode, 'status');

  const objStatus = parseUsbModeResponse({ ok: true, mode: 'status', status: { mode: 'host', gadgetBound: false } });
  assert.equal(objStatus.status?.mode, 'host');
});

test('setUsbHardwareMode posts JSON and parses the response', async () => {
  let captured: { url: string; init?: { method?: string; body?: string } } | null = null;
  const res = await setUsbHardwareMode('host', async (url, init) => {
    captured = { url, init };
    return { ok: true, status: 200, json: async () => ({ ok: true, mode: 'host', message: 'Host mode active' }) };
  });
  assert.equal(captured!.url, USB_MODE_ENDPOINT);
  assert.equal(captured!.init?.method, 'POST');
  assert.deepEqual(JSON.parse(captured!.init!.body!), { mode: 'host' });
  assert.equal(res.ok, true);
  assert.equal(res.message, 'Host mode active');
});

test('setUsbHardwareMode rejects invalid modes without fetching', async () => {
  let called = false;
  const res = await setUsbHardwareMode('status' as never, async () => {
    called = true;
    return { ok: true, json: async () => ({}) };
  });
  assert.equal(called, false);
  assert.equal(res.ok, false);
});

test('getUsbHardwareMode handles HTTP errors and network failures', async () => {
  const http = await getUsbHardwareMode(async () => ({ ok: false, status: 500, json: async () => ({ error: 'boom' }) }));
  assert.equal(http.ok, false);
  assert.equal(http.message, 'boom');

  const noJson = await getUsbHardwareMode(async () => ({
    ok: false,
    status: 502,
    json: async () => {
      throw new Error('bad json');
    },
  }));
  assert.equal(noJson.ok, false);
  assert.match(noJson.message, /502/);

  const thrown = await getUsbHardwareMode(async () => {
    throw new Error('offline');
  });
  assert.equal(thrown.ok, false);
  assert.match(thrown.message, /offline/);
  assert.equal(thrown.mode, 'status');
});

test('getUsbHardwareMode returns status from server', async () => {
  const res = await getUsbHardwareMode(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, mode: 'status', output: statusJson }),
  }));
  assert.equal(res.ok, true);
  assert.equal(res.status?.mode, 'device');
});
