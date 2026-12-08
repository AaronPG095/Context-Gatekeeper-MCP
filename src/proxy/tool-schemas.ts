import { CallToolRequestParamsSchema, ToolSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { safeFragmentEnd } from '../tools/response-budget.js';

export const FETCH_TOOL_NAME = 'fetch_chunk';
const UPSTREAM_PREFIX = 'contextplane_upstream_';

export const fetchArguments = z.object({
  artifact_id: z.string(),
  query: z.string().optional(),
  line_range: z.union([z.string(), z.tuple([z.number(), z.number()])]).optional(),
  context_lines: z.number().int().min(0).optional(),
  max_lines: z.number().int().positive().optional(),
  cursor: z.string().optional(),
});

export const fetchTool: Tool = {
  name: FETCH_TOOL_NAME,
  description: 'Fetch gateway artifact lines by query or line_range. Repeat the arguments with cursor to continue.',
  inputSchema: ToolSchema.shape.inputSchema.parse(z.toJSONSchema(fetchArguments, { target: 'draft-7' })),
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

const pointerSchema = {
  type: 'object',
  properties: { artifact_id: { type: 'string' }, uri: { type: 'string' } },
  required: ['artifact_id', 'uri'],
  additionalProperties: false,
};

export function upstreamCallParams(params: unknown) {
  const parsed = CallToolRequestParamsSchema.safeParse(params);
  if (!parsed.success) return;
  const { name } = parsed.data;
  return {
    name,
    upstreamName: name.startsWith(UPSTREAM_PREFIX) ? name.slice(UPSTREAM_PREFIX.length) : name,
    arguments: parsed.data.arguments,
  };
}

function compactDescription(description: string, limit: number): string {
  const compact = description.replace(/\s+/gu, ' ').trim();
  return compact.length <= limit ? compact : compact.slice(0, safeFragmentEnd(compact, limit - 1)) + '…';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const schemaMaps = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies'];
const schemaChildren = [
  'items', 'additionalItems', 'additionalProperties', 'unevaluatedItems', 'unevaluatedProperties',
  'contains', 'propertyNames', 'not', 'if', 'then', 'else', 'contentSchema',
  'allOf', 'anyOf', 'oneOf', 'prefixItems',
];

function compactSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compactSchema);
  if (!isObject(value)) return value;
  const schema = { ...value };
  if (typeof schema.description === 'string') schema.description = compactDescription(schema.description, 160);
  for (const key of schemaMaps) {
    const map = schema[key];
    if (isObject(map)) {
      schema[key] = Object.fromEntries(Object.entries(map).map(([name, child]) => [name, compactSchema(child)]));
    }
  }
  for (const key of schemaChildren) {
    if (Object.hasOwn(schema, key)) schema[key] = compactSchema(schema[key]);
  }
  return schema;
}

export function gatewayTool(tool: Tool, shrinkSchemas: boolean): Tool {
  const { name, description, inputSchema, outputSchema } = tool;
  const exposed = { ...tool };
  if (name === FETCH_TOOL_NAME || name.startsWith(UPSTREAM_PREFIX)) exposed.name = UPSTREAM_PREFIX + name;
  if (shrinkSchemas) {
    if (description !== undefined) exposed.description = compactDescription(description, 320);
    exposed.inputSchema = compactSchema(inputSchema) as Tool['inputSchema'];
  }
  if (outputSchema) {
    const original = shrinkSchemas ? compactSchema(outputSchema) as typeof outputSchema : outputSchema;
    // Keep fragment references relative to the upstream schema inside the new union.
    const schemaId = createHash('sha256').update(JSON.stringify([name, original])).digest('hex');
    exposed.outputSchema = {
      type: 'object',
      anyOf: [{ $id: `urn:contextplane:schema:${schemaId}`, ...original }, pointerSchema],
    };
  }
  return exposed;
}
