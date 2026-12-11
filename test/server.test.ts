import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/server.js';
import { readConfig } from '../src/config.js';
import { WallosClient, redact } from '../src/wallos.js';

const config = { baseUrl: 'http://wallos/subpath/', apiKey: 'private-key', token: 'a'.repeat(32), port: 3000 };

test('configuration rejects invalid inputs without disclosing secrets', () => {
  assert.throws(() => readConfig({ WALLOS_BASE_URL: 'http://user:password@wallos', WALLOS_API_KEY: 'secret', MCP_AUTH_TOKEN: config.token }));
  assert.throws(() => readConfig({}));
  assert.equal(readConfig({ WALLOS_BASE_URL: 'http://wallos/path', WALLOS_API_KEY: 'key', MCP_AUTH_TOKEN: config.token }).baseUrl, 'http://wallos/path/');
});

test('redacts nested sensitive fields and secret values', () => {
  assert.deepEqual(redact({ api_key: 'x', nested: ['private-key'], password: 'y' }, [config.apiKey]), { api_key: '[REDACTED]', nested: ['[REDACTED]'], password: '[REDACTED]' });
});

test('Wallos failures keep the redacted Wallos reason but never raw bodies or network errors', async () => {
  const rejecting = new WallosClient(config, async () => Response.json({ success: false, title: 'Invalid folder ID', message: `bad ${config.apiKey}` }));
  await assert.rejects(rejecting.request('folders/set_folders'), error => error instanceof Error
    && error.message.includes('Invalid folder ID') && error.message.includes('[REDACTED]') && !error.message.includes(config.apiKey));
  for (const response of [Response.json({ success: false, message: config.apiKey }), new Response(config.apiKey, { status: 500 }), new Response('not json')]) {
    const client = new WallosClient(config, async () => response);
    await assert.rejects(client.request('subscriptions/get_subscriptions'), error => error instanceof Error && !error.message.includes(config.apiKey));
  }
  const client = new WallosClient(config, async () => { throw new Error(config.apiKey); });
  await assert.rejects(client.request('subscriptions/get_subscriptions'), /not retried/);
});

test('JSON bridge requests authenticate by header only; form arrays and query parameters are encoded', async () => {
  const seen: { url: URL; init: RequestInit }[] = [];
  const client = new WallosClient(config, async (url, init) => {
    seen.push({ url: new URL(String(url)), init: init ?? {} });
    return Response.json(seen.length === 3 ? { results: [] } : { success: true });
  });
  await client.request('notifications/set_notification_settings', { channel: 'general', days: 3, skipped: undefined }, { json: true });
  const first = seen[0];
  assert.equal((first.init.headers as Record<string, string>)['X-API-Key'], config.apiKey);
  assert.deepEqual(JSON.parse(String(first.init.body)), { channel: 'general', days: 3 });
  await client.request('payment_methods/sort_payment_methods', { 'paymentMethodIds[]': [3, 1], ids: [4, 5] });
  const form = seen[1].init.body as URLSearchParams;
  assert.deepEqual(form.getAll('paymentMethodIds[]'), ['3', '1']);
  assert.equal(form.get('ids'), '4,5');
  assert.equal(form.get('api_key'), config.apiKey);
  await client.request('logos/search_logos', {}, { query: { search: 'netflix', source: undefined }, successOptional: true });
  assert.equal(seen[2].url.search, '?search=netflix');
  const failing = new WallosClient(config, async () => Response.json({ error: 'Invalid request.' }));
  await assert.rejects(failing.request('logos/search_logos', {}, { successOptional: true }), /Invalid request/);
});

test('redaction keeps flags and URLs that merely mention secrets', () => {
  assert.deepEqual(redact({ password_login_disabled: 1, token_url: 'https://idp/token', client_secret: 's', bot_token: 't' }, []),
    { password_login_disabled: 1, token_url: 'https://idp/token', client_secret: '[REDACTED]', bot_token: '[REDACTED]' });
});

test('oversized upstream responses are rejected', async () => {
  const client = new WallosClient(config, async () => new Response('x'.repeat(2 * 1024 * 1024 + 1)));
  await assert.rejects(client.request('subscriptions/get_subscriptions'), /exceeds 2 MiB/);
});

