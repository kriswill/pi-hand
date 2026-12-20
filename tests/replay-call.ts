export function replayCall(
  id: string,
  command: { command: string; description: string },
) {
  return {
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id,
        type: "function",
        function: { name: "bash", arguments: JSON.stringify(command) },
      },
    ],
  };
}
