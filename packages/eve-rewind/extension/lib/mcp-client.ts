/**
 * A small MCP client (Streamable HTTP), for Rewind's own reads and restores through the same MCP
 * server an eve MCP connection uses. Handles the session header, JSON or SSE answers, and a
 * session that expired (re-initialises once).
 */
export interface McpServerConfig {
  url: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

export interface McpToolResult {
  isError: boolean;
  /** structuredContent, else the text content parsed as JSON when it is JSON, else the text. */
  data: unknown;
  text: string;
}

const PROTOCOL = "2025-06-18";

export class McpHttpClient {
  private session: string | null = null;
  private ready: Promise<void> | null = null;
  private id = 0;
  private readonly c: McpServerConfig;
  constructor(c: McpServerConfig) {
    this.c = c;
  }

  private async post(body: unknown): Promise<{ status: number; json: any; session: string | null }> {
    const res = await (this.c.fetch ?? fetch)(this.c.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL,
        ...(this.session ? { "mcp-session-id": this.session } : {}),
        ...this.c.headers,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    if (text) {
      const sse = res.headers.get("content-type")?.includes("text/event-stream");
      const payload = sse
        ? text
            .split("\n")
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim())
            .filter(Boolean)
            .at(-1)
        : text;
      try {
        json = payload ? JSON.parse(payload) : null;
      } catch {
        json = null;
      }
    }
    return { status: res.status, json, session: res.headers.get("mcp-session-id") };
  }

  private init(): Promise<void> {
    this.ready ??= (async () => {
      this.session = null;
      const r = await this.post({
        jsonrpc: "2.0",
        id: ++this.id,
        method: "initialize",
        params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "eve-rewind", version: "1" } },
      });
      if (r.status >= 400 || r.json?.error) throw new Error(`MCP initialize ${this.c.url}: HTTP ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
      this.session = r.session;
      await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    })();
    this.ready.catch(() => (this.ready = null));
    return this.ready;
  }

  async request(method: string, params: unknown, retry = true): Promise<any> {
    await this.init();
    const r = await this.post({ jsonrpc: "2.0", id: ++this.id, method, params });
    if ((r.status === 404 || r.status === 400) && retry && this.session) {
      this.ready = null; // the server dropped the session: start a new one, once
      return this.request(method, params, false);
    }
    if (r.status >= 400) throw new Error(`MCP ${method}: HTTP ${r.status}`);
    if (r.json?.error) throw new Error(`MCP ${method}: ${JSON.stringify(r.json.error).slice(0, 300)}`);
    return r.json?.result;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    const r = await this.request("tools/call", { name, arguments: args });
    const text = ((r?.content ?? []) as any[])
      .filter((c) => c.type === "text")
      .map((c) => c.text as string)
      .join("\n");
    let data: unknown = r?.structuredContent;
    if (data === undefined) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { isError: !!r?.isError, data, text };
  }

  async listTools(): Promise<{ name: string; inputSchema?: unknown; annotations?: Record<string, unknown> }[]> {
    return (await this.request("tools/list", {}))?.tools ?? [];
  }
}
