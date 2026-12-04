import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { callRef, deps } from "../lib/runtime.ts";
import { sendEmail } from "../lib/write.ts";

export default defineTool({
  description:
    "Send an email. IRREVERSIBLE: email cannot be recalled or undone. A person must approve every send. Tell the person this before you call it.",
  inputSchema: z.object({
    to: z.array(z.string().email()).min(1).max(20),
    subject: z.string().min(1).max(200),
    text: z.string().min(1).max(20_000),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      `Irreversible. Cannot be undone.\nSend "${input?.subject ?? ""}" to ${(input?.to ?? []).join(", ")}?`,
  },
  async execute(input, ctx) {
    return sendEmail(await deps(), callRef(ctx), {
      tool: ctx.toolName,
      message: { to: input.to, subject: input.subject, text: input.text },
    });
  },
});
