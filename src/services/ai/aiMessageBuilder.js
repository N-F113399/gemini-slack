export function createTextPart(text) {
  if (typeof text !== "string") throw new TypeError("AI text part must be a string");
  return Object.freeze({ type: "text", text });
}

export function createAiMessages({
  systemPrompt = "",
  history = [],
  summary = null,
  userMessage = "",
  inputParts = [],
} = {}) {
  if (!Array.isArray(history)) throw new TypeError("history must be an array");
  if (!Array.isArray(inputParts)) throw new TypeError("inputParts must be an array");

  const messages = [];
  if (systemPrompt) {
    messages.push({ role: "system", content: [createTextPart(systemPrompt)] });
    messages.push({ role: "user", content: [createTextPart(systemPrompt)] });
  }
  if (summary) messages.push({
    role: "user",
    content: [createTextPart(`Conversation Summary:\n${summary}`)],
  });

  for (const reply of history) {
    const who = reply?.role === "user" ? "User" : "Bot";
    messages.push({
      role: "user",
      content: [createTextPart(`${who}: ${reply?.text || ""}`)],
    });
  }

  messages.push({
    role: "user",
    content: [
      createTextPart(`User: ${userMessage}`),
      ...inputParts,
    ],
  });

  return messages;
}
