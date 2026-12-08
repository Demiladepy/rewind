import rewind from "@demilade/eve-rewind";
import { REWIND_CONFIG } from "../../../../lib/rewind-config";

// The same Rewind as the root agent, so the subagent's changes land in the same journal.
export default rewind(REWIND_CONFIG);
