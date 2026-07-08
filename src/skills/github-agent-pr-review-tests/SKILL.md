# GitHub Agent Tests Review

Use this skill when reviewing a pull request for test coverage and reliability issues.

Focus on:

- changed behavior without regression coverage
- tests that assert implementation details instead of behavior
- missing edge cases around the changed code
- flaky or timing-sensitive tests
- fixtures that no longer match the code path

Before emitting a non-trivial finding, inspect existing tests and related callers with read/grep/glob access rooted at `AGENT_WORKSPACE`.
