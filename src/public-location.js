export function sanitizePublicLocation(value) {
  return String(value || "")
    .replace(/\\s*[·,]\\s*(?:possible block|match)\\s*#?\\d+\\s*/ig, "")
    .trim()
    .replace(/[·,]\\s*$/, "");
}
