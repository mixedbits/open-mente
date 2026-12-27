/** Keep incomplete answers out of the grader, including edits after a valid response. */
export function response(winner: boolean, text: string) {
  const trimmed = text.trim();
  return (winner ? /^(a|b|tie)$/i : /^(0|[1-9]\d{0,9})$/).test(trimmed) ? trimmed : "";
}
