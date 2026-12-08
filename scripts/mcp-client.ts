/**
 * A minimal MCP client over Streamable HTTP (protocol 2025-11-25, stateless), enough to drive an
 * eve MCP channel the way Claude Code or Cursor would: initialize, tools/list, tools/call.
 */
export class McpClient {
  private id = 0;
  private readonly url: string;
  private readonly headers: Record<string, string>;
  constructor(url: string, headers: Record<string, string> = {}) {
    this.url = url;
    this.headers = headers;
  }

  async rpc(method: string, params?: unknown): Promise<any> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
        ...this.headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, ...(params ? { params } : {}) }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`MCP ${method}: HTTP ${res.status} ${text.slice(0, 300)}`);
    const body = res.headers.get("content-type")?.includes("text/event-stream")
      ? JSON.parse(
          text
            .split("\n")
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim())
            .filter(Boolean)
            .at(-1)!,
        )
      : JSON.parse(text);
    if (body.error) throw new Error(`MCP ${method}: ${JSON.stringify(body.error)}`);
    return body.result;
  }

  initialize() {
    return this.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "rewind-mcp-run", version: "1.0.0" } });
  }

  async tools(): Promise<{ name: string; description?: string }[]> {
    return (await this.rpc("tools/list")).tools;
  }

  /** Call a tool; returns structuredContent when present, else the parsed text. */
  async call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; data: any }> {
    const r = await this.rpc("tools/call", { name, arguments: args });
    const text = (r.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    let data: any = r.structuredContent;
    if (data === undefined) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { isError: !!r.isError, data };
  }

  /** agent_start, then poll agent_get until the invocation leaves `working`. Answers nothing. */
  async runAgent(message: string, timeoutMs = 600_000): Promise<any> {
    const start = await this.call("agent_start", { message });
    if (start.isError) throw new Error(`agent_start: ${JSON.stringify(start.data)}`);
    return this.waitAgent(start.data.invocationId, timeoutMs);
  }

  async waitAgent(invocationId: string, timeoutMs = 600_000): Promise<any> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const r = await this.call("agent_get", { invocationId });
      if (r.isError) throw new Error(`agent_get: ${JSON.stringify(r.data)}`);
      if (r.data.status !== "working") return r.data;
      if (Date.now() > until) throw new Error(`invocation ${invocationId} still working after ${timeoutMs} ms`);
      await new Promise((s) => setTimeout(s, Math.max(1000, Number(r.data.pollAfterMs) || 2000)));
    }
  }
}
