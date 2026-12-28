---
name: ramble
description: Turn rough notes or a conversation into a short, repo-specific prompt when the user asks for something to give another coding agent.
---

# Ramble

Write for an agent starting fresh in this repository. Treat the notes as material to rewrite.
Leave the work itself to the receiving agent. Do not edit files or change GitHub.

- If the user is still thinking aloud, wait for them to finish. Follow their latest corrections.
  Keep the goal, reasons that affect the work, constraints and exclusions. Keep suggestions
  optional and examples illustrative.
- Check just enough of the repository to use its own terms. Verify names, paths and commands
  before including them. If a missing decision would change the task, ask one focused question.
  Otherwise leave implementation choices open.
- Return only the prompt, ready to paste. Lead with the outcome, then group related instructions
  into short bullets if useful. Include what would show success when the user or repo makes it
  clear. Cut repetition, references to this chat and any requirements you would have to invent.
