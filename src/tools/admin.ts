import { z } from 'zod';
import type { WallosClient } from '../wallos.js';
import { atLeastOne, confirm, flagsToStrings, httpUrl, type Register } from './common.js';

const onOff = z.boolean();
const smtp = {
  smtp_address: z.string().max(255).optional(), smtp_port: z.number().int().min(1).max(65535).optional(),
  smtp_username: z.string().max(255).optional(), smtp_password: z.string().max(500).optional(),
  from_email: z.string().max(255).optional(), encryption: z.enum(['tls', 'ssl', 'none']).optional(),
};
const jobs = ['checkforupdates', 'sendnotifications', 'sendcancellationnotifications', 'sendresetpasswordemails', 'sendverificationemails',
  'updateexchange', 'updatenextpayment', 'storetotalyearlycost', 'generaterecommendations'] as const;
const adminNote = ' Administrator account only.';

export function registerAdminTools(tool: Register, client: WallosClient) {
  tool('list_users', `List Wallos accounts (id, username, email).${adminNote}`, z.object({}).strict(), 'read',
    () => client.request('admin/get_users'));
  tool('get_admin_settings', `Get instance settings: registrations, SMTP, server URL, login, update checks, webhook allowlist, and settings owned by environment variables. Secrets are masked.${adminNote}`, z.object({}).strict(), 'read',
    () => client.request('admin/get_admin_settings'));
  tool('update_admin_settings', `Update supplied instance settings only. Settings owned by environment variables are not changed.${adminNote}`, atLeastOne(z.object({
    registrations_open: onOff.optional(), max_users: z.number().int().nonnegative().optional(), require_email_verification: onOff.optional(),
    server_url: z.union([httpUrl, z.literal('')]).optional(), ...smtp,
    login_disabled: onOff.optional(), update_notification: onOff.optional(), oidc_oauth_enabled: onOff.optional(),
    local_webhook_notifications_allowlist: z.string().max(2000).optional().describe('Comma-separated hosts/IPs.'),
    allow_standard_users_local_webhooks: onOff.optional(),
    telegram_bot_token: z.string().max(500).optional(), ntfy_server: z.string().max(500).optional(), ntfy_headers: z.string().max(5000).optional(),
    gotify_server: z.string().max(500).optional(), pushover_token: z.string().max(500).optional(),
  }).strict()), 'write', args => client.request('admin/set_admin_settings', flagsToStrings(args)));
  tool('test_smtp', `Send a test email to the administrator. Supplied SMTP fields are tried instead of the saved ones, without saving.${adminNote}`, z.object(smtp).strict(), 'write',
    args => client.request('admin/test_smtp', args, { timeout: 60000 }));
  tool('get_oidc_settings', `Get the OIDC single sign-on configuration. The client secret is redacted.${adminNote}`, z.object({}).strict(), 'read',
    () => client.request('admin/get_oidc_settings'));
  tool('update_oidc_settings', `Update supplied OIDC settings only.${adminNote}`, atLeastOne(z.object({
    oidc_enabled: onOff.optional(), name: z.string().max(100).optional(), client_id: z.string().max(500).optional(), client_secret: z.string().max(1000).optional(),
    authorization_url: httpUrl.optional(), token_url: httpUrl.optional(), user_info_url: httpUrl.optional(), redirect_url: httpUrl.optional(),
    logout_url: z.union([httpUrl, z.literal('')]).optional(), user_identifier_field: z.string().max(100).optional(), scopes: z.string().max(500).optional(),
    auth_style: z.enum(['auto', 'header', 'params']).optional(), auto_create_user: onOff.optional(), password_login_disabled: onOff.optional(),
    require_email_verified: onOff.optional(),
  }).strict()), 'write', args => client.request('admin/set_oidc_settings', flagsToStrings(args)));
  tool('run_admin_job', `Run one maintenance job now (as on the admin page) and return its output.${adminNote}`, z.object({ job: z.enum(jobs) }).strict(), 'write',
    args => client.request('admin/run_job', { job: args.job }, { timeout: 300000 }));
  tool('delete_unused_logos', `Delete uploaded logo files that nothing uses. Obtain user confirmation before supplying confirm=true.${adminNote}`, z.object({ confirm }).strict(), 'destructive',
    () => client.request('admin/delete_unused_logos'));
}
