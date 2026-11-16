/** The terminal output as JSON when it is JSON (most AWS CLI output), otherwise null. */
export function parseOutput(output: string): unknown {
  const text = output.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
