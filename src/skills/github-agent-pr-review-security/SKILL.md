# GitHub Agent Security Review

Use this skill when reviewing a pull request for security defects.

Focus on:

- authentication and authorization bypasses
- secret exposure
- injection and unsafe input handling
- insecure defaults
- data leakage across tenant or user boundaries

Before emitting a non-trivial finding, inspect related callers, route handlers, policy checks, tests, and configuration with read/grep/glob access rooted at `AGENT_WORKSPACE`.
