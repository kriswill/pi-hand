// Independent fixture: both pending edit reviews and recall delivery must be
// invalidated by these Pi events, even if the session and branch still match.
export const expirationEvents = [
  "agent_start",
  "agent_settled",
  "session_start",
  "session_tree",
  "session_shutdown",
  "session_before_compact",
  "session_compact",
] as const;
