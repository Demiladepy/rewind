import { undoPreferences } from "@demilade/eve-rewind/preferences";
import { defineMemory } from "eve/memory";
import { byPrincipal } from "eve/memory/scope";
import { DATABASE_URL } from "../../lib/database";

// Undo preferences: rules a person states once ("never touch ENG-1", "always ask before changing
// priority") and the agent is held to in every later conversation. Recalled each turn and enforced
// by rewindPolicy (agent.ts) on every write; one set per signed-in person.
export default defineMemory({
  description: "Rules this person set about which changes the agent may make without asking, or at all.",
  provider: undoPreferences({ databaseUrl: DATABASE_URL }),
  scope: byPrincipal,
});
