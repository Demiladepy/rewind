/**
 * Undo preferences as an eve memory provider. Extensions cannot add memory slots (the agent decides
 * who shares memory), so the agent declares the slot and uses this provider:
 *
 *   // agent/memory/undo-preferences.ts
 *   import { defineMemory } from "eve/memory";
 *   import { byPrincipal } from "eve/memory/scope";
 *   import { undoPreferences } from "@demilade/eve-rewind/preferences";
 *   export default defineMemory({ provider: undoPreferences(), scope: byPrincipal });
 *
 * Recall puts the person's rules into context each turn; the tools let the model save a rule the
 * person states and list them; removing a rule waits for a person. rewindPolicy reads the same rows
 * and enforces them on every write (see extension/lib/preferences.ts).
 */
import { defineMemoryProvider } from "eve/memory";
import { always } from "eve/tools/approval";
import { defineTool } from "eve/tools";
import { z } from "zod";
import { connect } from "../extension/lib/db.ts";
import { addPreference, listPreferences, preferencesText, removePreference } from "../extension/lib/preferences.ts";
import type { Db } from "../extension/lib/types.ts";

export interface UndoPreferencesOptions {
  /** Journal database. Defaults to REWIND_DATABASE_URL, then DATABASE_URL. */
  databaseUrl?: string;
}

const RECALL_ID = "rewind-undo-preferences";

export function undoPreferences(opts: UndoPreferencesOptions = {}) {
  async function db(): Promise<Db> {
    const url = opts.databaseUrl ?? (process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL);
    if (!url) throw new Error("undo preferences: set REWIND_DATABASE_URL");
    return connect(url);
  }
  return defineMemoryProvider({
    recall: {
      async "turn.started"(ctx) {
        const prefs = await listPreferences(await db(), { scopeKey: ctx.memory.scope.key });
        return { messages: [{ id: RECALL_ID, content: preferencesText(prefs) }] };
      },
    },
    async tools(ctx) {
      const scopeKey = ctx.memory.scope.key;
      const principal = ctx.session.auth?.current?.principalId ?? null;
      return {
        remember: defineTool({
          description:
            "Save a rule the person states about the agent's changes, so it holds in later conversations and is enforced on every write. " +
            "kind never_touch: writes that name `match` are refused (\"never touch the Finance sheet\" -> match \"Finance\"). " +
            "kind ask_first: such writes wait for the person's approval (\"always ask before changing priority\" -> match \"priority\"; \"always preview email\" -> match \"email\"). " +
            "`match` is the shortest distinctive text the writes will contain: an issue key, a sheet or file name, or a word from the tool's name. It is matched case-insensitively as a whole word, so ENG-1 does not catch ENG-12. Save only what the person asked for in their own words.",
          inputSchema: z.object({
            kind: z.enum(["never_touch", "ask_first"]),
            match: z.string().min(2).max(120),
            note: z.string().max(200).optional().describe("The person's words, briefly."),
          }),
          async execute({ kind, match, note }) {
            if (!principal) return { saved: false, reason: "No signed-in person to save this for." };
            const { preference, created } = await addPreference(await db(), { scopeKey, principal, kind, match, note });
            return { saved: true, alreadySaved: !created, id: preference.id, kind: preference.kind, match: preference.match };
          },
        }),
        list: defineTool({
          description: "List this person's saved undo preferences, with their ids.",
          inputSchema: z.object({}),
          async execute() {
            const prefs = await listPreferences(await db(), { scopeKey });
            return { preferences: prefs.map((p) => ({ id: p.id, kind: p.kind, match: p.match, note: p.note })) };
          },
        }),
        forget: defineTool({
          description: "Remove one saved undo preference by its id. A person approves first: removing a rule lifts a safeguard.",
          inputSchema: z.object({ id: z.string() }),
          approval: {
            request: always(),
            prompt: ({ input }) => `Remove undo preference ${input.id}? The agent will no longer be held to it.`,
          },
          async execute({ id }) {
            const removed = await removePreference(await db(), scopeKey, id);
            return removed ? { removed: true, kind: removed.kind, match: removed.match } : { removed: false, reason: "No such preference for this person." };
          },
        }),
      };
    },
  });
}

export { listPreferences, rulesFor, type Preference, type PreferenceKind } from "../extension/lib/preferences.ts";
