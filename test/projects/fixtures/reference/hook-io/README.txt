Claude Code 2.1.328, taken by a throwaway project hook in a temp folder (headless 'claude -p --model haiku').
*.input.json: what the hook gets on stdin (paths scrubbed).
Outputs that worked:
  SessionStart:      {"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"..."}}, exit 0
  PreToolUse deny:   {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}, exit 0
                     or exit 2 with the reason on stderr
  UserPromptSubmit:  {"decision":"block","reason":"..."}, exit 0  -> user sees 'UserPromptSubmit operation blocked by hook: <reason>  Original prompt: <prompt>'
