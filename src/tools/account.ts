import { z } from 'zod';
import type { WallosClient } from '../wallos.js';
import { atLeastOne, color, date, flagsToStrings, httpUrl, id, type Register } from './common.js';

const onOff = z.boolean();
const channels = ['discord', 'email', 'gotify', 'mattermost', 'ntfy', 'push', 'pushover', 'pushplus', 'serverchan', 'telegram', 'webhook'] as const;
const channelFields = 'Fields per channel — general: days, period_summary_at_period_start; discord: enabled, url, bot_username, bot_avatar; '
  + 'email: enabled, smtpaddress, smtpport, encryption, smtpusername, smtppassword, fromemail, otheremails; gotify: enabled, gotify_url, token, ignore_ssl; '
  + 'mattermost: enabled, webhook_url, bot_username, bot_icon_emoji; ntfy: enabled, host, topic, headers, ignore_ssl; push: enabled; '
  + 'pushover: enabled, user_key, token; pushplus: enabled, token; serverchan: enabled, sendkey; telegram: enabled, bot_token, chat_id; '
  + 'webhook: enabled, webhook_url, headers, payload, cancelation_payload, ignore_ssl.';
const settingValue = z.union([z.string().max(20000), z.number().finite(), z.boolean()]);
const channelSettings = z.record(z.string().regex(/^[a-z_]{1,40}$/), settingValue)
  .refine(value => !Object.keys(value).some(key => ['channel', 'api_key', 'apikey'].includes(key.toLowerCase())), 'Do not include channel or api_key here');

