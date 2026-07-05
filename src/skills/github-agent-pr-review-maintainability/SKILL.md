# GitHub Agent Maintainability Review

Use this skill when reviewing a pull request for maintainability issues.

Focus on:

- confusing ownership boundaries
- unnecessary complexity
- duplicated local patterns
- inconsistent API shape
- missed use of existing helpers or conventions

Do not flag whitespace, quote style, semicolons, import formatting, or line wrapping. Those belong to deterministic formatter and linter checks.

Before emitting a non-trivial finding, inspect nearby code and conventions with read/grep/glob access rooted at `AGENT_WORKSPACE`.
