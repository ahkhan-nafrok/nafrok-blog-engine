import {
  TransportError,
  type ModelTransport,
  type TransportRequest,
  type TransportResult,
} from "./types";

export type FakeStep =
  | { json: unknown; inputTokens?: number; outputTokens?: number; finishReason?: string }
  | { text: string; inputTokens?: number; outputTokens?: number; finishReason?: string }
  | { error: TransportError };

/**
 * Scripted transport for tests: costs nothing and never touches the network.
 * Each call consumes the next step; running out of steps fails the test loudly.
 */
export class FakeTransport implements ModelTransport {
  readonly requests: TransportRequest[] = [];
  private readonly steps: FakeStep[];

  constructor(steps: FakeStep[]) {
    this.steps = [...steps];
  }

  get remaining(): number {
    return this.steps.length;
  }

  async complete(req: TransportRequest): Promise<TransportResult> {
    this.requests.push(req);
    const step = this.steps.shift();
    if (!step) throw new Error("FakeTransport: no scripted step left for this call");
    if ("error" in step) throw step.error;
    const text = "json" in step ? JSON.stringify(step.json) : step.text;
    return {
      text,
      inputTokens: step.inputTokens ?? 100,
      outputTokens: step.outputTokens ?? 50,
      finishReason: step.finishReason ?? "stop",
    };
  }
}