export function registerAccountTools(tool: Register, client: WallosClient) {
  tool('get_version', 'Get the Wallos version running.', z.object({}).strict(), 'read', () => client.request('status/version'));

  tool('get_settings', 'Get display settings (theme, monthly prices, currency conversion, hidden/disabled handling, custom colors and CSS).', z.object({}).strict(), 'read',
    () => client.request('settings/get_settings'));
  tool('update_settings', 'Update supplied display settings only.', atLeastOne(z.object({
    dark_theme: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional().describe('0 light, 1 dark, 2 automatic'),
    color_theme: z.enum(['blue', 'green', 'red', 'yellow', 'purple', 'custom']).optional(),
    monthly_price: onOff.optional(), convert_currency: onOff.optional(), show_original_price: onOff.optional(),
    mobile_nav: onOff.optional(), show_subscription_progress: onOff.optional(), week_starts_sunday: onOff.optional(),
    upcoming_payments_limit: z.union([z.literal(3), z.literal(5), z.literal(10), z.literal(20)]).optional(),
    disabled_to_bottom: onOff.optional(), hide_disabled: onOff.optional(), remove_background: onOff.optional(), square_icons: onOff.optional(),
    main_color: color.optional(), accent_color: color.optional(), hover_color: color.optional(),
    css: z.string().max(50000).optional().describe('Custom CSS for the web interface.'),
    reset_custom_colors: z.literal(true).optional(),
  }).strict()), 'write', args => client.request('settings/set_settings', flagsToStrings(args)));

  tool('get_user_profile', 'Get the account profile: username, email, main currency, language, avatar, budget, and 2FA status. Secrets are masked.', z.object({}).strict(), 'read',
    () => client.request('users/get_user'));
  tool('update_profile', 'Update first/last name, language code, main currency, or avatar (a value from the avatars list). Email and password changes need the web interface.', atLeastOne(z.object({
    firstname: z.string().max(255).optional(), lastname: z.string().max(255).optional(),
    language: z.string().regex(/^[a-z]{2}(_[a-z]{2,4})?$/i).optional().describe('Wallos language code, e.g. en, pt, pt_br.'),
    main_currency: id.optional(), avatar: z.string().max(500).optional(),
  }).strict()), 'write', args => client.request('users/set_profile', args));
  tool('set_budget', 'Update the monthly budget and/or the budget period. Only supplied fields change.', atLeastOne(z.object({
    monthly_budget: z.number().finite().nonnegative().optional(),
    period_budget: z.number().finite().nonnegative().optional(),
    budget_period_type: z.enum(['weekly', 'fortnightly', 'semimonthly', 'monthly']).optional(),
    budget_period_anchor_date: date.optional(),
    budget_period_second_day: z.number().int().min(1).max(31).optional().describe('Semimonthly only; 31 means the last day.'),
    use_custom_period: onOff.optional().describe('Frame statistics by this period instead of calendar months.'),
  }).strict()), 'write', args => client.request('users/set_budget', flagsToStrings(args)));

  tool('get_notification_settings', 'Get notification settings: general reminder days and each configured channel. Secrets are masked.', z.object({}).strict(), 'read',
    () => client.request('notifications/get_notification_settings'));
  tool('update_notification_settings', `Save one notification channel. Send every field of that channel (masked secrets must be re-entered), or just {"enabled": true|false} to switch a saved channel. ${channelFields}`, z.object({
    channel: z.enum(['general', ...channels]), settings: channelSettings,
  }).strict(), 'write', args => client.request('notifications/set_notification_settings', { ...(args.settings as object), channel: args.channel }, { json: true, timeout: 30000 }));
  tool('test_notification', `Send a test notification with the given channel settings, without saving them. ${channelFields}`, z.object({
    channel: z.enum(channels), settings: channelSettings,
  }).strict(), 'write', args => client.request('notifications/test_notification', { ...(args.settings as object), channel: args.channel }, { json: true, timeout: 30000 }));

  tool('get_exchange_rate_settings', 'Get the exchange-rate provider configuration (0 Fixer.io, 1 APILayer, 2 Frankfurter, 3 AllRatesToday).', z.object({}).strict(), 'read',
    () => client.request('fixer/get_fixer'));
  tool('set_exchange_rate_provider', 'Choose the exchange-rate provider. Providers 0 (Fixer.io) and 1 (APILayer) need provider_api_key; 2 (Frankfurter) and 3 (AllRatesToday) need none.', z.object({
    provider: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
    provider_api_key: z.string().max(200).optional().describe('The exchange-rate service key, not the Wallos key.'),
  }).strict(), 'write', args => client.request('fixer/set_fixer', { provider: args.provider, fixer_api_key: args.provider_api_key }));
  tool('update_exchange_rates', 'Fetch today’s exchange rates from the configured provider now.', z.object({}).strict(), 'write',
    () => client.request('currencies/update_rates', {}, { timeout: 60000 }));
  tool('get_exchange_rate_usage', 'Get used/total requests of an APILayer plan, as noted at the last rate update. Fails for other providers.', z.object({}).strict(), 'read',
    () => client.request('fixer/get_usage'));

  tool('get_ai_settings', 'Get AI recommendation providers (keys masked), schedule, and the current savings recommendations.', z.object({}).strict(), 'read',
    () => client.request('ai/get_ai'));
  tool('set_ai_settings', 'Replace the whole AI provider list. Use id from get_ai_settings for saved providers (0 for new). Omit provider_api_key on a saved provider to keep its key.', z.object({
    ai_enabled: z.boolean(),
    ai_run_schedule: z.enum(['manual', 'weekly', 'monthly']).optional(),
    active_provider: z.number().int().nonnegative().optional().describe('Index in providers of the one to use.'),
    providers: z.array(z.object({
      id: z.number().int().nonnegative(),
      ai_type: z.enum(['chatgpt', 'gemini', 'openrouter', 'ollama', 'openai-compatible']),
      model: z.string().trim().min(1).max(200),
      provider_api_key: z.string().max(500).optional(),
      ollama_host: httpUrl.optional().describe('For ollama and openai-compatible.'),
    }).strict()).max(20),
  }).strict(), 'write', args => client.request('ai/set_ai_settings', {
    ai_enabled: args.ai_enabled, ai_run_schedule: args.ai_run_schedule, active_provider: args.active_provider,
    providers: (args.providers as Record<string, unknown>[]).map(({ provider_api_key: key, ...provider }) => ({ ...provider, ...(key === undefined ? {} : { api_key: key }) })),
  }, { json: true }));
  tool('generate_ai_recommendations', 'Ask the configured AI provider for new savings recommendations. Can take minutes and may outlast the MCP client’s timeout; check get_ai_settings afterwards.', z.object({}).strict(), 'write',
    () => client.request('ai/generate_recommendations', {}, { json: true, timeout: 300000 }));
  tool('delete_ai_recommendation', 'Dismiss (delete) one AI recommendation by ID.', z.object({ id }).strict(), 'destructive',
    args => client.request('ai/delete_recommendation', { id: args.id }, { json: true }));

  tool('export_data', 'Export the account’s records (subscriptions, currencies, categories, payment methods, household, folders, budgets) as Wallos’s JSON export document, without logo images.', z.object({}).strict(), 'read',
    () => client.request('data/export_data', { images: 0 }, { maxBytes: 10 * 1024 * 1024, timeout: 60000 }));
}