test('SDK handshake, tool schemas, authentication, and form-encoded operations', async () => {
  const calls: { path: string; body: URLSearchParams }[] = [];
  const wallos = new WallosClient(config, async (url, options) => {
    assert.equal(options?.method, 'POST');
    assert.equal(options?.redirect, 'error');
    assert.ok(options?.signal);
    const path = new URL(String(url));
    if (!path.pathname.includes('/search')) assert.equal(path.search, '');
    assert.ok(path.pathname.startsWith('/subpath/api/'));
    assert.equal((options?.headers as Record<string, string>)['X-API-Key'], config.apiKey);
    const body = options?.body instanceof URLSearchParams ? options.body : new URLSearchParams(Object.entries(JSON.parse(String(options?.body))).map(([k, v]) => [k, String(v)]));
    if (options?.body instanceof URLSearchParams) assert.equal(body.get('api_key'), config.apiKey);
    else assert.equal(body.has('api_key'), false);
    calls.push({ path: path.pathname, body });
    if (path.pathname.endsWith('/get_household.php')) return Response.json({ success: true, household: [{ id: 7, name: 'Ana', email: 'ana@example.com' }] });
    return Response.json({ success: true, subscriptionId: 42 });
  });
  const http = createApp(config, wallos).listen(0, '127.0.0.1');
  await once(http, 'listening');
  const address = http.address();
  assert.ok(address && typeof address !== 'string');
  const url = new URL(`http://127.0.0.1:${address.port}/mcp`);
  const client = new Client({ name: 'test', version: '1.0.0' });
  try {
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${config.token}`, Origin: 'http://evil.test' } })).status, 403);
    assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${config.token}` } })).status, 405);
    assert.equal((await fetch(new URL('/healthz', url))).status, 200);
    assert.equal((await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ value: 'x'.repeat(65536) }) })).status, 413);
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${config.token}` } } }));
    const tools = (await client.listTools()).tools;
    assert.equal(tools.length, 58);
    assert.equal(new Set(tools.map(tool => tool.name)).size, tools.length);
    const noArguments = new Set(['get_reference_data', 'get_version', 'get_settings', 'get_user_profile', 'get_notification_settings', 'get_exchange_rate_settings',
      'update_exchange_rates', 'get_exchange_rate_usage', 'get_ai_settings', 'generate_ai_recommendations', 'export_data', 'list_users', 'get_admin_settings', 'get_oidc_settings']);
    for (const tool of tools) {
      const properties = Object.keys(tool.inputSchema.properties ?? {});
      assert.equal(properties.length === 0, noArguments.has(tool.name), `${tool.name} advertises ${properties.length} properties`);
    }
    const propertyType = (toolName: string, property: string) => {
      const properties = tools.find(tool => tool.name === toolName)?.inputSchema.properties as Record<string, { type?: string; $ref?: string }>;
      let entry = properties[property];
      while (entry?.$ref) entry = properties[entry.$ref.replace('#/properties/', '')];
      return entry?.type;
    };
    assert.equal(propertyType('update_subscription', 'id'), 'integer');
    assert.equal(propertyType('bulk_edit_subscriptions', 'ids'), 'array');
    for (const tool of tools.filter(item => item.name.startsWith('delete_'))) assert.equal(tool.annotations?.destructiveHint, true, tool.name);
    for (const tool of tools.filter(item => /^(get|list)_/.test(item.name))) assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
    await client.callTool({ name: 'list_subscriptions', arguments: { payment: [1, 2], convert_currency: true } });
    assert.equal(calls.at(-1)?.body.get('payment'), '1,2');
    assert.equal(calls.at(-1)?.body.get('convert_currency'), 'true');
    const count = calls.length;
    for (const args of [{ id: 1 }, { id: 1, confirm: false }]) {
      assert.equal((await client.callTool({ name: 'delete_subscription', arguments: args })).isError, true);
    }
    assert.equal((await client.callTool({ name: 'update_subscription', arguments: { id: 1 } })).isError, true);
    assert.equal((await client.callTool({ name: 'create_subscription', arguments: { name: 'Bad', next_payment: '2026-02-30' } })).isError, true);
    assert.equal(calls.length, count);
    await client.callTool({ name: 'create_subscription', arguments: { name: 'Example', price: 0, currency_id: 1, cycle: 3, frequency: 1, next_payment: '2027-01-01' } });
    assert.equal(calls.at(-1)?.body.get('action'), 'add');
    assert.ok(calls.at(-1)?.path.endsWith('/set_subscriptions.php'));
    await client.callTool({ name: 'update_subscription', arguments: { id: 42, notes: '', category_id: null } });
    assert.equal(calls.at(-1)?.body.get('action'), 'edit');
    assert.equal(calls.at(-1)?.body.get('category_id'), '');
    assert.equal(calls.at(-1)?.body.has('price'), false);
    await client.callTool({ name: 'delete_subscription', arguments: { id: 42, confirm: true } });
    assert.equal(calls.at(-1)?.body.get('action'), 'delete');
    assert.equal(calls.at(-1)?.body.has('confirm'), false);
    await client.callTool({ name: 'get_reference_data', arguments: {} });
    assert.deepEqual(calls.slice(-5).map(call => call.path).sort(), ['categories/get_categories', 'currencies/get_currencies', 'folders/get_folders', 'household/get_household', 'payment_methods/get_payment_methods'].map(path => `/subpath/api/${path}.php`));
    await client.callTool({ name: 'create_subscription', arguments: { name: 'One-time', price: 5, currency_id: 1, cycle: 5, frequency: 1, next_payment: '2027-01-01', category_id: [2, 3], folder_id: 4 } });
    assert.equal(calls.at(-1)?.body.get('category_id'), '2,3');
    assert.equal(calls.at(-1)?.body.get('cycle'), '5');
    await client.callTool({ name: 'update_subscription', arguments: { id: 42, remove_logo: true, folder_id: null } });
    assert.equal(calls.at(-1)?.body.get('remove_logo'), '1');
    assert.equal(calls.at(-1)?.body.get('folder_id'), '');
    await client.callTool({ name: 'update_household_member', arguments: { id: 7, name: 'Ana Maria' } });
    assert.equal(calls.at(-1)?.body.get('email'), 'ana@example.com');
    assert.equal(calls.at(-1)?.body.get('action'), 'edit');
    assert.equal((await client.callTool({ name: 'update_household_member', arguments: { id: 9, name: 'Nobody' } })).isError, true);
    await client.callTool({ name: 'update_settings', arguments: { monthly_price: true, dark_theme: 2 } });
    assert.equal(calls.at(-1)?.body.get('monthly_price'), '1');
    await client.callTool({ name: 'update_notification_settings', arguments: { channel: 'telegram', settings: { enabled: true, bot_token: 'x', chat_id: '1' } } });
    assert.ok(calls.at(-1)?.path.endsWith('/set_notification_settings.php'));
    assert.equal(calls.at(-1)?.body.get('channel'), 'telegram');
    const before = calls.length;
    assert.equal((await client.callTool({ name: 'update_notification_settings', arguments: { channel: 'telegram', settings: { api_key: 'x' } } })).isError, true);
    assert.equal((await client.callTool({ name: 'bulk_edit_subscriptions', arguments: { ids: [1], action: 'delete' } })).isError, true);
    assert.equal((await client.callTool({ name: 'delete_folder', arguments: { id: 1 } })).isError, true);
    assert.equal(calls.length, before);
    await client.callTool({ name: 'set_ai_settings', arguments: { ai_enabled: true, active_provider: 0, providers: [{ id: 0, ai_type: 'gemini', model: 'm', provider_api_key: 'k' }] } });
    assert.ok(calls.at(-1)?.path.endsWith('/ai/set_ai_settings.php'));
    await client.callTool({ name: 'set_subscription_paid', arguments: { id: 42, paid: false } });
    assert.ok(calls.at(-1)?.path.endsWith('/unmark_paid.php'));
    await client.callTool({ name: 'get_subscription', arguments: { id: 42 } });
    assert.ok(calls.at(-1)?.path.endsWith('/get_subscription.php'));
    await client.callTool({ name: 'get_monthly_cost', arguments: { month: 1, year: 2027 } });
    assert.equal(calls.at(-1)?.body.get('year'), '2027');
  } finally { await client.close(); http.closeAllConnections(); await new Promise<void>(resolve => http.close(() => resolve())); }
});
