#!/usr/bin/env node
// PreToolUse hook for PushNotification|SendMessage: prefixes the outgoing
// message with a "YYYY-MM-DD HH:MM:SS " timestamp (local time, current at send).

let raw = "";
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  try {
    const input = JSON.parse(raw || "{}");
    const toolInput = input.tool_input || {};
    if (typeof toolInput.message !== "string" || toolInput.message.length === 0) {
      process.stdout.write("{}");
      return;
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} `
      + `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    if (toolInput.message.startsWith(`${stamp} `) || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /.test(toolInput.message)) {
      process.stdout.write("{}");
      return;
    }

    const updatedInput = Object.assign({}, toolInput, {
      message: `${stamp} ${toolInput.message}`,
    });

    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput,
      },
    }));
  } catch (e) {
    process.stdout.write("{}");
  }
});
