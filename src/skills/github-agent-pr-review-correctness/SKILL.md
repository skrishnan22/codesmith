# GitHub Agent Correctness Review

Use this skill when reviewing a pull request for correctness defects.

Focus on:

- runtime errors
- broken control flow
- missing null or bounds checks
- incompatible API or schema changes
- caller impact outside the touched hunk

Before emitting a non-trivial finding, inspect relevant callers, tests, docs, or configuration with read/grep/glob access rooted at `AGENT_WORKSPACE`.
