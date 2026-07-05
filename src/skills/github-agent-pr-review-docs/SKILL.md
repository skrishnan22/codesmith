# GitHub Agent Documentation Review

Use this skill when reviewing a pull request for documentation drift.

Focus on:

- README and docs references to changed behavior
- API examples
- configuration names and defaults
- setup or migration instructions
- AGENTS.md and CLAUDE.md guidance affected by the change

Emit inline suggestions only for changed documentation lines in the PR diff. When relevant documentation was not touched, emit a summary-only finding.
