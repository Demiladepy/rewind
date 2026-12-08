import rewind from "@demilade/eve-rewind";
import { REWIND_CONFIG } from "../../lib/rewind-config";

// What Rewind journals and undoes for this agent: see lib/rewind-config.ts.
export default rewind(REWIND_CONFIG);
