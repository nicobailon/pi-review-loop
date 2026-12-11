import { expect, mock, test } from "bun:test";

const schema = () => ({});
mock.module("@sinclair/typebox", () => ({
  Type: { Object: schema, Optional: schema, Boolean: schema, Number: schema, String: schema },
}));

mock.module("../settings.js", () => ({
  getReviewPrompt: () => "Fixture prompt",
  loadSettings: () => ({
    maxIterations: 7,
    autoTrigger: false,
    freshContext: false,
    triggerPatterns: [],
    exitPatterns: [],
    issuesFixedPatterns: [],
    reviewPromptConfig: { type: "inline", value: "Fixture prompt" },
  }),
}));

const { default: install } = await import("../index.ts");
const staleError = () =>
  new Error("This extension ctx is stale after session replacement or reload. Do not use a captured context.");

function harness() {
  const handlers: Record<string, (event: unknown, ctx: unknown) => Promise<unknown>> = {};
  const commands: Record<string, { handler: (args: string, ctx: unknown) => Promise<unknown> }> = {};
  const send = mock(() => {});
  const ui = { setStatus: mock(() => {}), notify: mock(() => {}) };
  install({
    on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<unknown>) => {
      handlers[name] = handler;
    },
    registerCommand: (name: string, command: (typeof commands)[string]) => {
      commands[name] = command;
    },
    registerTool: () => {},
    sendUserMessage: send,
  } as unknown as Parameters<typeof install>[0]);
  return {
    start: (ctx: unknown) => handlers.session_start({}, ctx),
    activate: () => commands["review-start"].handler("", { ui }),
    send,
    ui,
  };
}

test("a stale hasUI getter does not stop the next session from activating", async () => {
  const { start, activate, send, ui } = harness();
  await activate();
  await start({ get hasUI() { throw staleError(); } });
  await start({ hasUI: true, ui });
  expect(ui.setStatus).toHaveBeenLastCalledWith("review-loop", undefined);
  await activate();
  expect(send).toHaveBeenCalledTimes(2);
});

test("a stale UI status update is safely skipped", async () => {
  const { start } = harness();
  await start({ hasUI: true, ui: { setStatus() { throw staleError(); } } });
});

test("a fresh headless session never touches UI", async () => {
  const { start } = harness();
  await start({ hasUI: false, get ui() { throw new Error("headless UI touched"); } });
});

test("an unrelated status error is still reported", async () => {
  const { start } = harness();
  const failure = new Error("Unexpected UI failure");
  await expect(start({ hasUI: true, ui: { setStatus() { throw failure; } } })).rejects.toBe(failure);
});
