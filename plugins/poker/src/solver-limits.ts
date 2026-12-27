/** Shared timing limits for native solving. */
/** The host's ask timeout (gateway `ASK_TIMEOUT`, six seconds); one response must fit inside it. */
export const HOST_ASK_LIMIT_MS = 6000;
/** The host's tool timeout (gateway `WORKER_TIMEOUT`, two seconds) for the prompt tutor tool. */
export const HOST_TOOL_LIMIT_MS = 2000;

/** One practice response may include the end of one street and the first bet on the next. */
export const RESPONSE_BUDGET_MS = 4400;

/** Per-street caps, indexed by street (0 preflop, 1 flop, 2 turn, 3 river), inside RESPONSE_BUDGET_MS. */
export const STREET_SOLVE_LIMIT_MS = [1350, 4300, 2100, 1500] as const;

/** Don't start a solve with less than this left in the response budget. */
export const MIN_SOLVE_LEFT_MS = 250;

/** The prompt tutor's `solve-spot` tool, inside the host's two-second tool timeout. */
export const TOOL_SOLVE_LIMIT_MS = 1550;
/** The background analysis's quick solve and the learner-triggered extended flop analysis. */
export const TUTOR_SOLVE_LIMIT_MS = 5100;
export const EXTENDED_SOLVE_LIMIT_MS = 110_000;
