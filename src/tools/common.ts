import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { WallosClient, WallosError } from '../wallos.js';

export const id = z.number().int().positive();
export const flag = z.union([z.literal(0), z.literal(1)]);
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Expected a valid YYYY-MM-DD date');
export const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #rrggbb');
export const confirm = z.literal(true).describe('Must be true; obtain user confirmation first.');
export const orderedIds = z.array(id).min(1).max(500);
export const httpUrl = z.string().url().max(2048).refine(value => /^https?:\/\//i.test(value), 'Expected an HTTP(S) URL');

/** read: no side effects; write: changes data; destructive: deletes or overwrites data. */
export type Kind = 'read' | 'write' | 'destructive';
export type Run = (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
export type Register = (name: string, description: string, schema: z.ZodTypeAny, kind: Kind, run: Run) => void;

/**
 * Returns the object schema under any refine/superRefine wrappers. The MCP SDK publishes an empty
 * inputSchema for wrapped (ZodEffects) schemas, so clients lose every field type; the object is
 * advertised instead and the wrapped schema is checked inside the handler.
 */
export function objectSchema(schema: z.ZodTypeAny): z.AnyZodObject {
  let current = schema;
  while (current instanceof z.ZodEffects) current = current.innerType();
  if (!(current instanceof z.ZodObject)) throw new TypeError('Tool input schemas must be Zod objects.');
  return current;
}

function invalidArguments(error: z.ZodError): CallToolResult {
  const issues = error.issues.map(issue => (issue.path.length ? `${issue.path.join('.')}: ` : '') + issue.message);
  return { isError: true, content: [{ type: 'text', text: `Invalid arguments: ${issues.join('; ')}` }] };
}

export function registrar(server: McpServer): Register {
  return (name, description, schema, kind, run) => {
    const advertised = objectSchema(schema);
    server.registerTool(name, {
      description,
      inputSchema: advertised,
      annotations: { readOnlyHint: kind === 'read', destructiveHint: kind === 'destructive', idempotentHint: kind === 'read', openWorldHint: true },
    }, async (input: Record<string, unknown>): Promise<CallToolResult> => {
      let args = input;
      if (advertised !== schema) {
        const parsed = schema.safeParse(input);
        if (!parsed.success) return invalidArguments(parsed.error);
        args = parsed.data as Record<string, unknown>;
      }
      try {
        const data = await run(args);
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error instanceof WallosError ? error.message : 'Tool execution failed.' }] };
      }
    });
  };
}

/** Requires at least one key besides the listed identifying keys. */
export function atLeastOne<T extends z.ZodTypeAny>(schema: T, except: string[] = []) {
  return schema.refine(value => Object.keys(value as object).some(key => !except.includes(key)), 'Supply at least one field to change');
}

/** Converts 0/1 flags and booleans to the '0'/'1' strings Wallos settings endpoints expect. */
export function flagsToStrings(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, typeof value === 'boolean' ? (value ? '1' : '0') : value]));
}

/** Finds one record by ID in a Wallos list response, or fails. */
export async function findById(client: WallosClient, endpoint: string, list: string, recordId: unknown) {
  const data = await client.request(endpoint);
  const records = Array.isArray(data[list]) ? data[list] as Record<string, unknown>[] : [];
  const record = records.find(item => Number(item.id) === recordId);
  if (!record) throw new WallosError(`No ${list.replace(/_/g, ' ')} entry with ID ${String(recordId)} belongs to this account.`);
  return record;
}
