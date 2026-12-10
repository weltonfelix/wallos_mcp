import { z } from 'zod';
import type { WallosClient } from '../wallos.js';
import { confirm, date, flag, httpUrl, id, type Register } from './common.js';

const idList = z.union([id, z.array(id).min(1).max(50)]);
const filterIds = z.array(id).min(1).max(100).optional();
const fields = {
  name: z.string().trim().min(1).max(255),
  price: z.number().finite().nonnegative().describe('Price per payment, not normalized to a month.'),
  currency_id: id,
  frequency: id.describe('Number of cycle units between payments (1 for one-time).'),
  cycle: z.number().int().min(1).max(5).describe('1=days, 2=weeks, 3=months, 4=years, 5=one-time purchase'),
  next_payment: date,
  start_date: date.optional(),
  auto_renew: flag.optional().describe('1 renews automatically; 0 needs renew_subscription after each payment.'),
  payment_method_id: id.optional(),
  payer_user_id: idList.optional().describe('Household member ID, or several for a shared subscription; the first is the primary payer.'),
  category_id: idList.optional().describe('Category ID, or several; the first is the primary category.'),
  folder_id: id.optional(),
  notes: z.string().max(10000).optional().describe('Markdown supported.'),
  url: z.union([z.string().url(), z.literal('')]).optional(),
  logo_url: httpUrl.optional().describe('Image URL that Wallos downloads as the logo (see search_logos).'),
  notify: flag.optional(),
  notify_days_before: z.number().int().min(-1).max(366).optional().describe('-1 uses the account default.'),
  inactive: flag.optional(),
  cancellation_date: date.optional(),
  replacement_subscription_id: id.optional(),
};
const create = z.object(fields).strict();
const update = create.partial().extend({
  id,
  payment_method_id: id.nullable().optional(), payer_user_id: idList.nullable().optional(),
  category_id: idList.nullable().optional(), folder_id: id.nullable().optional(),
  cancellation_date: date.nullable().optional(),
  notify_days_before: z.number().int().min(-1).max(366).nullable().optional(),
  replacement_subscription_id: id.nullable().optional(),
  remove_logo: z.literal(true).optional().describe('Remove the current logo (ignored when logo_url is given).'),
}).strict().refine(value => Object.keys(value).length > 1, 'Supply at least one field to update');

function subscriptionFields(args: Record<string, unknown>) {
  const { remove_logo: removeLogo, ...rest } = args;
  return { ...rest, ...(removeLogo ? { remove_logo: 1 } : {}) };
}

export function registerSubscriptionTools(tool: Register, client: WallosClient) {
  tool('list_subscriptions', 'List subscriptions. Filter by member/category/payment method IDs; state 0 is active, 1 inactive. all_users (administrator only) lists every account’s subscriptions.', z.object({
    member: filterIds, category: filterIds, payment: filterIds, state: flag.optional(),
    sort: z.enum(['name', 'id', 'next_payment', 'price', 'payer_user_id', 'category_id', 'payment_method_id', 'inactive', 'alphanumeric']).optional(),
    convert_currency: z.boolean().optional(), disabled_to_bottom: z.boolean().optional(), all_users: z.literal(true).optional(),
  }).strict(), 'read', ({ all_users: allUsers, ...args }) => client.request('subscriptions/get_subscriptions', {
    ...args, ...(allUsers ? { 'all-user-subscription': 1 } : {}),
  }));
  tool('get_subscription', 'Get one subscription by ID, including category, payer, and payment method names.', z.object({ id, convert_currency: z.boolean().optional() }).strict(), 'read',
    args => client.request('subscriptions/get_subscription', args));
  tool('create_subscription', 'Create a subscription. Use get_reference_data for IDs. Dates are YYYY-MM-DD; price is per payment. For a one-time purchase use cycle 5 and frequency 1.', create, 'write',
    args => client.request('subscriptions/set_subscriptions', { ...subscriptionFields(args), action: 'add' }));
  tool('update_subscription', 'Update supplied fields only; omitted fields are preserved. Null clears nullable fields; empty strings clear notes and URL. Flags use 0/1.', update, 'write',
    args => client.request('subscriptions/set_subscriptions', { ...subscriptionFields(args), action: 'edit' }));
  tool('delete_subscription', 'Permanently delete a subscription from Wallos (not at the provider). Obtain user confirmation before supplying confirm=true.', z.object({ id, confirm }).strict(), 'destructive',
    args => client.request('subscriptions/set_subscriptions', { id: args.id, action: 'delete' }));
  tool('clone_subscription', 'Duplicate a subscription. Returns the new subscriptionId.', z.object({ id }).strict(), 'write',
    args => client.request('subscriptions/clone', { id: args.id }));
  tool('renew_subscription', 'Advance the next payment date of a manually renewed (auto_renew=0) recurring subscription by one period.', z.object({ id }).strict(), 'write',
    args => client.request('subscriptions/renew', { id: args.id }));
  tool('set_subscription_paid', 'Mark (paid=true) or unmark (paid=false) a subscription as paid for its current billing cycle. Not available for one-time purchases.', z.object({ id, paid: z.boolean() }).strict(), 'write',
    args => client.request(args.paid ? 'subscriptions/mark_paid' : 'subscriptions/unmark_paid', { id: args.id }));
  tool('bulk_edit_subscriptions', 'Apply one change to several subscriptions at once. value is the days (-1 to 180) for set_notify_days or the ID for set_category/set_payment_method. delete requires confirm=true. The whole request fails if any ID is not yours.', z.object({
    ids: z.array(id).min(1).max(500),
    action: z.enum(['enable_notifications', 'disable_notifications', 'set_notify_days', 'set_category', 'set_payment_method', 'delete']),
    value: z.number().int().min(-1).optional(),
    confirm: z.literal(true).optional(),
  }).strict().superRefine((value, context) => {
    if (['set_notify_days', 'set_category', 'set_payment_method'].includes(value.action) && value.value === undefined) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'This action needs value.', path: ['value'] });
    }
    if (value.action === 'delete' && value.confirm !== true) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Deleting requires confirm=true after user confirmation.', path: ['confirm'] });
    }
  }), 'destructive', ({ confirm: _confirm, ...args }) => client.request('subscriptions/bulk_edit', args));
  tool('get_monthly_cost', 'Get Wallos’s cost estimate for a month in the main currency. Preserve exchange-rate warnings in notes.', z.object({ month: z.number().int().min(1).max(12), year: z.number().int().min(1900).max(9999) }).strict(), 'read',
    args => client.request('subscriptions/get_monthly_cost', args));
  tool('get_period_budget', 'Get the budget period containing reference_date (default today): budget, projected spend, remaining amount, and whether it is over budget.', z.object({ reference_date: date.optional() }).strict(), 'read',
    args => client.request('subscriptions/get_period_budget', args));
  tool('search_logos', 'Search the web or icon libraries for subscription logo images. Pass a chosen image URL as logo_url to create_subscription or update_subscription.', z.object({
    search: z.string().trim().min(1).max(200),
    source: z.enum(['web', 'duckduckgo', 'brave', 'icons', 'selfhst', 'dashboardicons', 'google']).optional().describe('google needs a SerpAPI key configured in Wallos.'),
  }).strict(), 'read', args => client.request('logos/search_logos', {}, {
    query: { search: String(args.search), source: args.source as string | undefined }, successOptional: true, timeout: 30000,
  }));
}
