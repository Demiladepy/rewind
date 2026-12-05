import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { createRecordOf, deleteRecord, findRecords, getRecord, recordTypes, typeGuide, updateRecord } from "../lib/record-tools.ts";
import { callRef, config, deps } from "../lib/runtime.ts";

/**
 * Generic tools for everyday records (calendar, mail, sheets, files, notes). Present only when the
 * mount configures some. Every write goes through Rewind's record engine: journalled before the
 * call, read back after, undoable with conflict checks, and planned instead of made in preview.
 */
export default defineDynamic(() => {
  const types = recordTypes(config());
  if (types.length === 0) return null;
  const names = types.map((t) => t.type) as [string, ...string[]];
  const type = z.enum(names).describe("Record type, system/kind");
  const guide = typeGuide(types);
  const creatable = types.filter((t) => t.canCreate).map((t) => t.type);
  const deletable = types.filter((t) => t.canDelete).map((t) => t.type);
  return {
    find_records: defineTool({
      description: `Find records by free text (title, sender, name...). Read-only. Types:\n${guide}`,
      inputSchema: z.object({ type, query: z.string().optional(), limit: z.number().int().min(1).max(50).default(20) }),
      async execute(i) {
        return findRecords(await deps(), i.type, i.query, i.limit);
      },
    }),
    get_record: defineTool({
      description: "Read one record's current fields. Read-only.",
      inputSchema: z.object({ type, id: z.string() }),
      async execute(i) {
        return getRecord(await deps(), i.type, i.id);
      },
    }),
    update_record: defineTool({
      description:
        "Change some fields of a record (move an event, relabel or archive a thread, rename or move a file, edit cells, retitle a note). Only the fields given change. Reversible: Rewind records the before-state and can put it back. Lists (attendees, labels, tags) are replaced whole: send the full new list.",
      inputSchema: z.object({ type, id: z.string(), fields: z.record(z.string(), z.unknown()).describe("Field → new value") }),
      async execute(i, ctx) {
        return updateRecord(await deps(), callRef(ctx), ctx.toolName, i.type, i.id, i.fields);
      },
    }),
    ...(creatable.length && {
      create_record: defineTool({
        description: `Create a record. Compensable: undo removes it (cancels, trashes or archives), unless someone has worked on it since. Creatable types: ${creatable.join(", ")}.`,
        inputSchema: z.object({ type, fields: z.record(z.string(), z.unknown()) }),
        async execute(i, ctx) {
          return createRecordOf(await deps(), callRef(ctx), ctx.toolName, i.type, i.fields);
        },
      }),
    }),
    ...(deletable.length && {
      delete_record: defineTool({
        description: `Delete a record: cancel an event, trash a thread or file, archive a note. Reversible: it goes to the system's trash and undo brings it back. Deletable types: ${deletable.join(", ")}.`,
        inputSchema: z.object({ type, id: z.string() }),
        async execute(i, ctx) {
          return deleteRecord(await deps(), callRef(ctx), ctx.toolName, i.type, i.id);
        },
      }),
    }),
  };
});
