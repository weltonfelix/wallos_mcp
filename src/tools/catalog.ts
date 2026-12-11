import { z } from 'zod';
import type { WallosClient } from '../wallos.js';
import { atLeastOne, color, confirm, findById, httpUrl, id, orderedIds, type Register } from './common.js';

const name = z.string().trim().min(1).max(255);
const code = z.string().trim().min(2).max(10);
const symbol = z.string().trim().min(1).max(10);
const rate = z.number().finite().positive().describe('Units of this currency per one unit of the main currency.');
const email = z.union([z.string().email().max(255), z.literal('')]);

export function registerCatalogTools(tool: Register, client: WallosClient) {
  tool('get_reference_data', 'Get categories, currencies (with main_currency), payment methods, household members, and folders, with their IDs. Call before creating or filtering subscriptions.', z.object({}).strict(), 'read', async () => {
    const groups = ['categories', 'currencies', 'payment_methods', 'household', 'folders'];
    const entries = await Promise.all(groups.map(async group => [group, await client.request(`${group}/get_${group}`)]));
    return Object.fromEntries(entries);
  });

  tool('create_category', 'Create a category.', z.object({ name }).strict(), 'write',
    args => client.request('categories/set_categories', { action: 'add', name: args.name }));
  tool('update_category', 'Rename a category.', z.object({ id, name }).strict(), 'write',
    args => client.request('categories/set_categories', { action: 'edit', id: args.id, name: args.name }));
  tool('delete_category', 'Delete a category. Wallos refuses the default category and categories in use. Obtain user confirmation before supplying confirm=true.', z.object({ id, confirm }).strict(), 'destructive',
    args => client.request('categories/set_categories', { action: 'delete', id: args.id }));
  tool('sort_categories', 'Set the category display order. List category IDs in the new order, without "No category".', z.object({ ids: orderedIds }).strict(), 'write',
    args => client.request('categories/set_categories', { action: 'sort', ids: args.ids }));

  tool('create_currency', 'Add a currency. rate defaults to 1.', z.object({ name, symbol, code, rate: rate.optional() }).strict(), 'write',
    args => client.request('currencies/set_currencies', { action: 'add', ...args }));
  tool('update_currency', 'Update supplied currency fields only; omitted fields are preserved.', atLeastOne(z.object({
    id, name: name.optional(), symbol: symbol.optional(), code: code.optional(), rate: rate.optional(),
  }).strict(), ['id']), 'write', async args => {
    const current = await findById(client, 'currencies/get_currencies', 'currencies', args.id);
    return client.request('currencies/set_currencies', {
      action: 'edit', id: args.id, name: args.name ?? current.name, symbol: args.symbol ?? current.symbol, code: args.code ?? current.code, rate: args.rate,
    });
  });
  tool('delete_currency', 'Delete a currency. Wallos refuses the main currency and currencies in use. Obtain user confirmation before supplying confirm=true.', z.object({ id, confirm }).strict(), 'destructive',
    args => client.request('currencies/set_currencies', { action: 'delete', id: args.id }));

  tool('create_payment_method', 'Add a payment method. icon_url is an image Wallos downloads (see search_payment_icons).', z.object({
    name, enabled: z.boolean().optional(), icon_url: httpUrl.optional(),
  }).strict(), 'write', args => client.request('payment_methods/set_payment_methods', {
    action: 'add', name: args.name, enabled: args.enabled === undefined ? undefined : Number(args.enabled), icon_url: args.icon_url,
  }));
  tool('update_payment_method', 'Rename, enable/disable, or change the icon of a payment method. Omitted fields are preserved.', atLeastOne(z.object({
    id, name: name.optional(), enabled: z.boolean().optional(), icon_url: httpUrl.optional(),
  }).strict(), ['id']), 'write', args => client.request('payment_methods/set_payment_methods', {
    action: 'edit', id: args.id, name: args.name, enabled: args.enabled === undefined ? undefined : Number(args.enabled), icon_url: args.icon_url,
  }));
  tool('delete_payment_method', 'Delete a payment method. Wallos refuses methods in use. Obtain user confirmation before supplying confirm=true.', z.object({ id, confirm }).strict(), 'destructive',
    args => client.request('payment_methods/set_payment_methods', { action: 'delete', id: args.id }));
  tool('sort_payment_methods', 'Set the payment method display order.', z.object({ ids: orderedIds }).strict(), 'write',
    args => client.request('payment_methods/sort_payment_methods', { 'paymentMethodIds[]': args.ids }));
  tool('search_payment_icons', 'Search the web for payment method icon images to pass as icon_url.', z.object({ search: z.string().trim().min(1).max(200) }).strict(), 'read',
    args => client.request('payment_methods/search_icons', {}, { query: { search: String(args.search) }, successOptional: true, timeout: 30000 }));

  tool('create_household_member', 'Add a household member (a possible payer).', z.object({ name, email: email.optional() }).strict(), 'write',
    args => client.request('household/set_household', { action: 'add', ...args }));
  tool('update_household_member', 'Update supplied household member fields only; omitted fields are preserved. An empty email clears it.', atLeastOne(z.object({
    id, name: name.optional(), email: email.optional(),
  }).strict(), ['id']), 'write', async args => {
    const current = await findById(client, 'household/get_household', 'household', args.id);
    return client.request('household/set_household', { action: 'edit', id: args.id, name: args.name ?? current.name, email: args.email ?? current.email ?? '' });
  });
  tool('delete_household_member', 'Delete a household member. Wallos refuses the account owner and members in use. Obtain user confirmation before supplying confirm=true.', z.object({ id, confirm }).strict(), 'destructive',
    args => client.request('household/set_household', { action: 'delete', id: args.id }));

  tool('create_folder', 'Create a folder for grouping subscriptions. color defaults to #657ff1.', z.object({ name, color: color.optional() }).strict(), 'write',
    args => client.request('folders/set_folders', { action: 'add', ...args }));
  tool('update_folder', 'Rename or recolor a folder. Omitted fields are preserved.', atLeastOne(z.object({ id, name: name.optional(), color: color.optional() }).strict(), ['id']), 'write',
    args => client.request('folders/set_folders', { action: 'edit', ...args }));
  tool('delete_folder', 'Delete a folder. Its subscriptions are kept and leave the folder. Obtain user confirmation before supplying confirm=true.', z.object({ id, confirm }).strict(), 'destructive',
    args => client.request('folders/set_folders', { action: 'delete', id: args.id }));
  tool('sort_folders', 'Set the folder display order.', z.object({ ids: orderedIds }).strict(), 'write',
    args => client.request('folders/set_folders', { action: 'sort', ids: args.ids }));
}
